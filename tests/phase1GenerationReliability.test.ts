import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { ChallengeDifficulty } from '../server/entitlements';
import { buildPoolScenarioFromGenerated } from '../server/fallbackPool';
import { AllModelsUnavailableError, createGeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  ALL_DYNAMIC_DOMAINS,
  DIFFICULTY_STANDARDS,
  validateScenarioQuality,
} from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase1-'));
}

const mockTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === 'token-alice') {
    return {
      uid: 'uid-alice-p1',
      email: 'alice-p1@example.com',
      emailVerified: true,
      name: 'Alice',
    };
  }
  if (token === 'token-bob') {
    return {
      uid: 'uid-bob-p1',
      email: 'bob-p1@example.com',
      emailVerified: true,
      name: 'Bob',
    };
  }
  throw new Error('Invalid token');
};

function make503Error(model: string): Error & { status: number } {
  const err = new Error(
    `got status: 503 Service Unavailable. ${JSON.stringify({
      error: { code: 503, message: `Model ${model} overloaded`, status: 'UNAVAILABLE' },
    })}`
  ) as Error & { status: number };
  err.status = 503;
  return err;
}

function make429QuotaError(model: string, perProject = false): Error & { status: number } {
  const err = new Error(
    `got status: 429 Too Many Requests. ${JSON.stringify({
      error: {
        code: 429,
        message: perProject ? 'Project daily quota exceeded' : `Model ${model} daily quota exceeded`,
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: perProject
                  ? 'GenerateRequestsPerDayPerProject-FreeTier'
                  : 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaDimensions: perProject ? { location: 'global' } : { location: 'global', model },
              },
            ],
          },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '180s' },
        ],
      },
    })}`
  ) as Error & { status: number };
  err.status = 429;
  return err;
}

const CELL_PROTOCOLS = [
  { proto: 'BGP-4', port: 179, artifact: 'bgp_rib_table', action: 'route-map peer-in filter', asset: 'border-rtr', vector: 'prefix hijack advertisement missing RPKI ROA validation' },
  { proto: 'DHCPv4-Snooping', port: 67, artifact: 'switch_cam_table', action: 'ip dhcp snooping trust', asset: 'dist-sw', vector: 'rogue DHCP offer spoofing default gateway lease' },
  { proto: 'VRF-Lite-MPLS', port: 646, artifact: 'vrf_leak_rib', action: 'route-target import guard', asset: 'pe-core', vector: 'cross-tenant VRF route leaking via permissive import map' },
  { proto: 'SSHv2-VTY', port: 22, artifact: 'vty_hardening_audit', action: 'transport input ssh ACL', asset: 'mgmt-gw', vector: 'cleartext telnet fallback enabled on management VTY line' },
  { proto: 'Diameter-S6a', port: 3868, artifact: 'telecom_dra_policy', action: 'peer realm origin filter', asset: 'dra-node', vector: 'unauthenticated subscriber roaming query over open SCTP peer' },
  { proto: 'Stateful-ACL', port: 8443, artifact: 'zone_policy_ruleset', action: 'zone-pair ingress inspection', asset: 'fw-edge', vector: 'overbroad any-source permit rule exposing admin listener' },
  { proto: 'DNSSEC-TLS13', port: 853, artifact: 'resolver_trust_anchor', action: 'tls certificate pinning', asset: 'ns-auth', vector: 'stale wildcard certificate lacking CAA and OCSP stapling' },
  { proto: 'PCAP-TCP-Stream', port: 443, artifact: 'packet_capture_summary', action: 'egress C2 beacon block', asset: 'tap-sensor', vector: 'periodic HTTPS JA3 beaconing with malformed SNI exfiltration' },
  { proto: 'TACACS-Plus', port: 49, artifact: 'aaa_accounting_log', action: 'shared-secret key rotation', asset: 'ise-aaa', vector: 'fallback local enable password bypassing centralized authorization' },
  { proto: 'X509-OCSP-CA', port: 443, artifact: 'subordinate_ca_crl', action: 'extendedKeyUsage constraint', asset: 'pki-ca', vector: 'misissued intermediate cert missing pathlen zero restriction' },
  { proto: 'OIDC-JWT-JWKS', port: 443, artifact: 'token_verifier_trace', action: 'strict RS256 kid allowlist', asset: 'auth-idp', vector: 'unchecked jku header allowing attacker-hosted verification key' },
  { proto: 'Argon2id-KDF', port: 443, artifact: 'vault_kdf_config', action: 'rehash weak legacy SHA1', asset: 'cred-vault', vector: 'unsalted fast digest migration leaving legacy verifier active' },
  { proto: 'DMARC-SPF-DKIM', port: 25, artifact: 'mail_auth_headers', action: 'enforce p=reject alignment', asset: 'mx-relay', vector: 'permissive +all SPF mechanism enabling executive domain spoofing' },
  { proto: 'IMDSv2-IAM', port: 80, artifact: 'cloud_role_trust_json', action: 'hop-limit 1 token enforcement', asset: 'vpc-ec2', vector: 'wildcard sts AssumeRole trust permitting SSRF metadata theft' },
  { proto: 'ZeroTrust-mTLS', port: 9443, artifact: 'spiffe_mesh_policy', action: 'workload identity peer auth', asset: 'envoy-gw', vector: 'permissive peer authentication mode accepting plaintext east-west' },
  { proto: 'K8s-NetworkPolicy', port: 10250, artifact: 'kubelet_rbac_audit', action: 'default-deny egress policy', asset: 'k8s-node', vector: 'anonymous kubelet read-only port exposing pod metadata tokens' },
  { proto: 'EDR-Memory-Dump', port: 5985, artifact: 'dfir_process_tree', action: 'isolate LSASS credential dump', asset: 'ir-host', vector: 'encoded PowerShell WMI persistence executing from AppData' },
  { proto: 'Syslog-CEF-SIEM', port: 514, artifact: 'siem_correlation_rule', action: 'enable NTP clock sync', asset: 'siem-idx', vector: 'tampered rsyslog forwarding dropping authentication failure events' },
  { proto: 'CVE-Package-SBOM', port: 8080, artifact: 'vuln_scanner_manifest', action: 'pin patched upstream RPM', asset: 'app-srv', vector: 'unpatched deserialization gadget active in legacy servlet container' },
  { proto: 'CIS-Drift-Audit', port: 443, artifact: 'baseline_diff_report', action: 'reconcile immutable sysctl', asset: 'cfg-mgr', vector: 'manual hotfix disabled SELinux enforcing mode after reboot' },
  { proto: 'SMB-Ransom-Contain', port: 445, artifact: 'smb_lateral_session', action: 'disable SMBv1 isolate subnet', asset: 'nas-file', vector: 'rapid vssadmin shadow copy deletion preceded by SMB brute force' },
  { proto: 'SQLi-Parameterized', port: 5432, artifact: 'waf_query_trace', action: 'bind prepared statements', asset: 'api-db', vector: 'string-concatenated ORDER BY clause leaking schema tables' },
  { proto: 'CI-Artifact-Cosign', port: 443, artifact: 'pipeline_provenance', action: 'verify SLSA digest signature', asset: 'ci-runner', vector: 'compromised third-party GitHub Action exfiltrating deploy token' },
] as const;

