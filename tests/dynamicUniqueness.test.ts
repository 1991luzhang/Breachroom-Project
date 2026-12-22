import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig, type ServerConfig } from '../server/config';
import {
  buildSignatureFromPoolScenario,
  poolScenarioToGeneratedData,
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
  type ValidatedPoolScenario,
} from '../server/fallbackPool';
import {
  AllModelsUnavailableError,
  createGeminiGateway,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  DuplicateScenarioGeneratedError,
  type GeminiGateway,
  type GeneratedScenarioData,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  buildScenarioSignature,
  compareScenarioSignatures,
  findDuplicateInHistory,
  type EncounterScenarioSignature,
} from '../shared/scenarioFingerprint';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';
import {
  deleteGuestChallenge,
  getGuestEncounterHistory,
  queryGuestChallengeLibrary,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
} from '../src/utils/guestChallengeLibrary';
import { withRawSelectionTasks, withSelectionTasks } from './helpers/dynamicSelectionFixture';

const TEST_USERS: Record<
  string,
  { uid: string; email: string; name: string | null; emailVerified: boolean }
> = {
  'tok-user-a': {
    uid: 'uid_unique_alpha_001',
    email: 'alpha@example.com',
    name: 'Alpha Analyst',
    emailVerified: true,
  },
  'tok-user-b': {
    uid: 'uid_unique_bravo_002',
    email: 'bravo@example.com',
    name: 'Bravo Analyst',
    emailVerified: true,
  },
};

const fakeTokenVerifier: TokenVerifier = async (token: string) => {
  const found = TEST_USERS[token];
  if (!found) throw new Error('Invalid test token');
  return found;
};

function cloneAndCosmeticallyMutateScenario(
  base: ValidatedPoolScenario,
  overrides?: { title?: string; incidentId?: string }
): GeneratedScenarioData {
  const swapIdentifiers = (text: string): string =>
    text
      .replace(/192\.0\.2\.\d+/g, '198.51.100.214')
      .replace(/198\.51\.100\.\d+/g, '203.0.113.77')
      .replace(/203\.0\.113\.\d+/g, '192.0.2.199')
      .replace(/10\.(\d+)\.(\d+)\.(\d+)/g, '172.24.$2.$3')
      .replace(/2026-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '2026-11-19T14:42:09Z')
      .replace(/\b([a-z]+)-(?:rtr|fw|sw|srv|gw|node|core|edge)-0?\d+\b/gi, '$1-border-99')
      .replace(/\.internal\b/g, '.corp');

  const baseGen = poolScenarioToGeneratedData(base);
  return {
    ...baseGen,
    incidentId: overrides?.incidentId ?? 'INC-COSMETIC-9999',
    title: overrides?.title ?? `Completely Renamed Incident ${Math.random().toString(36).slice(2, 7)}`,
    briefing: swapIdentifiers(baseGen.briefing),
    objective: swapIdentifiers(baseGen.objective),
    evidence: baseGen.evidence.map((ev, idx) => ({
      ...ev,
      id: `ev-${idx + 1}`,
      sourceDevice: ev.sourceDevice ? swapIdentifiers(ev.sourceDevice) : ev.sourceDevice,
      content: swapIdentifiers(ev.content),
    })),
    expectedAnswer: swapIdentifiers(baseGen.expectedAnswer),
    explanation: swapIdentifiers(baseGen.explanation),
    rootCause: baseGen.rootCause ? swapIdentifiers(baseGen.rootCause) : baseGen.rootCause,
    remediationSteps: baseGen.remediationSteps?.map(swapIdentifiers),
    containmentSteps: baseGen.containmentSteps?.map(swapIdentifiers),
    defensiveRecommendations: baseGen.defensiveRecommendations?.map(swapIdentifiers),
    tokensUsed: 1200,
  };
}