const DIFFICULTY_FLAVOR: Record<
  ChallengeDifficulty,
  { tier: string; scope: string; control: string; vectorPrefix: string; remedyVerb: string; logTag: string }
> = {
  Easy: {
    tier: 'single-hop triage',
    scope: 'primary interface',
    control: 'baseline policy',
    vectorPrefix: 'unauthenticated cleartext listener fallback',
    remedyVerb: 'lockdown',
    logTag: 'TRIAGE-E1',
  },
  Medium: {
    tier: 'two-source correlation',
    scope: 'control-plane peering',
    control: 'session filter',
    vectorPrefix: 'asymmetric stateful inspection bypass',
    remedyVerb: 'quarantine',
    logTag: 'CORR-M2',
  },
  Hard: {
    tier: 'cross-layer escalation',
    scope: 'multi-segment boundary',
    control: 'cryptographic verification',
    vectorPrefix: 'transitive trust delegation drift',
    remedyVerb: 'revoke-rekey',
    logTag: 'ESCAL-H3',
  },
  Expert: {
    tier: 'persistent adversary hunt',
    scope: 'federated core fabric',
    control: 'automated guardrail',
    vectorPrefix: 'kernel-level telemetry blindspot injection',
    remedyVerb: 're-architect',
    logTag: 'HUNT-X4',
  },
};