function buildDistinctFreshScenarioForDomain(
  domain: string,
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Expert',
  variant: 1 | 2
): GeneratedScenarioData {
  if (variant === 1) {
    return {
      incidentId: 'INC-FRESH-OSPF-701',
      environment: 'Enterprise Campus Core Routing Fabric',
      severity: 'High',
      title: 'Unauthorized OSPF Passive-Interface Removal and Rogue DR Election on Campus Distribution',
      domain,
      briefing:
        'At 2026-07-18T09:10:00Z, internal traffic from VLAN 140 began traversing an unauthorized lab workstation before reaching the data center core. Inspect the OSPF adjacency table, running configuration diff, and OSPF hello packet capture.',
      objective:
        'Determine how the unauthorized host formed an OSPF adjacency on the user access VLAN, why it won Designated Router status, and specify the exact OSPF hardening configuration required.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Distribution Switch OSPF Neighbor Table',
          category: 'Routing Telemetry',
          formatHint: 'config',
          sourceDevice: 'dist-sw-01',
          content: [
            'Neighbor ID     Pri   State           Dead Time   Address         Interface',
            '10.255.0.1        1   FULL/BDR        00:00:37    10.140.0.1      Vlan140',
            '10.140.0.88     255   FULL/DR         00:00:38    10.140.0.88     Vlan140',
            '10.255.0.2        1   FULL/  -        00:00:35    10.255.12.2     TenGigabitEthernet1/1/1',
            'Area 0 authentication: none configured on Vlan140',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'Running-Config OSPF Section and Change Audit',
          category: 'Configuration',
          formatHint: 'config',
          sourceDevice: 'dist-sw-01',
          content: [
            'router ospf 10',
            ' router-id 10.255.0.1',
            ' passive-interface default',
            ' no passive-interface TenGigabitEthernet1/1/1',
            ' no passive-interface Vlan140',
            ' network 10.140.0.0 0.0.0.255 area 0',
            '! Audit 2026-07-18T09:08:12Z user=netops-temp: executed "no passive-interface Vlan140"',
          ].join('\n'),
        },
        {
          id: 'ev-3',
          label: 'VLAN 140 Multicast OSPF Hello Capture',
          category: 'Packet Capture',
          formatHint: 'pcap',
          sourceDevice: 'span-sensor-02',
          content: [
            '2026-07-18T09:09:40Z IP 10.140.0.88 > 224.0.0.5: OSPFv2 Hello area 0.0.0.0 prio=255 auth=null',
            '2026-07-18T09:09:42Z IP 10.140.0.88 > 224.0.0.5: OSPFv2 LSU Type-1 Router-LSA metric=1 default-summary',
            '2026-07-18T09:09:45Z ARP 10.140.0.88 is-at 00:50:56:ab:44:19 (workstation port Gi1/0/24)',
            '2026-07-18T09:10:01Z IP 10.140.0.45 > 10.200.10.20: redirected via next-hop 10.140.0.88',
            '2026-07-18T09:10:04Z SYSLOG %OSPF-5-ADJCHG: Process 10, Nbr 10.140.0.88 on Vlan140 from LOADING to FULL',
          ].join('\n'),
        },
      ],
      topology: null,
      recommendedReportSections: ['Root Cause', 'Supporting Evidence', 'Remediation'],
      hints: [
        'Check why OSPF Hello packets are being sent and accepted on an end-user VLAN SVI.',
        'Compare the OSPF router priority advertised by 10.140.0.88 and check Area 0 authentication.',
        'Restore passive-interface on Vlan140, shut or isolate Gi1/0/24, and enable cryptographic OSPF authentication on transit links.',
      ],
      expectedAnswer:
        'An operator executed "no passive-interface Vlan140" under router ospf 10 on dist-sw-01 without OSPF authentication, allowing rogue host 10.140.0.88 on port Gi1/0/24 to send OSPFv2 Hellos with priority 255, become DR on Vlan140, and inject low-metric LSAs. Remediate by re-enabling "passive-interface Vlan140", isolating port Gi1/0/24, clearing the rogue OSPF neighbor/LSDB, and enforcing OSPF HMAC-SHA-256 authentication on legitimate core transit interfaces.',
      acceptableAlternativeAnswers: [
        'Re-apply passive-interface Vlan140 on dist-sw-01, disable access port Gi1/0/24 hosting 10.140.0.88, reset OSPF process/neighbors, and configure OSPFv2 cryptographic SHA authentication.',
      ],
      evaluationCriteria: [
        'Identifies removal of passive-interface on Vlan140 and lack of OSPF authentication.',
        'Identifies rogue host 10.140.0.88 advertising OSPF priority 255 to win DR and inject LSAs.',
        'Recommends restoring passive-interface Vlan140, isolating Gi1/0/24, and enabling OSPF cryptographic authentication.',
      ],
      rubric: [
        {
          category: 'Root Cause Identification',
          weight: 40,
          criteria: 'Identifies no passive-interface Vlan140 and unauthenticated OSPF adjacency with 10.140.0.88 (priority 255).',
          evidenceRefs: ['ev-1', 'ev-2'],
        },
        {
          category: 'Evidence Correlation',
          weight: 30,
          criteria: 'Correlates multicast 224.0.0.5 OSPFv2 Hello/LSA injection on Gi1/0/24 with traffic redirection.',
          evidenceRefs: ['ev-1', 'ev-3'],
        },
        {
          category: 'Remediation & Hardening',
          weight: 30,
          criteria: 'Restores passive-interface Vlan140, isolates rogue port Gi1/0/24, and enables OSPF HMAC-SHA authentication on transit interfaces.',
          evidenceRefs: ['ev-2', 'ev-3'],
        },
      ],
      explanation:
        'Removing passive-interface on Vlan140 exposed unauthenticated OSPFv2 on an end-user subnet, enabling 10.140.0.88 to form a FULL adjacency with priority 255 and hijack routing.',
      incidentSummary:
        'Rogue workstation 10.140.0.88 hijacked VLAN 140 routing via unauthenticated OSPFv2 after Vlan140 was removed from passive-interface.',
      rootCause:
        'Execution of "no passive-interface Vlan140" without OSPF authentication enabled rogue host 10.140.0.88 (priority 255) to form an OSPF adjacency and inject LSAs.',
      supportingEvidence: [
        {
          evidenceId: 'ev-1',
          artifactLabel: 'Distribution Switch OSPF Neighbor Table',
          finding: '10.140.0.88 is FULL/DR with priority 255 on Vlan140 with null authentication.',
          supportsConclusion: 'Confirms active OSPF adjacency and DR takeover by an access-layer IP.',
        },
        {
          evidenceId: 'ev-2',
          artifactLabel: 'Running-Config OSPF Section and Change Audit',
          finding: '"no passive-interface Vlan140" was added at 09:08:12Z.',
          supportsConclusion: 'Explains why OSPF Hellos were accepted on the user SVI.',
        },
      ],
      stepByStepExplanation: [
        'Inspect ev-2 to see "no passive-interface Vlan140" removed passive protection on the user VLAN.',
        'Correlate ev-1 and ev-3 showing 10.140.0.88 on port Gi1/0/24 sending OSPFv2 Hellos with priority 255 and null auth.',
        'Re-enable passive-interface Vlan140, isolate Gi1/0/24, and configure OSPF SHA-256 authentication on core links.',
      ],
      containmentSteps: ['Shut down or quarantine switchport Gi1/0/24 hosting 10.140.0.88.'],
      remediationSteps: [
        'Configure "passive-interface Vlan140" under router ospf 10 on dist-sw-01.',
        'Enable OSPF cryptographic HMAC-SHA-256 authentication on TenGigabitEthernet1/1/1.',
      ],
      verificationSteps: ['Verify "show ip ospf neighbor" lists only 10.255.0.2 on TenGigabitEthernet1/1/1.'],
      keyTakeaways: ['Always keep user SVIs passive in IGP and enforce cryptographic routing authentication.'],
      keyEvidenceSupportingSolution: [
        'Distribution Switch OSPF Neighbor Table',
        'Running-Config OSPF Section and Change Audit',
      ],
      cybersecurityConcepts: [domain, 'IGP Control-Plane Hardening'],
      defensiveRecommendations: ['Enforce passive-interface default and OSPF HMAC-SHA-256 authentication.'],
      tokensUsed: 1500,
    };
  }

  return {
    incidentId: 'INC-FRESH-GRE-702',
    environment: 'Hybrid WAN Branch Aggregation Edge',
    severity: 'High',
    title: 'Recursive Routing Flap and Unencrypted GRE Tunnel Next-Hop Hijack on WAN Edge',
    domain,
    briefing:
      'At 2026-08-03T13:20:00Z, branch tunnel Tunnel20 on wan-edge-01 began flapping continuously with %TUN-5-RECURDOWN syslog alerts while branch subnet traffic leaked in cleartext over the ISP transit interface.',
    objective:
      'Identify why GRE Tunnel20 entered recursive routing collapse and leaked cleartext branch payloads, and specify the routing and IPsec tunnel protection fixes required.',
    evidence: [
      {
        id: 'ev-1',
        label: 'WAN Edge Syslog and Tunnel Status',
        category: 'System Logs',
        formatHint: 'syslog',
        sourceDevice: 'wan-edge-01',
        content: [
          '2026-08-03T13:20:04Z wan-edge-01 %TUN-5-RECURDOWN: Tunnel20 temporarily disabled due to recursive routing',
          '2026-08-03T13:20:05Z wan-edge-01 %LINEPROTO-5-UPDOWN: Line protocol on Interface Tunnel20, changed state to down',
          'Tunnel20 source 198.51.100.10, destination 203.0.113.50, tunnel mode gre ip',
          'Tunnel protection: NONE (ipsec profile not attached)',
          ' difficulty=' + difficulty,
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Routing Table and EIGRP Learned Prefixes',
        category: 'Routing Telemetry',
        formatHint: 'config',
        sourceDevice: 'wan-edge-01',
        content: [
          'D     203.0.113.0/24 [90/268800] via 172.16.20.2, 00:00:03, Tunnel20',
          'S*    0.0.0.0/0 [1/0] via 198.51.100.1, GigabitEthernet0/0',
          'router eigrp 100',
          ' network 172.16.20.0 0.0.0.3',
          '! Branch router advertised public 203.0.113.0/24 inside EIGRP over Tunnel20 without prefix-list filter',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Exterior Interface Packet Capture',
        category: 'Packet Capture',
        formatHint: 'pcap',
        sourceDevice: 'wan-tap-01',
        content: [
          '2026-08-03T13:19:59Z IP 198.51.100.10 > 203.0.113.50: GREv0, proto IPv4 (cleartext, no ESP/IKE)',
          '2026-08-03T13:20:06Z IP 10.40.12.15 > 10.90.4.10: TCP 445 fallback routed via default gateway 198.51.100.1',
          '2026-08-03T13:20:07Z ICMP 198.51.100.1 > 198.51.100.10: Destination net unreachable for 10.90.4.10',
          '2026-08-03T13:20:14Z %DUAL-5-NBRCHANGE: EIGRP-IPv4 100: Neighbor 172.16.20.2 (Tunnel20) is down: interface down',
          '2026-08-03T13:20:19Z %LINEPROTO-5-UPDOWN: Line protocol on Interface Tunnel20, changed state to up',
        ].join('\n'),
      },
    ],
    topology: null,
    recommendedReportSections: ['Root Cause', 'Supporting Evidence', 'Remediation'],
    hints: [
      'Check how wan-edge-01 resolves the route to the GRE tunnel destination 203.0.113.50.',
      'Inspect Tunnel20 protection status and why traffic leaked to the ISP default route during tunnel down cycles.',
      'Pin a /32 static route for 203.0.113.50 via ISP next-hop 198.51.100.1, filter public endpoints out of EIGRP, and attach an IPsec tunnel protection profile.',
    ],
    expectedAnswer:
      'Branch EIGRP advertised 203.0.113.0/24 over Tunnel20 with administrative distance 90, overriding the default static route for tunnel destination 203.0.113.50 and causing recursive routing collapse (%TUN-5-RECURDOWN), while Tunnel20 lacked an IPsec protection profile and RFC1918 null-route blackhole guard. Fix by adding a specific static /32 route for 203.0.113.50 via 198.51.100.1, filtering tunnel endpoint prefixes from EIGRP with a distribute-list/prefix-list, attaching an IPsec profile ("tunnel protection ipsec profile"), and blocking RFC1918 egress on GigabitEthernet0/0.',
    acceptableAlternativeAnswers: [
      'Pin 203.0.113.50/32 to ISP gateway 198.51.100.1, filter 203.0.113.0/24 from EIGRP on Tunnel20, apply IPsec tunnel protection on Tunnel20, and block private RFC1918 leakage on WAN egress.',
    ],
    evaluationCriteria: [
      'Identifies EIGRP advertising tunnel destination 203.0.113.0/24 over Tunnel20 causing recursive routing flaps.',
      'Identifies missing IPsec tunnel protection on GRE Tunnel20 and private RFC1918 fallback leakage to ISP.',
      'Recommends /32 static route for tunnel destination, EIGRP prefix filtering, IPsec profile attachment, and WAN RFC1918 egress block.',
    ],
    rubric: [
      {
        category: 'Root Cause Identification',
        weight: 40,
        criteria: 'Explains EIGRP AD 90 route for 203.0.113.0/24 over Tunnel20 causing %TUN-5-RECURDOWN and missing IPsec profile.',
        evidenceRefs: ['ev-1', 'ev-2'],
      },
      {
        category: 'Evidence Correlation',
        weight: 30,
        criteria: 'Correlates cleartext GREv0 capture and RFC1918 leakage during tunnel down intervals.',
        evidenceRefs: ['ev-1', 'ev-3'],
      },
      {
        category: 'Remediation & Hardening',
        weight: 30,
        criteria: 'Specifies /32 static route to 198.51.100.1, EIGRP prefix filter, IPsec tunnel protection, and egress RFC1918 filter.',
        evidenceRefs: ['ev-2', 'ev-3'],
      },
    ],
    explanation:
      'Learning the GRE tunnel outer destination via the tunnel itself caused recursive collapse, while missing IPsec protection and egress filtering exposed branch traffic.',
    incidentSummary:
      'EIGRP recursive routing collapsed Tunnel20 and missing IPsec/egress filtering leaked branch traffic.',
    rootCause:
      'Unfiltered EIGRP route 203.0.113.0/24 learned via Tunnel20 caused recursive routing collapse on an unencrypted GRE tunnel without RFC1918 WAN egress filtering.',
    supportingEvidence: [
      {
        evidenceId: 'ev-1',
        artifactLabel: 'WAN Edge Syslog and Tunnel Status',
        finding: '%TUN-5-RECURDOWN on Tunnel20 with Tunnel protection: NONE.',
        supportsConclusion: 'Confirms recursive routing flap and missing IPsec encryption.',
      },
      {
        evidenceId: 'ev-2',
        artifactLabel: 'Routing Table and EIGRP Learned Prefixes',
        finding: '203.0.113.0/24 learned via EIGRP over Tunnel20.',
        supportsConclusion: 'Shows outer GRE destination routed into its own overlay interface.',
      },
    ],
    stepByStepExplanation: [
      'Observe %TUN-5-RECURDOWN and missing IPsec profile in ev-1.',
      'Confirm in ev-2 that 203.0.113.0/24 is learned over Tunnel20 via EIGRP AD 90.',
      'Pin 203.0.113.50/32 to 198.51.100.1, filter EIGRP prefixes, enable IPsec protection, and block RFC1918 WAN egress.',
    ],
    containmentSteps: ['Apply outbound RFC1918 deny ACL on GigabitEthernet0/0 immediately.'],
    remediationSteps: [
      'Configure "ip route 203.0.113.50 255.255.255.255 198.51.100.1" and EIGRP prefix-list filter.',
      'Attach "tunnel protection ipsec profile WAN-IPSEC" on Tunnel20.',
    ],
    verificationSteps: ['Confirm Tunnel20 stays UP/UP with active IPsec SAs and zero %TUN-5-RECURDOWN logs.'],
    keyTakeaways: ['Never allow overlay routing protocols to advertise underlay tunnel endpoints.'],
    keyEvidenceSupportingSolution: [
      'WAN Edge Syslog and Tunnel Status',
      'Routing Table and EIGRP Learned Prefixes',
    ],
    cybersecurityConcepts: [domain, 'Overlay Routing & IPsec Protection'],
    defensiveRecommendations: ['Filter underlay endpoints from overlay IGPs and enforce IPsec on GRE tunnels.'],
    tokensUsed: 1520,
  };
}

describe('Dynamic Challenge Mode — Strict Scenario Uniqueness & Persistent Encounter History', () => {
  const tempDirs: string[] = [];

  const memStorage = new Map<string, string>();
  const ensureLocalStorage = () => {
    if (typeof globalThis.localStorage === 'undefined' || typeof globalThis.localStorage?.clear !== 'function') {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => (memStorage.has(k) ? memStorage.get(k)! : null),
          setItem: (k: string, v: string) => {
            memStorage.set(k, String(v));
          },
          removeItem: (k: string) => {
            memStorage.delete(k);
          },
          clear: () => {
            memStorage.clear();
          },
        },
      });
    }
  };

  beforeEach(() => {
    ensureLocalStorage();
    globalThis.localStorage.clear();
  });

  afterEach(() => {
    ensureLocalStorage();
    globalThis.localStorage.clear();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function makeTempStore(
    overrides?: Partial<ServerConfig>,
    options?: { seedPool?: ValidatedPoolScenario[] }
  ) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-unique-'));
    tempDirs.push(dir);
    const config = loadServerConfig({
      dataDir: dir,
      geminiApiKey: 'test-server-key',
      aiReviewMode: 'off',
      generationPipelineMode: 'single_pass',
      fallbackChallengePoolEnabled: true,
      validatedPoolInstantServe: true,
      poolAutoReplenishEnabled: false,
      rateLimitGenPerMin: 60,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
      quotaGuestDaily: 10,
      ...overrides,
    });
    const logger = new StructuredLogger(true);
    const store = new LocalAtomicStore(config);

    if (options?.seedPool) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'validated-pool.json'),
        JSON.stringify(options.seedPool, null, 2)
      );
    }
    return { dir, config, logger, store };
  }

  describe('1. Deterministic Content Fingerprinting & Duplicate Detection', () => {
    it('rejects cosmetic clones that change title, ID, IP addresses, hostnames, and timestamps', () => {
      const original = SEED_FALLBACK_POOL_SCENARIOS[0];
      const mutatedClone = cloneAndCosmeticallyMutateScenario(original, {
        title: 'Freshly Renamed Network Incident Investigation Alpha',
        incidentId: 'INC-NEW-424242',
      });

      const priorSig = buildSignatureFromPoolScenario(original);
      const cloneSig = buildScenarioSignature({
        id: 'brand-new-challenge-uuid-999',
        difficulty: original.difficulty,
        domain: original.domain,
        title: mutatedClone.title,
        briefing: mutatedClone.briefing,
        objective: mutatedClone.objective,
        evidence: mutatedClone.evidence,
        rootCause: mutatedClone.rootCause ?? null,
        expectedAnswer: mutatedClone.expectedAnswer,
        remediationSteps: mutatedClone.remediationSteps ?? null,
        containmentSteps: mutatedClone.containmentSteps ?? null,
        defensiveRecommendations: mutatedClone.defensiveRecommendations ?? null,
      });

      expect(cloneSig.id).not.toBe(priorSig.id);
      expect(cloneSig.titleKey).not.toBe(priorSig.titleKey);

      const result = compareScenarioSignatures(cloneSig, priorSig);
      expect(result.duplicate).toBe(true);
      expect(result.similarityScore).toBeGreaterThanOrEqual(0.5);

      // Even when compared against a public-only signature (unfinished/deleted client challenge without canonical solution unlocked)
      const publicOnlyPriorSig = buildScenarioSignature({
        id: 'client-saved-chal-1',
        difficulty: original.difficulty,
        domain: original.domain,
        title: original.title,
        briefing: original.briefing,
        objective: original.objective,
        evidence: original.evidence,
      });
      const vsPublicOnly = compareScenarioSignatures(cloneSig, publicOnlyPriorSig);
      expect(vsPublicOnly.duplicate).toBe(true);
    });

    it('allows genuinely different investigations covering the same security domain and concept', () => {
      const domain = 'Routing Security and BGP';
      const ospfScenario = buildDistinctFreshScenarioForDomain(domain, 'Medium', 1);
      const greEigrpScenario = buildDistinctFreshScenarioForDomain(domain, 'Medium', 2);

      const sigA = buildScenarioSignature({
        id: 'scen-a',
        difficulty: 'Medium',
        domain,
        title: ospfScenario.title,
        briefing: ospfScenario.briefing,
        objective: ospfScenario.objective,
        evidence: ospfScenario.evidence,
        rootCause: ospfScenario.rootCause ?? null,
        expectedAnswer: ospfScenario.expectedAnswer,
        remediationSteps: ospfScenario.remediationSteps ?? null,
      });
      const sigB = buildScenarioSignature({
        id: 'scen-b',
        difficulty: 'Medium',
        domain,
        title: greEigrpScenario.title,
        briefing: greEigrpScenario.briefing,
        objective: greEigrpScenario.objective,
        evidence: greEigrpScenario.evidence,
        rootCause: greEigrpScenario.rootCause ?? null,
        expectedAnswer: greEigrpScenario.expectedAnswer,
        remediationSteps: greEigrpScenario.remediationSteps ?? null,
      });

      const cmp = compareScenarioSignatures(sigA, sigB);
      expect(cmp.duplicate).toBe(false);

      // Pairwise audit across same-domain scenarios in SEED_FALLBACK_POOL_SCENARIOS:
      // - Variants expanded from the same single-incident DomainSeedBlueprint (`INC-SEED-<CODE>-*`)
      //   carry different titles across difficulties while sharing the exact same incident & solution,
      //   so content fingerprinting MUST detect them as duplicates (`duplicate === true`).
      // - Genuinely distinct curated scenarios in the same domain (different incident families)
      //   must NEVER falsely collide (`duplicate === false`).
      const getBlueprintFamily = (s: ValidatedPoolScenario): string =>
        s.incidentId?.match(/^INC-SEED-([A-Z0-9]+)-/)?.[1] ?? s.id;

      const byDomain = new Map<
        string,
        Array<{ family: string; sig: EncounterScenarioSignature }>
      >();
      for (const s of SEED_FALLBACK_POOL_SCENARIOS) {
        const list = byDomain.get(s.domain) ?? [];
        list.push({ family: getBlueprintFamily(s), sig: buildSignatureFromPoolScenario(s) });
        byDomain.set(s.domain, list);
      }
      let verifiedSameFamilyDuplicatePairs = 0;
      let verifiedDistinctSameDomainPairs = 0;
      for (const [dom, entries] of byDomain.entries()) {
        for (let i = 0; i < entries.length; i++) {
          for (let j = i + 1; j < entries.length; j++) {
            const pairCmp = compareScenarioSignatures(entries[i].sig, entries[j].sig);
            if (entries[i].family === entries[j].family) {
              expect(
                pairCmp.duplicate,
                `[${dom}] same-blueprint variants "${entries[i].sig.titleKey}" vs "${entries[j].sig.titleKey}" must be detected as duplicate`
              ).toBe(true);
              verifiedSameFamilyDuplicatePairs += 1;
            } else {
              expect(
                pairCmp.duplicate,
                `[${dom}] distinct scenarios "${entries[i].sig.titleKey}" vs "${entries[j].sig.titleKey}" -> score=${pairCmp.similarityScore} obj=${pairCmp.objectiveSimilarity} ev=${pairCmp.evidenceSimilarity} sol=${pairCmp.solutionSimilarity} reason=${pairCmp.reason}`
              ).toBe(false);
              verifiedDistinctSameDomainPairs += 1;
            }
          }
        }
      }
      expect(verifiedSameFamilyDuplicatePairs).toBeGreaterThan(0);
      expect(verifiedDistinctSameDomainPairs).toBeGreaterThan(0);
    });

    it('never falls back to encountered or completed pool scenarios even when requireUnseen is omitted', () => {
      const sample = SEED_FALLBACK_POOL_SCENARIOS.filter((s) => s.difficulty === 'Easy').slice(0, 2);
      expect(sample.length).toBe(2);

      const sig0 = buildSignatureFromPoolScenario(sample[0]);
      // Clone sample[1] with a different title so only content fingerprinting catches it
      const renamedCloneOf1: ValidatedPoolScenario = {
        ...sample[1],
        id: 'pool-renamed-clone',
        title: 'Renamed Clone Title For Testing Strict Fingerprint Exclusion',
      };
      const sig1 = buildSignatureFromPoolScenario(sample[1]);

      const match = selectBestFallbackScenario({
        pool: [sample[0], renamedCloneOf1],
        difficulty: 'Easy',
        completedKeys: [],
        encounteredKeys: [],
        encounteredSignatures: [sig0, sig1],
      });
      expect(match).toBeNull();
    });
  });

  describe('2. Repeated Generation, Deletion Persistence & Gemini Bounded Uniqueness Retries', () => {
    it('serves unseen pool scenario first, transitions to Gemini when pool is exhausted, rejects duplicate AI output with 0 extra user quota, and excludes deleted/unfinished/completed challenges', async () => {
      const targetDomain = 'Routing Security and BGP';
      const matchingSeeds = SEED_FALLBACK_POOL_SCENARIOS.filter(
        (s) => s.difficulty === 'Medium' && s.domain === targetDomain
      );
      expect(matchingSeeds.length).toBeGreaterThanOrEqual(1);

      const { config, logger, store } = makeTempStore({
        quotaFreeDaily: 5,
        aiReviewMode: 'off',
        generationPipelineMode: 'single_pass',
      });
      const metrics = new MetricsRegistry();

      // Pre-mark any extra seeds in targetDomain beyond the first one so the pool has exactly 1 unseen seed
      for (const extra of matchingSeeds.slice(1)) {
        await store.recordEncounterScenarioSignatures('user:uid_unique_alpha_001', [
          buildSignatureFromPoolScenario(extra),
        ]);
      }

      const geminiPromptsSeen: string[] = [];
      let geminiCallIndex = 0;

      // Call 1 to Gemini will return a cosmetic clone (renamed title, swapped IPs/hostnames/timestamps) of matchingSeeds[0]!
      // Call 2 (internal bounded duplicate retry) will return a genuinely distinct investigation (OSPF passive-interface).
      // Call 3 (subsequent user generation after deleting challenge 2) will first try a clone of challenge 2, then return distinct GRE/EIGRP investigation!
      const ospfFresh = buildDistinctFreshScenarioForDomain(targetDomain, 'Medium', 1);
      const greFresh = buildDistinctFreshScenarioForDomain(targetDomain, 'Medium', 2);

      const gateway = createGeminiGateway(
        config,
        logger,
        metrics,
        async (params) => {
          geminiCallIndex += 1;
          const promptText = JSON.stringify(params.contents);
          geminiPromptsSeen.push(promptText);

          let payload: GeneratedScenarioData;
          if (geminiCallIndex === 1) {
            payload = cloneAndCosmeticallyMutateScenario(matchingSeeds[0], {
              title: 'Disguised Cosmetic Clone Of First Pool Scenario',
              incidentId: 'INC-CLONE-101',
            });
          } else if (geminiCallIndex === 2) {
            payload = ospfFresh;
          } else if (geminiCallIndex === 3) {
            // Attempt to return a renamed/re-IP'd clone of the DELETED ospfFresh scenario!
            payload = {
              ...ospfFresh,
              incidentId: 'INC-CLONE-DELETED-202',
              title: 'Renamed Duplicate Of Deleted OSPF Campus Distribution Scenario',
              briefing: ospfFresh.briefing.replace(/10\.140\.0\.\d+/g, '172.30.9.88'),
              evidence: ospfFresh.evidence.map((e) => ({
                ...e,
                content: e.content
                  .replace(/10\.140\.0\.88/g, '172.30.9.88')
                  .replace(/dist-sw-01/g, 'core-sw-77'),
              })),
            };
          } else {
            payload = greFresh;
          }

          return {
            text: JSON.stringify(withRawSelectionTasks(payload, 'Medium')),
            usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 800 },
          } as never;
        }
      );

      const { app } = await createApp({
        config,
        store,
        gemini: gateway,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      // Request 1: Should immediately launch the 1 unseen validated pool scenario (0 Gemini calls)
      const gen1 = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Medium',
          domain: targetDomain,
          preferValidatedPool: true,
        });
      expect(gen1.status).toBe(200);
      expect(gen1.body.title).toBe(matchingSeeds[0].title);
      expect(gen1.body.servedFromValidatedPool).toBe(true);
      expect(geminiCallIndex).toBe(0);
      // Leave gen1 UNFINISHED/ABANDONED (do not submit an answer).

      // Request 2 (same topic + difficulty):
      // Pool is now exhausted for this user; invokes Gemini.
      // Gemini attempt 1 returns cosmetic clone of gen1 -> rejected internally -> bounded retry returns ospfFresh!
      const gen2 = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Medium',
          domain: targetDomain,
          preferValidatedPool: true,
        });
      expect(gen2.status).toBe(200);
      expect(gen2.body.title).toBe(ospfFresh.title);
      expect(gen2.body.title).not.toBe(gen1.body.title);
      expect(geminiCallIndex).toBe(2);
      // Verify Gemini received previous scenario summary context
      expect(geminiPromptsSeen[0]).toContain('PREVIOUSLY ENCOUNTERED SCENARIOS BY THIS ANALYST');
      expect(geminiPromptsSeen[1]).toContain('CRITICAL UNIQUENESS REJECTION');

      // Verify internal duplicate retry did NOT charge extra user quota (2 challenges delivered = 2 dailyUsed, NOT 3!)
      const entAfter2 = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(entAfter2.status).toBe(200);
      expect(entAfter2.body.dailyUsed).toBe(2);

      // Now DELETE gen2 from the user's saved Challenge Library!
      expect(gen2.body.challengeId).toBeTruthy();
      const delRes = await request(app)
        .delete(`/api/dynamic-challenges/library/${gen2.body.challengeId}`)
        .set('Authorization', 'Bearer tok-user-a');
      expect(delRes.status).toBe(200);

      // Request 3 (same topic + difficulty):
      // Deleting gen2 MUST NOT erase its encounter history!
      // Gemini call 3 tries to return a renamed/re-IP'd clone of deleted gen2 -> rejected -> call 4 returns greFresh!
      const gen3 = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Medium',
          domain: targetDomain,
          preferValidatedPool: true,
        });
      expect(gen3.status).toBe(200);
      expect(gen3.body.title).toBe(greFresh.title);
      expect(geminiCallIndex).toBe(4);

      // Still only 3 user quota credits consumed across 3 delivered unique challenges!
      const entAfter3 = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(entAfter3.body.dailyUsed).toBe(3);

      // Replay & Resume remain completely separate and functional in Challenge Library for remaining saved challenges (gen1 & gen3)
      const resumeGen1 = await request(app)
        .post(`/api/dynamic-challenges/library/${gen1.body.challengeId}/resume`)
        .set('Authorization', 'Bearer tok-user-a')
        .send({});
      expect(resumeGen1.status).toBe(200);
      expect(resumeGen1.body.challenge.title).toBe(gen1.body.title);
    });
  });

  describe('3. Cross-Device / Cross-Deployment UID History & Account/Guest Isolation', () => {
    it('preserves UID encounter history across fresh server deployments via synced signatures while keeping User B and Guest isolated', async () => {
      const targetDomain = 'Zero Trust and Microsegmentation';
      const domainSeeds = SEED_FALLBACK_POOL_SCENARIOS.filter(
        (s) => s.difficulty === 'Easy' && s.domain === targetDomain
      );
      expect(domainSeeds.length).toBeGreaterThanOrEqual(1);
      const seedScenario = domainSeeds[0];

      // Simulate User A having encountered & deleted seedScenario on Device 1 / Deployment 1
      // (Firestore `users/{uid}/private/encounterHistory` holds the public/canonical signature)
      const syncedClientSig = buildScenarioSignature({
        id: 'deleted-on-device-1',
        difficulty: seedScenario.difficulty,
        domain: seedScenario.domain,
        title: seedScenario.title,
        briefing: seedScenario.briefing,
        objective: seedScenario.objective,
        evidence: seedScenario.evidence,
      });

      // Brand-new Deployment 2 with completely empty local disk store and only `seedScenario` in its Easy pool for this domain
      const { config, logger, store } = makeTempStore(
        { quotaFreeDaily: 5 },
        { seedPool: [seedScenario] }
      );
      const metrics = new MetricsRegistry();

      const failingGemini: GeminiGateway = {
        async generateScenario() {
          throw new AllModelsUnavailableError({
            stage: 'generate',
            category: 'provider_daily_quota',
            attemptedModels: ['gemini-4-hydrogen'],
            skippedModels: [],
          });
        },
      };

      const { app } = await createApp({
        config,
        store,
        gemini: failingGemini,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      // User A requests a new challenge on Deployment 2 with synced Firestore `encounteredSignatures`:
      // Even though Deployment 2 has never seen User A before AND Gemini is down, it MUST NOT return `seedScenario`!
      const userARes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Easy',
          domain: targetDomain,
          preferValidatedPool: true,
          encounteredSignatures: [syncedClientSig],
        });

      // Note: LocalAtomicStore merges SEED_FALLBACK_POOL_SCENARIOS with validated-pool.json.
      // Check if there were other Easy seeds in targetDomain; if only 1 existed, User A gets 503 right away;
      // if multiple existed, User A gets a DIFFERENT unseen one, never seedScenario!
      if (domainSeeds.length === 1) {
        expect(userARes.status).toBe(503);
        expect(userARes.body.error).toBe(
          'No new challenges are currently available for this selection. Please try again later or choose another topic.'
        );
      } else {
        expect(userARes.status).toBe(200);
        expect(userARes.body.title).not.toBe(seedScenario.title);
      }

      // User B (different UID) has NOT encountered `seedScenario` and CAN still receive it!
      const userBRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-b')
        .send({
          difficulty: 'Easy',
          domain: targetDomain,
          preferValidatedPool: true,
        });
      expect(userBRes.status).toBe(200);
      expect(domainSeeds.map((s) => s.title)).toContain(userBRes.body.title);
    });

    it('preserves guest encounter history in localStorage even after deleting a guest saved challenge', () => {
      const sample = SEED_FALLBACK_POOL_SCENARIOS[0];
      const rejectedSave = saveGuestChallengeToLocalLibrary({
        sessionId: 'guest-sess-non-sample',
        challengeId: 'guest-non-sample-1',
        title: sample.title,
        domain: sample.domain,
        difficulty: sample.difficulty,
        briefing: sample.briefing,
        objective: sample.objective,
        evidence: sample.evidence,
        hintsTotal: 3,
        hintsRevealed: 0,
        revealedHints: [],
        hintPenaltyPerHint: 75,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        maxScore: 1000,
        attemptsUsed: 0,
        maxAttempts: 3,
        attemptsRemaining: 3,
        investigationFields: sample.investigationFields,
      });
      expect(rejectedSave.saved).toBe(false);

      const saveRes = saveGuestChallengeToLocalLibrary({
        sessionId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
        challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
        title: sample.title,
        domain: sample.domain,
        difficulty: sample.difficulty,
        briefing: sample.briefing,
        objective: sample.objective,
        evidence: sample.evidence,
        hintsTotal: 3,
        hintsRevealed: 0,
        revealedHints: [],
        hintPenaltyPerHint: 75,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
        maxScore: 1000,
        attemptsUsed: 0,
        maxAttempts: 3,
        attemptsRemaining: 3,
        investigationFields: sample.investigationFields,
      });
      expect(saveRes.saved).toBe(true);
      expect(saveRes.challengeId).toBe(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID);

      recordGuestChallengeEvaluation(
        GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
        'sample-answer',
        {
          sessionId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
          correct: true,
          scorePercent: 100,
          score: 1000,
          maxScore: 1000,
          hintsUsed: 0,
          hintPenalty: 0,
          feedback: 'Complete',
          whatYouGotRight: ['Root cause verified'],
          whatYouMissed: [],
          keyPointsCovered: ['Root cause verified'],
          keyPointsMissed: [],
          pointsAwarded: 1000,
          attemptsUsed: 1,
          maxAttempts: 3,
          attemptsRemaining: 2,
          canRetry: false,
          completed: true,
          gaveUp: false,
          alreadySubmitted: false,
          solutionBreakdown: null,
        }
      );

      // The single predefined guest sample remains in the guest library even if delete is attempted
      deleteGuestChallenge(saveRes.challengeId!);
      expect(queryGuestChallengeLibrary({}).summary.total).toBe(1);

      // Guest encounter ledger still retains the fingerprint so cosmetic clones are detected!
      const guestHistory = getGuestEncounterHistory();
      expect(guestHistory.length).toBe(1);
      const clone = cloneAndCosmeticallyMutateScenario(sample, {
        title: 'Renamed Guest Clone Challenge',
      });
      const cloneSig = buildScenarioSignature({
        id: 'new-guest-id',
        difficulty: sample.difficulty,
        domain: sample.domain,
        title: clone.title,
        briefing: clone.briefing,
        objective: clone.objective,
        evidence: clone.evidence,
      });
      expect(findDuplicateInHistory(cloneSig, guestHistory).duplicate).toBe(true);
    });
  });

  describe('4. Exhausted Pool, Gemini Outage, Duplicate Exhaustion & Concurrency', () => {
    it('displays exact required error message, refunds user quota, and never returns an old challenge when pool is exhausted and Gemini is unavailable', async () => {
      const targetDomain = 'Cloud Networking and IAM';
      const domainSeeds = SEED_FALLBACK_POOL_SCENARIOS.filter(
        (s) => s.difficulty === 'Hard' && s.domain === targetDomain
      );

      const { config, logger, store } = makeTempStore({ quotaFreeDaily: 3 });
      const metrics = new MetricsRegistry();

      // Mark all Hard scenarios in targetDomain as already encountered by User A
      await store.recordEncounterScenarioSignatures(
        'user:uid_unique_alpha_001',
        domainSeeds.map((s) => buildSignatureFromPoolScenario(s))
      );

      const outageGemini: GeminiGateway = {
        async generateScenario() {
          throw new AllModelsUnavailableError({
            stage: 'generate',
            category: 'provider_daily_quota',
            attemptedModels: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
            skippedModels: [],
          });
        },
      };

      const { app } = await createApp({
        config,
        store,
        gemini: outageGemini,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Hard',
          domain: targetDomain,
          preferValidatedPool: true,
        });

      expect(res.status).toBe(503);
      expect(res.body.error).toBe(
        'No new challenges are currently available for this selection. Please try again later or choose another topic.'
      );
      expect(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE).toBe(
        'No new challenges are currently available for this selection. Please try again later or choose another topic.'
      );
      expect(res.body.fallbackAvailable).toBe(false);

      // User generation quota MUST be refunded (0 used)
      const ent = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(ent.body.dailyUsed).toBe(0);
    });

    it('rejects and refunds user quota when Gemini repeatedly generates duplicates across all bounded retries', async () => {
      const targetDomain = 'Layer 2 Security, ARP and DHCP';
      const domainSeeds = SEED_FALLBACK_POOL_SCENARIOS.filter(
        (s) => s.difficulty === 'Easy' && s.domain === targetDomain
      );
      expect(domainSeeds.length).toBeGreaterThanOrEqual(1);

      const { config, logger, store } = makeTempStore({
        quotaFreeDaily: 4,
        aiReviewMode: 'off',
        generationPipelineMode: 'single_pass',
      });
      const metrics = new MetricsRegistry();

      // Mark all Easy pool scenarios in targetDomain as already encountered
      await store.recordEncounterScenarioSignatures(
        'user:uid_unique_alpha_001',
        domainSeeds.map((s) => buildSignatureFromPoolScenario(s))
      );

      let attemptsMade = 0;
      const alwaysDuplicateGateway = createGeminiGateway(
        config,
        logger,
        metrics,
        async () => {
          attemptsMade += 1;
          const clone = cloneAndCosmeticallyMutateScenario(domainSeeds[0], {
            title: `Repeated Cosmetic Clone Attempt ${attemptsMade}`,
            incidentId: `INC-DUP-${attemptsMade}`,
          });
          return {
            text: JSON.stringify(withRawSelectionTasks(clone, 'Easy')),
            usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 600 },
          } as never;
        }
      );

      const { app } = await createApp({
        config,
        store,
        gemini: alwaysDuplicateGateway,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({
          difficulty: 'Easy',
          domain: targetDomain,
          preferValidatedPool: true,
        });

      // Bounded retries: 1 initial attempt + 2 bounded duplicate retries = 3 calls total
      expect(attemptsMade).toBe(3);
      expect(res.status).toBe(503);
      expect(res.body.errorCode).toBe('no_new_challenges_available');
      expect(res.body.error).toBe(
        'No new challenges are currently available for this selection. Please try again later or choose another topic.'
      );

      // User generation quota MUST be refunded to 0
      const ent = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(ent.body.dailyUsed).toBe(0);
      expect(DuplicateScenarioGeneratedError).toBeDefined();
    });

    it('rejects duplicate Stage 1 canonical blueprint early in multi_stage pipeline before Stage 2 artifact generation', async () => {
      const targetDomain = 'Routing Security and BGP';
      const ospfEncountered = buildDistinctFreshScenarioForDomain(targetDomain, 'Medium', 1);
      const greDistinct = buildDistinctFreshScenarioForDomain(targetDomain, 'Medium', 2);

      const { config, logger, store } = makeTempStore({
        quotaFreeDaily: 5,
        aiReviewMode: 'off',
        generationPipelineMode: 'multi_stage',
        validatedPoolInstantServe: false,
      });
      const metrics = new MetricsRegistry();

      // Record ospfEncountered in User A's encounter ledger
      await store.recordEncounterScenarioSignatures('user:uid_unique_alpha_001', [
        buildScenarioSignature({
          id: 'prior-ospf-chal',
          difficulty: 'Medium',
          domain: targetDomain,
          title: ospfEncountered.title,
          briefing: ospfEncountered.briefing,
          objective: ospfEncountered.objective,
          evidence: ospfEncountered.evidence,
          rootCause: ospfEncountered.rootCause ?? null,
          expectedAnswer: ospfEncountered.expectedAnswer,
          remediationSteps: ospfEncountered.remediationSteps ?? null,
        }),
      ]);

      let aiCall = 0;
      const multiStageGateway = createGeminiGateway(
        config,
        logger,
        metrics,
        async () => {
          aiCall += 1;
          if (aiCall === 1) {
            // Stage 1 attempt 1: returns a renamed/re-IP'd CanonicalScenario blueprint of ospfEncountered!
            return {
              text: JSON.stringify({
                incidentId: 'INC-BP-DUP-01',
                domain: targetDomain,
                difficulty: 'Medium',
                severity: 'High',
                title: 'Rebranded Campus SVI OSPF Priority 255 DR Takeover Investigation',
                technicalEnvironment: {
                  organizationType: 'Enterprise Campus',
                  vendorPlatforms: ['Cisco IOS-XE'],
                  architectureSummary: 'Campus distribution switch with user VLAN SVI.',
                  networkSegments: [
                    { name: 'User VLAN', cidr: '172.22.14.0/24', zone: 'Access', purpose: 'Workstations' },
                  ],
                },
                networkTopology: null,
                intendedSecurityRequirements: [
                  'Keep user SVIs passive in OSPF and enforce OSPF HMAC-SHA-256 authentication.',
                ],
                actualDeviceState: [
                  {
                    deviceName: 'campus-dist-99',
                    platform: 'Cisco IOS-XE',
                    role: 'Distribution Switch',
                    interfacesOrEndpoints: ['Vlan220', 'Gi1/0/12'],
                    actualConfigurationState: 'no passive-interface Vlan220 under router ospf 10 without authentication',
                    deviationFromPolicy: 'Removed passive-interface on end-user VLAN SVI allowing rogue OSPF Hellos',
                  },
                ],
                incidentTimeline: [
                  { timestamp: '2026-10-01T11:00:00Z', actorOrDevice: 'campus-dist-99', event: 'no passive-interface Vlan220 applied' },
                ],
                rootCause: {
                  summary:
                    'Execution of no passive-interface on user VLAN without OSPF authentication enabled rogue workstation with priority 255 to form FULL DR adjacency and inject LSAs.',
                  mechanism: 'Unauthenticated OSPFv2 Hello priority 255 DR election on non-passive user SVI',
                  primaryDeviceOrComponent: 'campus-dist-99',
                  exploitedOrBrokenControl: 'OSPF passive-interface and OSPFv2 cryptographic authentication',
                },
                evidenceRelationships: [
                  {
                    evidenceId: 'ev-1',
                    artifactType: 'OSPF Neighbor Table',
                    sourceDevice: 'campus-dist-99',
                    provesWhat: 'Rogue host FULL/DR priority 255 with null authentication on user VLAN',
                    correlatesWithIds: ['ev-2'],
                  },
                  {
                    evidenceId: 'ev-2',
                    artifactType: 'Running Config OSPF Diff',
                    sourceDevice: 'campus-dist-99',
                    provesWhat: 'no passive-interface configured under router ospf 10',
                    correlatesWithIds: ['ev-1', 'ev-3'],
                  },
                  {
                    evidenceId: 'ev-3',
                    artifactType: 'Multicast OSPF Hello Packet Capture',
                    sourceDevice: 'span-01',
                    provesWhat: 'Multicast 224.0.0.5 OSPFv2 Hello prio=255 and LSA injection from access switchport',
                    correlatesWithIds: ['ev-1'],
                  },
                ],
                expectedAnswers: {
                  primaryAnswer:
                    'Operator ran no passive-interface on user VLAN without OSPF authentication, allowing rogue host advertising priority 255 to win DR and inject LSAs; restore passive-interface, isolate access port, and enable OSPF HMAC-SHA-256 authentication.',
                  requiredFindings: [
                    'Identifies no passive-interface on user VLAN and missing OSPF authentication',
                    'Identifies rogue host OSPFv2 priority 255 DR election and LSA injection',
                  ],
                  acceptableAlternativeAnswers: [
                    'Re-enable passive-interface on user SVI, shut rogue switchport, and configure OSPF SHA-256 auth.',
                  ],
                },
                remediationSteps: [
                  {
                    stepOrder: 1,
                    targetDeviceOrControl: 'campus-dist-99',
                    action: 'Restore passive-interface and enable OSPF HMAC-SHA-256 authentication',
                    vendorCommandsOrControls: ['passive-interface Vlan220', 'ip ospf authentication message-digest'],
                    operationalImpactNote: 'Drops unauthorized OSPF adjacency cleanly.',
                  },
                ],
                expectedPostRemediationBehavior: ['Only core transit OSPF neighbor remains FULL.'],
              }),
              usageMetadata: { promptTokenCount: 350, candidatesTokenCount: 550 },
            } as never;
          }

          if (aiCall === 2) {
            // Stage 1 attempt 2 (after Stage 1 duplicate rejection!): returns genuinely distinct GRE/EIGRP blueprint
            return {
              text: JSON.stringify({
                incidentId: 'INC-FRESH-GRE-702',
                domain: targetDomain,
                difficulty: 'Medium',
                severity: 'High',
                title: greDistinct.title,
                technicalEnvironment: {
                  organizationType: 'Hybrid WAN Edge',
                  vendorPlatforms: ['Cisco IOS-XE'],
                  architectureSummary: 'Branch GRE overlay tunnel over ISP underlay.',
                  networkSegments: [
                    { name: 'Branch Overlay', cidr: '172.16.20.0/30', zone: 'WAN', purpose: 'GRE Transit' },
                  ],
                },
                networkTopology: null,
                intendedSecurityRequirements: [
                  'Pin GRE underlay destinations via static /32 route, filter public endpoints from EIGRP, and attach IPsec profile.',
                ],
                actualDeviceState: [
                  {
                    deviceName: 'wan-edge-01',
                    platform: 'Cisco IOS-XE',
                    role: 'WAN Aggregation Router',
                    interfacesOrEndpoints: ['Tunnel20', 'GigabitEthernet0/0'],
                    actualConfigurationState: 'Tunnel20 has no IPsec protection and learns 203.0.113.0/24 over Tunnel20 via EIGRP',
                    deviationFromPolicy: 'Recursive routing collapse (%TUN-5-RECURDOWN) and cleartext GRE leakage',
                  },
                ],
                incidentTimeline: [
                  { timestamp: '2026-08-03T13:20:04Z', actorOrDevice: 'wan-edge-01', event: '%TUN-5-RECURDOWN on Tunnel20' },
                ],
                rootCause: {
                  summary: greDistinct.rootCause,
                  mechanism: 'EIGRP AD 90 route for tunnel destination learned over Tunnel20 causing recursive flap',
                  primaryDeviceOrComponent: 'wan-edge-01',
                  exploitedOrBrokenControl: 'EIGRP prefix filtering and IPsec tunnel protection profile',
                },
                evidenceRelationships: [
                  {
                    evidenceId: 'ev-1',
                    artifactType: 'Syslog',
                    sourceDevice: 'wan-edge-01',
                    provesWhat: '%TUN-5-RECURDOWN and Tunnel protection NONE',
                    correlatesWithIds: ['ev-2'],
                  },
                  {
                    evidenceId: 'ev-2',
                    artifactType: 'Routing Table',
                    sourceDevice: 'wan-edge-01',
                    provesWhat: '203.0.113.0/24 learned via EIGRP over Tunnel20',
                    correlatesWithIds: ['ev-1', 'ev-3'],
                  },
                  {
                    evidenceId: 'ev-3',
                    artifactType: 'Packet Capture',
                    sourceDevice: 'wan-tap-01',
                    provesWhat: 'Cleartext GREv0 and RFC1918 fallback leakage',
                    correlatesWithIds: ['ev-1'],
                  },
                ],
                expectedAnswers: {
                  primaryAnswer: greDistinct.expectedAnswer,
                  requiredFindings: greDistinct.evaluationCriteria,
                  acceptableAlternativeAnswers: greDistinct.acceptableAlternativeAnswers ?? [],
                },
                remediationSteps: [
                  {
                    stepOrder: 1,
                    targetDeviceOrControl: 'wan-edge-01',
                    action: 'Pin /32 static route, filter EIGRP prefixes, and attach IPsec profile',
                    vendorCommandsOrControls: [
                      'ip route 203.0.113.50 255.255.255.255 198.51.100.1',
                      'tunnel protection ipsec profile WAN-IPSEC',
                    ],
                    operationalImpactNote: 'Stabilizes Tunnel20 and encrypts overlay traffic.',
                  },
                ],
                expectedPostRemediationBehavior: ['Tunnel20 stays UP/UP with active IPsec SAs.'],
              }),
              usageMetadata: { promptTokenCount: 350, candidatesTokenCount: 550 },
            } as never;
          }

          // Call 3 is Stage 2 content generation for the accepted Stage 1 GRE blueprint!
          return {
            text: JSON.stringify(withRawSelectionTasks(greDistinct, 'Medium')),
            usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 950 },
          } as never;
        }
      );

      const { app } = await createApp({
        config,
        store,
        gemini: multiStageGateway,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({ difficulty: 'Medium', domain: targetDomain, forceFresh: true });

      expect(res.status).toBe(200);
      expect(res.body.title).toBe(greDistinct.title);
      // Call 1 (Stage 1 dup rejected immediately!) -> Call 2 (Stage 1 fresh blueprint) -> Call 3 (Stage 2 content) = 3 AI calls!
      expect(aiCall).toBe(3);

      const ent = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(ent.body.dailyUsed).toBe(1);
    });

    it('blocks concurrent duplicate generation requests per user without double-charging quota', async () => {
      const targetDomain = 'Routing Security and BGP';
      const { config, logger, store } = makeTempStore({
        quotaFreeDaily: 5,
        validatedPoolInstantServe: false,
      });
      const metrics = new MetricsRegistry();

      let markFirstEntered!: () => void;
      const firstEntered = new Promise<void>((resolve) => {
        markFirstEntered = resolve;
      });
      let releaseFirst!: () => void;
      const gate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });

      const slowGemini: GeminiGateway = {
        async generateScenario() {
          markFirstEntered();
          await gate;
          return withSelectionTasks(buildDistinctFreshScenarioForDomain(targetDomain, 'Medium', 1), 'Medium');
        },
      };

      const { app } = await createApp({
        config,
        store,
        gemini: slowGemini,
        tokenVerifier: wrapTokenVerifierWithTestEligibility(fakeTokenVerifier, store),
        logger,
        metrics,
        enableFrontendMiddleware: false,
      });

      // Eagerly trigger supertest's lazy Thenable with `.then((r) => r)` so req1 enters the server immediately
      const req1Promise = request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({ difficulty: 'Medium', domain: targetDomain, forceFresh: true })
        .then((r) => r);

      await firstEntered;

      const req2 = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok-user-a')
        .send({ difficulty: 'Medium', domain: targetDomain, forceFresh: true });

      expect(req2.status).toBe(409);
      expect(req2.body.errorCode).toBe('generation_in_progress');

      releaseFirst();
      const req1 = await req1Promise;
      expect(req1.status).toBe(200);

      const ent = await request(app)
        .get('/api/account/entitlements')
        .set('Authorization', 'Bearer tok-user-a');
      expect(ent.body.dailyUsed).toBe(1);
    });
  });
});