function buildCanonicalAndGeneratedFixtures(params: {
  difficulty: ChallengeDifficulty;
  domain: string;
  index: number;
  titleOverride?: string;
}) {
  const spec = DIFFICULTY_STANDARDS[params.difficulty];
  const octet = 10 + (params.index % 200);
  const arch = CELL_PROTOCOLS[params.index % CELL_PROTOCOLS.length];
  const flav = DIFFICULTY_FLAVOR[params.difficulty];
  const ip = `10.${40 + (params.index % 150)}.${octet}.14`;
  const alphaTag = (seed: number) => {
    const letters = 'abcdefghijklmnopqrstuvwxyz';
    let s = '';
    let n = Math.abs(seed) + 456976;
    for (let i = 0; i < 6; i++) {
      s += letters[n % 26];
      n = Math.floor(n / 26);
    }
    return s;
  };
  const uniqueTokens = Array.from({ length: 14 }, (_, k) => `kw${alphaTag(params.index * 97 + k * 7)}`).join(' ');
  const devName = `${arch.asset}-${alphaTag(params.index + 3)}`;
  const monName = `mon-${alphaTag(params.index + 19)}`;
  const refId = `INC-${flav.logTag}-${alphaTag(params.index + 41).toUpperCase()}`;
  const fullVector = `${flav.vectorPrefix} causing ${arch.vector}`;
  const fullAction = `${flav.remedyVerb} ${arch.action}`;
  const title =
    params.titleOverride ??
    `${flav.logTag} ${arch.proto} ${flav.tier} ${devName} ${alphaTag(params.index + 71)}`;
  const artifactCount = spec.minArtifacts;

  const evidence = Array.from({ length: artifactCount }, (_, idx) => {
    const num = idx + 1;
    if (idx === 0) {
      return {
        id: `ev-${num}`,
        label: `${arch.artifact} ${flav.logTag} ${devName}`,
        category: 'config',
        formatHint: 'cli',
        sourceDevice: devName,
        timezone: 'UTC',
        content: [
          `! ${devName} ${arch.proto} ${flav.scope}`,
          `bind ${arch.proto} ${arch.port} ${ip}`,
          `detail ${fullVector} ${uniqueTokens}`,
          `state ${refId} ${fullAction} ${devName}`,
        ].join('\n'),
      };
    }
    if (idx === 1) {
      return {
        id: `ev-${num}`,
        label: `${flav.logTag} ${monName}`,
        category: 'logs',
        formatHint: 'syslog',
        sourceDevice: monName,
        timezone: 'UTC',
        content: [
          `2026-12-15T10:15:01Z ${monName} ${arch.proto} ${ip}:${arch.port} src=198.51.100.${octet} ${uniqueTokens}`,
          `2026-12-15T10:15:14Z ${monName} ${refId} ${fullVector} ${flav.control}`,
        ].join('\n'),
      };
    }
    return {
      id: `ev-${num}`,
      label: `${flav.logTag} trace-${num} ${refId}`,
      category: 'logs',
      formatHint: 'cli',
      sourceDevice: `probe-${alphaTag(params.index + num * 11)}`,
      timezone: 'UTC',
      content: [
        `${refId} ${ip}:${arch.port} ${arch.proto} ${uniqueTokens}`,
        `198.51.100.${octet} "${fullVector}" bytes=${12000 + params.index * 31}`,
      ].join('\n'),
    };
  });

  const evidenceIds = evidence.map((e) => e.id);
  const expectedAnswerText = `${devName} ${fullVector} ${arch.proto} ${refId} ${ip}:${arch.port} 198.51.100.${octet} ${fullAction} ${flav.control} ${monName} ${uniqueTokens}`;
  const altAnswerText = `${fullAction} ${devName} ${ip}:${arch.port} ${fullVector} 198.51.100.${octet} ${uniqueTokens}`;
  const evaluationCriteria = [
    `Identify ${arch.vector} on ${devName} (${ip}:${arch.port}, ${refId}).`,
    `Correlate evidence across ${evidence[0].label} and ${evidence[1].label}.`,
    `Specify ${arch.action} remediation preserving ${flav.scope} availability and verify on ${monName}.`,
  ];
  const rubric = [
    {
      category: 'Root Cause Identification',
      weight: 40,
      criteria: `Pinpoint ${arch.vector} on ${devName} (${ip}:${arch.port}).`,
      evidenceRefs: ['ev-1', 'ev-2'],
    },
    {
      category: 'Containment & Scoped Remediation',
      weight: 40,
      criteria: `Block 198.51.100.${octet} and enforce ${arch.action} without breaking ${flav.scope}.`,
      evidenceRefs: ['ev-1'],
    },
    {
      category: 'Verification',
      weight: 20,
      criteria: `Verify blocked sessions and clean state on ${monName}.`,
      evidenceRefs: ['ev-2'],
    },
  ];
  const canonicalPayload = {
    incidentId: refId,
    domain: params.domain,
    difficulty: params.difficulty,
    severity: params.difficulty === 'Expert' ? 'Critical' : 'High',
    title,
    technicalEnvironment: {
      organizationType: `Enterprise ${flav.scope}`,
      vendorPlatforms: [`Platform-${arch.proto}`, 'Linux SIEM'],
      architectureSummary: `${devName} enforcing ${flav.control} over ${ip}:${arch.port}.`,
      networkSegments: [
        {
          name: `Seg-${arch.proto}-${params.index}`,
          cidr: `10.${40 + (params.index % 150)}.${octet}.0/24`,
          zone: 'DMZ',
          purpose: `${arch.proto} service segment`,
        },
      ],
    },
    ...(spec.includeTopologyRecommended
      ? {
          networkTopology: {
            summary: `${devName} (${ip}) monitored by ${monName}.`,
            nodes: [
              {
                id: 'n1',
                label: devName,
                type: 'firewall',
                ipOrCidr: ip,
                zone: 'DMZ',
                role: `${arch.proto} Gateway`,
                evidenceIds,
              },
              {
                id: 'n2',
                label: monName,
                type: 'server',
                ipOrCidr: '10.42.0.10',
                zone: 'Management',
                role: 'Telemetry Collector',
                evidenceIds: ['ev-2'],
              },
            ],
            links: [{ from: 'n1', to: 'n2', label: arch.proto, protocol: `TCP/${arch.port}` }],
          },
        }
      : {}),
    intendedSecurityRequirements: [
      `Enforce ${arch.action} for ${arch.proto} traffic to ${ip}:${arch.port}.`,
    ],
    actualDeviceState: [
      {
        deviceName: devName,
        platform: `Platform-${arch.proto}`,
        role: `${arch.proto} Gateway`,
        interfacesOrEndpoints: ['eth0', `${ip}:${arch.port}`],
        actualConfigurationState: `service ${arch.proto} port ${arch.port} bind ${ip}`,
        deviationFromPolicy: `${devName} exhibits ${arch.vector} lacking ${arch.action}.`,
      },
    ],
    incidentTimeline: [
      {
        timestamp: '2026-12-15T10:15:01Z',
        actorOrDevice: monName,
        event: `Anomalous ${arch.proto} session to ${ip}:${arch.port} from 198.51.100.${octet}`,
        evidenceId: 'ev-2',
      },
    ],
    rootCause: {
      summary: `${devName} suffers from ${fullVector} on ${ip}:${arch.port}, enabling 198.51.100.${octet} access during ${flav.tier} (${uniqueTokens}).`,
      mechanism: `${arch.vector} bypassed ${flav.control} on ${devName} (${uniqueTokens}).`,
      primaryDeviceOrComponent: devName,
      exploitedOrBrokenControl: refId,
    },
    evidenceRelationships: evidence.map((e, idx) => ({
      evidenceId: e.id,
      artifactType: e.category,
      sourceDevice: e.sourceDevice,
      provesWhat: `Corroborates ${arch.vector} affecting ${ip}:${arch.port} (${refId}).`,
      correlatesWithIds: evidence.filter((_, j) => j !== idx).map((other) => other.id),
    })),
    expectedAnswers: {
      primaryAnswer: expectedAnswerText,
      requiredFindings: evaluationCriteria,
      acceptableAlternativeAnswers: [altAnswerText],
    },
    remediationSteps: [
      {
        stepOrder: 1,
        targetDeviceOrControl: `${devName} ${refId}`,
        action: `Enforce ${fullAction} (${flav.control}) on ${devName} for ${ip}:${arch.port} (${uniqueTokens}).`,
        vendorCommandsOrControls: [`apply ${arch.action}`],
        operationalImpactNote: `Preserves ${flav.scope} production availability.`,
      },
    ],
    expectedPostRemediationBehavior: [
      `${monName} logs zero unauthorized ${arch.proto} attempts from 198.51.100.${octet}.`,
    ],
    containmentSteps: [
      `Block peer 198.51.100.${octet} and terminate active ${arch.proto} sessions to ${ip}:${arch.port}.`,
    ],
    recoverySteps: [`Restore baseline ${arch.proto} telemetry on ${devName}.`],
    verificationSteps: [
      `Verify ${monName} reports healthy ${arch.action} state for ${refId}.`,
    ],
    keyTakeaways: [
      `Enforce ${arch.action} across every ${arch.proto} boundary in ${flav.scope} deployments.`,
    ],
    cybersecurityConcepts: [params.domain, arch.proto],
  };

  const stage2Payload = {
    incidentId: refId,
    environment: `Enterprise ${flav.scope}`,
    severity: canonicalPayload.severity,
    title,
    domain: params.domain,
    briefing: `Telemetry detected ${arch.proto} anomalies targeting ${ip} on ${devName} (${flav.tier}, ${uniqueTokens.slice(0, 34)}).`,
    objective: `Determine why ${devName} is exposed on ${ip}:${arch.port} (${uniqueTokens}) and specify containment, ${fullAction} remediation, and verification steps.`,
    evidence,
    hints: [
      `Review ${arch.artifact} configuration on ${devName} for missing ${arch.action}.`,
      `Correlate ${refId} alerts in ${monName} originating from 198.51.100.${octet}.`,
      `Apply ${arch.action} targeting ${ip}:${arch.port} and validate on ${monName}.`,
    ],
    expectedAnswer: expectedAnswerText,
    acceptableAlternativeAnswers: [altAnswerText],
    evaluationCriteria,
    rubric,
    incidentSummary: `${devName} experienced ${arch.vector} on ${ip}:${arch.port} (${refId}).`,
    rootCause: canonicalPayload.rootCause.summary,
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: evidence[0].label,
        finding: `${devName} configuration lacks ${arch.action} on ${ip}:${arch.port}`,
        supportsConclusion: `Confirms ${arch.vector} exposure on ${devName}.`,
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: evidence[1].label,
        finding: `Peer 198.51.100.${octet} triggered ${refId} on ${monName}`,
        supportsConclusion: `Proves active abuse of the unguarded ${arch.proto} service.`,
      },
    ],
    stepByStepExplanation: [
      `Inspect ${evidence[0].label} to spot missing ${arch.action} on ${devName}.`,
      `Correlate with ${evidence[1].label} linking 198.51.100.${octet} to ${ip}:${arch.port}.`,
    ],
    containmentSteps: canonicalPayload.containmentSteps,
    remediationSteps: [
      `Enforce ${arch.action} (${flav.control}) on ${devName} for ${ip}:${arch.port}.`,
    ],
    recoverySteps: canonicalPayload.recoverySteps,
    verificationSteps: canonicalPayload.verificationSteps,
    keyTakeaways: canonicalPayload.keyTakeaways,
  };

  const blindSolvePayload = {
    derivedRootCause: canonicalPayload.rootCause.summary,
    supportingEvidenceCitations: [
      `${evidence[0].label}: missing ${arch.action} exposing ${ip}:${arch.port}`,
      `${evidence[1].label}: ${refId} traffic from 198.51.100.${octet}`,
    ],
    proposedRemediation: `Block 198.51.100.${octet} and enforce ${arch.action} on ${devName}.`,
    competingHypotheses: ['Loopback 127.0.0.1 audit entry was verified benign.'],
    missingInformationGaps: [],
    solvableFromEvidenceAlone: true,
    confidence: 'high',
  };

  const technicalReviewPayload = {
    approved: true,
    blindSolveAligned: true,
    confidenceLevel: 'high',
    discoveredValidAlternatives: [],
    criteriaScores: {
      technicalAccuracy: 5,
      evidenceConsistency: 5,
      solvability: 5,
      difficultyCalibration: 5,
      realism: 5,
    },
    issues: [],
  };

  return { canonicalPayload, stage2Payload, blindSolvePayload, technicalReviewPayload };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

describe('Phase 1 Production-Readiness Audit: Full Domain×Difficulty Matrix & 10 Failure Paths', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('executes full generation matrix across all 23 canonical domains × 4 difficulties (92 cells) on JSON & SSE routes with zero domain/difficulty drift, zero leakage, and measured latency/token metrics', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key-matrix',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      generationPipelineMode: 'multi_stage',
      aiReviewMode: 'complex',
      strictQualityGate: true,
      fallbackChallengePoolEnabled: false,
      validatedPoolInstantServe: false,
      quotaProDaily: 500,
      quotaProMonthly: 5000,
      rateLimitGenPerMin: 200,
      developerEmails: ['alice-p1@example.com'],
      metricsToken: 'p1-metrics-token',
    });

    let activeDomain = ALL_DYNAMIC_DOMAINS[0];
    let activeDifficulty: ChallengeDifficulty = 'Easy';
    let totalCells = 0;

    const sdkMock = vi.fn(async (params: { model: string; contents: unknown }) => {
      const textPrompt = JSON.stringify(params.contents ?? '');
      const fixtures = buildCanonicalAndGeneratedFixtures({
        difficulty: activeDifficulty,
        domain: activeDomain,
        index: totalCells,
      });

      if (textPrompt.includes('STAGE 3A — INDEPENDENT BLIND TECHNICAL SOLVE')) {
        return {
          text: JSON.stringify(fixtures.blindSolvePayload),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 110 },
        };
      }
      if (textPrompt.includes('STAGE 3B — INDEPENDENT TECHNICAL ACCURACY')) {
        return {
          text: JSON.stringify(fixtures.technicalReviewPayload),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 95 },
        };
      }
      if (textPrompt.includes('STAGE 1 — CANONICAL SCENARIO DESIGN')) {
        return {
          text: JSON.stringify(fixtures.canonicalPayload),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 210, candidatesTokenCount: 260 },
        };
      }
      return {
        text: JSON.stringify(fixtures.stage2Payload),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 260, candidatesTokenCount: 410 },
      };
    });

    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const gemini = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      gemini,
      logger,
      metrics,
      tokenVerifier: mockTokenVerifier,
      enableFrontendMiddleware: false,
    });

    const difficulties: ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];
    const latenciesMs: number[] = [];
    let successCount = 0;

    for (const difficulty of difficulties) {
      for (const domain of ALL_DYNAMIC_DOMAINS) {
        totalCells += 1;
        activeDifficulty = difficulty;
        activeDomain = domain;
        const useSse = totalCells % 11 === 0;
        const t0 = Date.now();
        const endpoint = useSse
          ? '/api/dynamic-challenges/generate-stream'
          : '/api/dynamic-challenges/generate';
        const res = await request(app)
          .post(endpoint)
          .set('Authorization', 'Bearer token-alice')
          .set('X-Idempotency-Key', `matrix-${difficulty}-${totalCells}`)
          .send({ difficulty, domain, forceFresh: true });
        latenciesMs.push(Date.now() - t0);

        expect(
          res.status,
          `Cell ${totalCells} (${difficulty} :: ${domain}, sse=${useSse}) failed: ${JSON.stringify(res.body)}`
        ).toBe(200);
        let payload: Record<string, unknown>;
        if (useSse) {
          const completeMatch = res.text.match(/event: complete\ndata: (.+)\n\n/);
          expect(completeMatch, `Missing SSE complete event for ${difficulty} :: ${domain}`).not.toBeNull();
          payload = JSON.parse(completeMatch![1]) as Record<string, unknown>;
        } else {
          payload = res.body as Record<string, unknown>;
        }

        expect(payload.difficulty).toBe(difficulty);
        expect(payload.domain).toBe(domain);
        const evidence = payload.evidence as unknown[];
        expect(evidence.length).toBeGreaterThanOrEqual(DIFFICULTY_STANDARDS[difficulty].minArtifacts);
        expect(evidence.length).toBeLessThanOrEqual(DIFFICULTY_STANDARDS[difficulty].maxArtifacts);
        expect(payload.expectedAnswer).toBeUndefined();
        expect(payload.rubric).toBeUndefined();
        expect(payload.evaluationCriteria).toBeUndefined();
        expect(payload.explanation).toBeUndefined();
        expect(typeof payload.sealedScenario).toBe('string');
        successCount += 1;
      }
    }

    latenciesMs.sort((a, b) => a - b);
    const p50 = percentile(latenciesMs, 50);
    const p95 = percentile(latenciesMs, 95);
    console.log(
      'MOCK_MATRIX_METRICS',
      JSON.stringify({
        totalCells,
        successCount,
        p50Ms: p50,
        p95Ms: p95,
        sdkCalls: sdkMock.mock.calls.length,
        metricsSummary: {
          geminiGenerateSuccess: metrics.geminiGenerateSuccess,
          geminiPromptTokens: metrics.geminiPromptTokens,
          geminiCandidateTokens: metrics.geminiCandidateTokens,
        },
      })
    );
    expect(totalCells).toBe(92);
    expect(successCount).toBe(92);
    expect(p95).toBeLessThan(2000);

    // Reload fresh store from same dataDir: all 92 validated scenarios MUST survive disk reload (no 60-item truncation!)
    const reloadedStore = new LocalAtomicStore(config);
    const reloadedPool = await reloadedStore.getValidatedPoolScenarios();
    const liveValidated = reloadedPool.filter((s) => s.source === 'live_validated');
    expect(liveValidated.length).toBe(92);
    expect(
      liveValidated.every(
        (item) =>
          Array.isArray(item.evidence) &&
          item.evidence.length >= 2 &&
          typeof item.expectedAnswer === 'string' &&
          item.expectedAnswer.trim().length > 0 &&
          Array.isArray(item.rubric) &&
          item.rubric.length >= 3
      )
    ).toBe(true);

    // Verify a restarted app serves usable validated-pool inventory even without Gemini SDK calls
    const restartConfig = loadServerConfig({
      ...config,
      validatedPoolInstantServe: true,
      fallbackChallengePoolEnabled: true,
    });
    const noOpSdk = vi.fn(async () => {
      throw new Error('Should serve from restarted validated pool without calling Gemini');
    });
    const restartedGemini = createGeminiGateway(
      restartConfig,
      new StructuredLogger(true),
      new MetricsRegistry(),
      noOpSdk as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    const { app: restartedApp } = await createApp({
      config: restartConfig,
      store: reloadedStore,
      gemini: restartedGemini,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      tokenVerifier: mockTokenVerifier,
      enableFrontendMiddleware: false,
    });
    const poolServeRes = await request(restartedApp)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-bob')
      .send({
        difficulty: 'Medium',
        domain: 'DNS and TLS Security',
        preferValidatedPool: true,
      });
    expect(poolServeRes.status).toBe(200);
    expect(poolServeRes.body.servedFromValidatedPool).toBe(true);
    expect(poolServeRes.body.domain).toBe('DNS and TLS Security');
    expect(noOpSdk).not.toHaveBeenCalled();
  }, 30_000);

  it('reproduces all 10 explicit failure paths and verifies graceful termination, resource/lock release, and personal quota non-deduction', async () => {
    const difficulties: ChallengeDifficulty[] = ['Easy', 'Medium'];
    expect(difficulties.length).toBe(2);

    const makeHarness = async (overrides: Partial<Parameters<typeof loadServerConfig>[0]> = {}) => {
      const dataDir = createTempDir();
      tempDirs.push(dataDir);
      const config = loadServerConfig({
        dataDir,
        nodeEnv: 'test',
        geminiApiKey: 'test-key-failures',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 120,
        generationDeadlineMs: 1200,
        aiReviewMode: 'off',
        strictQualityGate: true,
        fallbackChallengePoolEnabled: false,
        validatedPoolInstantServe: false,
        quotaFreeDaily: 5,
        quotaFreeMonthly: 20,
        rateLimitGenPerMin: 100,
        ...overrides,
      });
      const store = new LocalAtomicStore(config);
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();
      return { dataDir, config, store, logger, metrics };
    };

    // 1. Primary model timeout (fallback disabled -> 503/504, quota untouched)
    {
      const { config, store, logger, metrics } = await makeHarness({
        geminiFallbackModels: [],
        geminiTimeoutMs: 80,
        generationDeadlineMs: 220,
      });
      const sdkTimeout = vi.fn(
        (params: { config?: { abortSignal?: AbortSignal } }) =>
          new Promise<never>((_, reject) => {
            const sig = params.config?.abortSignal;
            const onAbort = () => {
              const e = new Error('aborted');
              e.name = 'AbortError';
              reject(e);
            };
            if (sig?.aborted) onAbort();
            else sig?.addEventListener('abort', onAbort, { once: true });
          })
      );
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkTimeout as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy', domain: 'Firewall and ACL Security', forceFresh: true });
      expect([503, 504]).toContain(res.status);
      const q = await store.getUsageQuota('user:uid-alice-p1');
      expect(q.dailyCount).toBe(0);
    }

    // 2. Provider quota exhaustion (429 project-wide -> 503, 1 call, quota untouched)
    {
      const { config, store, logger, metrics } = await makeHarness();
      const calls: string[] = [];
      const sdk429 = vi.fn(async (params: { model: string }) => {
        calls.push(params.model);
        throw make429QuotaError(params.model, true);
      });
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdk429 as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy', domain: 'Routing Security and BGP', forceFresh: true });
      expect(res.status).toBe(503);
      expect(calls).toEqual(['gemini-4-hydrogen']);
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 3 & 4. Service outage (503) & Fallback model failure -> AllModelsUnavailableError -> 503, Retry-After, quota refunded
    {
      const { config, store, logger, metrics } = await makeHarness();
      const calls: string[] = [];
      const sdk503 = vi.fn(async (params: { model: string }) => {
        calls.push(params.model);
        throw make503Error(params.model);
      });
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdk503 as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy', domain: 'DNS and TLS Security', forceFresh: true });
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBeDefined();
      expect(calls).toContain('gemini-4-hydrogen');
      expect(calls).toContain('gemini-3.5-flash-lite');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 5. Invalid or truncated JSON -> 502, quota refunded
    {
      const { config, store, logger, metrics } = await makeHarness({ geminiFallbackModels: [] });
      const sdkBadJson = vi.fn(async () => ({
        text: '{"title": "Truncated JSON payload...',
        candidates: [{ finishReason: 'MAX_TOKENS' }],
        usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 50 },
      }));
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkBadJson as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy', domain: 'Packet Forensics', forceFresh: true });
      expect(res.status).toBe(502);
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 6. Technical quality rejection -> 502 quality_gate_rejected, quota refunded
    {
      const { config, store, logger, metrics } = await makeHarness({
        geminiFallbackModels: [],
        maxScenarioQcAttempts: 1,
        maxScenarioCorrectionRounds: 1,
        generationPipelineMode: 'single_pass',
      });
      const lowQuality = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        index: 77,
      }).stage2Payload;
      // Inject a deterministic quality defect that passes schema normalization but fails validateScenarioQuality:
      // rubric weights != 100 and unknown evidenceRef 'ev-999'.
      const defective = {
        ...lowQuality,
        explanation: 'Short explanation for defective scenario test.',
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        cybersecurityConcepts: ['Firewall and ACL Security'],
        defensiveRecommendations: ['Restrict ingress ACL POL-77 on edge-gw-87.'],
        rubric: [
          {
            category: 'Root Cause',
            weight: 30,
            criteria: 'Identify permissive rule',
            evidenceRefs: ['ev-999'],
          },
          {
            category: 'Remediation',
            weight: 30,
            criteria: 'Scope rule safely',
            evidenceRefs: ['ev-1'],
          },
        ],
      };
      expect(validateScenarioQuality({ ...defective, difficulty: 'Easy' } as never).valid).toBe(false);

      const sdkBadQuality = vi.fn(async () => ({
        text: JSON.stringify(defective),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 140, candidatesTokenCount: 160 },
      }));
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkBadQuality as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy', domain: 'Firewall and ACL Security', forceFresh: true });
      expect(res.status).toBe(502);
      expect(res.body.errorCode).toBe('quality_gate_rejected');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 7. Duplicate scenario rejection -> 503 no_new_challenges_available, quota refunded
    {
      const { config, store, logger, metrics } = await makeHarness({
        geminiFallbackModels: [],
        generationPipelineMode: 'single_pass',
      });
      const dupTitle = 'Repeated Rogue BGP Hijack Incident';
      const dupFixture = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        index: 88,
        titleOverride: dupTitle,
      });
      const completeDup = {
        ...dupFixture.stage2Payload,
        explanation: 'Detailed BGP hijack root cause and fix.',
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        cybersecurityConcepts: ['Routing Security and BGP'],
        defensiveRecommendations: ['Enable RPKI'],
      };
      const sdkDup = vi.fn(async () => ({
        text: JSON.stringify(completeDup),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 160, candidatesTokenCount: 220 },
      }));
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkDup as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });

      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({
          difficulty: 'Easy',
          domain: 'Routing Security and BGP',
          forceFresh: true,
          encounteredSignatures: [
            {
              titleKey: dupTitle.toLowerCase(),
              difficulty: 'Easy',
              domain: 'Routing Security and BGP',
              summary: completeDup.incidentSummary,
              seenAt: new Date().toISOString(),
            },
          ],
        });
      expect(res.status).toBe(503);
      expect(res.body.errorCode).toBe('no_new_challenges_available');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 8. Empty validated challenge pool -> clean 503 (never crashes or drifts) + quota refunded
    {
      const { config, store, logger, metrics } = await makeHarness({
        fallbackChallengePoolEnabled: true,
        validatedPoolInstantServe: true,
      });
      vi.spyOn(store, 'getValidatedPoolScenarios').mockResolvedValue([]);
      const sdkDown = vi.fn(async (params: { model: string }) => {
        throw make503Error(params.model);
      });
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkDown as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });

      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({
          difficulty: 'Easy',
          domain: 'Packet Forensics',
          preferValidatedPool: true,
        });
      expect(res.status).toBe(503);
      expect(res.body.fallbackAvailable).toBe(false);
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);

      const explicitPoolRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({
          difficulty: 'Easy',
          domain: 'Packet Forensics',
          useFallbackPool: true,
        });
      expect(explicitPoolRes.status).toBe(503);
      expect(explicitPoolRes.body.errorCode).toBe('no_new_challenges_available');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
    }

    // 9. Storage failure: (a) createDynamicSession failure -> 500 storage_error + quota refunded; (b) library save failure -> degraded 200 saveError: true
    {
      const { config, store, logger, metrics } = await makeHarness({
        generationPipelineMode: 'single_pass',
      });
      const fixture = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Easy',
        domain: 'PKI and Certificate Management',
        index: 99,
      });
      const validPayload = {
        ...fixture.stage2Payload,
        explanation: 'Detailed PKI root cause and fix.',
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        cybersecurityConcepts: ['PKI and Certificate Management'],
        defensiveRecommendations: ['Rotate compromised leaf certificate'],
      };
      const sdkOk = vi.fn(async () => ({
        text: JSON.stringify(validPayload),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 160, candidatesTokenCount: 240 },
      }));
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkOk as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });

      const createSpy = vi
        .spyOn(store, 'createDynamicSession')
        .mockRejectedValueOnce(new Error('Disk I/O write error'));
      const failJsonRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-storage-fail-json')
        .send({ difficulty: 'Easy', domain: 'PKI and Certificate Management', forceFresh: true });
      expect(failJsonRes.status).toBe(500);
      expect(failJsonRes.body.errorCode).toBe('storage_error');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(0);
      createSpy.mockRestore();

      // Now library save fails while session creation succeeds -> graceful degradation with playable session
      vi.spyOn(store, 'saveGeneratedChallengeToLibrary').mockRejectedValueOnce(
        new Error('Library index locked')
      );
      const degradedRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-storage-fail-json')
        .send({ difficulty: 'Easy', domain: 'PKI and Certificate Management', forceFresh: true });
      expect(degradedRes.status).toBe(200);
      expect(degradedRes.body.savedToLibrary).toBe(false);
      expect(degradedRes.body.saveError).toBe(true);
      expect(typeof degradedRes.body.sealedScenario).toBe('string');
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(1);
    }

    // 10. Concurrent generation requests: distinct key -> 409 lock; same X-Idempotency-Key -> replay; lock released cleanly
    {
      const { config, store, logger, metrics } = await makeHarness({
        generationPipelineMode: 'single_pass',
      });
      const fixture101 = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Easy',
        domain: 'Identity & JWT',
        index: 101,
      });
      const fixture102 = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Easy',
        domain: 'Identity & JWT',
        index: 102,
      });
      const toFullPayload = (f: typeof fixture101) => ({
        ...f.stage2Payload,
        explanation: 'Detailed JWT validation flaw root cause.',
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        cybersecurityConcepts: ['Identity & JWT'],
        defensiveRecommendations: ['Enforce strict alg allowlist'],
      });

      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let firstStarted!: () => void;
      const startedPromise = new Promise<void>((resolve) => {
        firstStarted = resolve;
      });
      let sdkCalls = 0;

      const sdkConcurrent = vi.fn(async () => {
        sdkCalls += 1;
        if (sdkCalls === 1) {
          firstStarted();
          await firstGate;
        }
        const payload = sdkCalls === 1 ? toFullPayload(fixture101) : toFullPayload(fixture102);
        return {
          text: JSON.stringify(payload),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 220 },
        };
      });
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkConcurrent as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });

      const reqA = request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-concurrent-A')
        .send({ difficulty: 'Easy', domain: 'Identity & JWT', forceFresh: true })
        .then((r) => r);

      await startedPromise;

      // Overlapping request with different key gets 409 immediately
      const reqB = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-concurrent-B')
        .send({ difficulty: 'Easy', domain: 'Identity & JWT', forceFresh: true });
      expect(reqB.status).toBe(409);
      expect(reqB.body.errorCode).toBe('generation_in_progress');

      // Overlapping request with IDENTICAL idempotency key waits and replays cleanly
      const reqReplay = request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-concurrent-A')
        .send({ difficulty: 'Easy', domain: 'Identity & JWT', forceFresh: true })
        .then((r) => r);

      releaseFirst();
      const [resA, resReplay] = await Promise.all([reqA, reqReplay]);
      expect(resA.status).toBe(200);
      expect(resReplay.status).toBe(200);
      expect(resReplay.headers['x-idempotent-replay']).toBe('true');
      expect(resReplay.body.sessionId).toBe(resA.body.sessionId);
      expect(sdkCalls).toBe(1);
      expect((await store.getUsageQuota('user:uid-alice-p1')).dailyCount).toBe(1);

      // Lock is released: subsequent request succeeds cleanly
      const reqC = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-concurrent-C')
        .send({ difficulty: 'Easy', domain: 'Identity & JWT', forceFresh: true });
      expect(reqC.status).toBe(200);
      const qAfterC = await store.getUsageQuota('user:uid-alice-p1');
      expect(qAfterC.dailyCount).toBe(2);
      expect(qAfterC.monthlyCount).toBe(2);
      expect(Object.keys(qAfterC.pendingReservations ?? {}).length).toBe(0);
    }

    // 11. Tight daily=1 / monthly=1 quota: failure refunds both daily & monthly reservations,
    // releases lock, allows immediate retry to succeed (1/1), and blocks the second request (429)
    {
      const { config, store, logger, metrics } = await makeHarness({
        generationPipelineMode: 'single_pass',
        geminiFallbackModels: [],
        quotaFreeDaily: 1,
        quotaFreeMonthly: 1,
      });
      const fixtureRetry = buildCanonicalAndGeneratedFixtures({
        difficulty: 'Medium',
        domain: 'SQL Injection & AppSec',
        index: 103,
      });
      const fullPayloadRetry = {
        ...fixtureRetry.stage2Payload,
        explanation: 'Parameterized query omitted for JSON filter.',
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        cybersecurityConcepts: ['SQL Injection & AppSec'],
        defensiveRecommendations: ['Bind all user-supplied SQL values'],
      };
      const sdkHealthy = vi.fn(async () => ({
        text: JSON.stringify(fullPayloadRetry),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 160, candidatesTokenCount: 240 },
      }));
      const gemini = createGeminiGateway(
        config,
        logger,
        metrics,
        sdkHealthy as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      const { app } = await createApp({
        config,
        store,
        gemini,
        logger,
        metrics,
        tokenVerifier: mockTokenVerifier,
        enableFrontendMiddleware: false,
      });

      vi.spyOn(store, 'createDynamicSession').mockRejectedValueOnce(
        new Error('Transient write failure')
      );
      const failedFirst = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-tight-quota-1')
        .send({ difficulty: 'Medium', domain: 'SQL Injection & AppSec', forceFresh: true });
      expect(failedFirst.status).toBe(500);

      const qAfterFailure = await store.getUsageQuota('user:uid-alice-p1');
      expect(qAfterFailure.dailyCount).toBe(0);
      expect(qAfterFailure.monthlyCount).toBe(0);
      expect(Object.keys(qAfterFailure.pendingReservations ?? {}).length).toBe(0);

      const retrySuccess = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-tight-quota-2')
        .send({ difficulty: 'Medium', domain: 'SQL Injection & AppSec', forceFresh: true });
      expect(retrySuccess.status).toBe(200);
      expect(retrySuccess.body.quotaRemainingDaily).toBe(0);
      expect(retrySuccess.body.quotaRemainingMonthly).toBe(0);

      const qAfterSuccess = await store.getUsageQuota('user:uid-alice-p1');
      expect(qAfterSuccess.dailyCount).toBe(1);
      expect(qAfterSuccess.monthlyCount).toBe(1);
      expect(Object.keys(qAfterSuccess.pendingReservations ?? {}).length).toBe(0);

      const blockedSecond = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set('X-Idempotency-Key', 'idem-tight-quota-3')
        .send({ difficulty: 'Medium', domain: 'SQL Injection & AppSec', forceFresh: true });
      expect(blockedSecond.status).toBe(429);
    }
  });
});
