import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAllAcademyChallenges } from '../server/academy';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import {
  buildPoolScenarioFromGenerated,
  SEED_FALLBACK_POOL_SCENARIOS,
} from '../server/fallbackPool';
import {
  createGeminiGateway,
  GenerationDeadlineExceededError,
  ScenarioQualityGateError,
  type GeminiGateway,
  type GeneratedScenarioData,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { DETERMINISTIC_REFERENCE_SCENARIOS } from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import { withSelectionTasks } from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-unified-gen-'));
  tempDirs.push(dir);
  return dir;
}

function makeGeneratedScenario(domain: string, title: string): GeneratedScenarioData {
  const ref = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
  return withSelectionTasks(
    {
      incidentId: 'INC-UNIFIED-01',
      environment: 'Enterprise Production Network',
      severity: 'Medium',
      title,
      domain,
      briefing: ref.briefing,
      objective: ref.objective,
      evidence: ref.evidence,
      hints: ref.hints,
      expectedAnswer: ref.expectedAnswer,
      evaluationCriteria: ref.evaluationCriteria,
      rubric: ref.rubric,
      explanation: ref.explanation,
      tokensUsed: 320,
    },
    'Easy'
  );
}

describe('Unified Dynamic Challenge Mode Generation Flow (Steps 1–5 & Strict Invariants)', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it('automatically launches unseen validated scenario first (0 Gemini calls), then generates via Gemini once seen, avoiding repeats', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: true,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaGuestDaily: 10,
      rateLimitGenPerMin: 50,
    });
    const store = new LocalAtomicStore(config);

    const avoidTitleSnapshots: string[][] = [];
    const mockGenerate = vi.fn(async (params: { domain?: string; avoidTitles: string[] }) => {
      avoidTitleSnapshots.push([...params.avoidTitles]);
      return makeGeneratedScenario(
        params.domain ?? 'Firewall and ACL Security',
        'Fresh Gemini Firewall NAT Shadow Investigation'
      );
    });
    const fakeGemini: GeminiGateway = {
      generateScenario: mockGenerate,
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok) => ({ uid: tok, email: `${tok}@example.test`, name: tok, emailVerified: true }),
        store
      ),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Step 1 & 2: Request Easy + "Firewall and ACL Security" -> unseen validated pool match launches immediately!
    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-1')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });

    expect(first.status).toBe(200);
    expect(first.body.difficulty).toBe('Easy');
    expect(first.body.domain).toBe('Firewall and ACL Security');
    expect(first.body.servedFromValidatedPool).toBe(true);
    expect(first.body.servedFromFallbackPool).toBe(false);
    expect(mockGenerate).not.toHaveBeenCalled();

    // Step 3: Next request for the SAME topic & difficulty has no unseen pool scenarios left -> generates fresh via Gemini!
    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-1')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });

    expect(second.status).toBe(200);
    expect(second.body.difficulty).toBe('Easy');
    expect(second.body.domain).toBe('Firewall and ACL Security');
    expect(second.body.title).toBe('Fresh Gemini Firewall NAT Shadow Investigation');
    expect(second.body.servedFromValidatedPool).toBe(false);
    expect(second.body.servedFromFallbackPool).toBe(false);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    // Previously encountered scenario title was passed to Gemini to avoid repetition
    expect(avoidTitleSnapshots[0]).toContain(first.body.title);
  });

  it('automatically falls back to a matching validated scenario on live deadline/outage/quality failure without changing difficulty or topic', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: false,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaGuestDaily: 10,
      rateLimitGenPerMin: 50,
    });
    const store = new LocalAtomicStore(config);

    let failureMode: 'deadline' | 'quality_gate' | 'outage' = 'deadline';
    const mockGenerate = vi.fn(async () => {
      if (failureMode === 'deadline') {
        throw new GenerationDeadlineExceededError({
          deadlineMs: 35_000,
          elapsedMs: 35_050,
          stage: 'evidence_generation',
        });
      }
      if (failureMode === 'outage') {
        throw Object.assign(new Error('503 UNAVAILABLE upstream overloaded'), { status: 503 });
      }
      throw new ScenarioQualityGateError(
        [
          {
            id: 'q-topo-1',
            severity: 'critical',
            criterion: 'operational_realism',
            targetSection: 'topology',
            description: 'Contradictory topology',
            suggestedFix: 'Align subnet topology with evidence artifacts.',
            source: 'deterministic',
          },
        ],
        'Scenario failed quality gate after correction pass.'
      );
    });

    const { app } = await createApp({
      config,
      store,
      gemini: {
        generateScenario: mockGenerate,
          askTutorStream: vi.fn(),
      },
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok) => ({ uid: tok, email: `${tok}@example.test`, name: tok, emailVerified: true }),
        store
      ),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Seed a second distinct validated Easy "Firewall and ACL Security" scenario so two separate unseen fallback recoveries can be tested
    await store.saveValidatedPoolScenario(
      buildPoolScenarioFromGenerated(
        'Easy',
        withSelectionTasks(
          {
            incidentId: 'INC-FW-EGRESS-202',
            environment: 'Corporate Edge Firewall',
            severity: 'Medium',
            title: 'Stateless Outbound DNS Any-Port Rule Permitting UDP Data Exfiltration Tunnel',
            domain: 'Firewall and ACL Security',
            briefing:
              'Workstation 10.25.8.40 sent 45 MB of high-entropy TXT queries directly to external IP 198.51.100.99 over UDP/53 bypassing internal DNS resolvers 10.10.53.10.',
            objective:
              'Determine which firewall egress ACL rule allowed direct internet UDP/53 bypassing internal DNS resolvers and specify the restrictive egress ACL fix.',
            evidence: [
              {
                id: 'ev-1',
                label: 'Edge Firewall Outbound ACL',
                category: 'Firewall Policy',
                formatHint: 'firewall',
                content:
                  '10 permit udp 10.10.53.0/24 any eq 53\n20 permit udp 10.25.0.0/16 any eq 53\n30 deny udp any any eq 53 log',
              },
              {
                id: 'ev-2',
                label: 'Firewall Session Accounting Log',
                category: 'Syslog',
                formatHint: 'syslog',
                content:
                  '2026-10-04T12:10:01Z fw-edge-02 PERMIT rule=20 proto=UDP src=10.25.8.40:54112 dst=198.51.100.99:53 bytes=47185920',
              },
            ],
            hints: [
              'Inspect rule 20 in the outbound ACL.',
              'User workstations in 10.25.0.0/16 can query any external UDP/53 server directly.',
              'Restrict rule 20 so 10.25.0.0/16 can query only internal resolvers 10.10.53.0/24 on UDP/TCP 53.',
            ],
            expectedAnswer:
              'Rule 20 permits user subnet 10.25.0.0/16 to reach any external IP on UDP/53, shadowing rule 30 and allowing direct DNS tunneling to 198.51.100.99. Change rule 20 destination to internal DNS resolvers 10.10.53.0/24 only.',
            evaluationCriteria: [
              'Identifies rule 20 permitting 10.25.0.0/16 to any UDP/53 destination.',
              'Recommends scoping workstation DNS destination to internal resolvers 10.10.53.0/24.',
            ],
            rubric: [
              {
                category: 'Root Cause',
                weight: 50,
                criteria: 'Identifies permissive outbound UDP/53 rule 20.',
                evidenceRefs: ['ev-1', 'ev-2'],
              },
              {
                category: 'Remediation',
                weight: 50,
                criteria: 'Restricts workstation DNS egress to internal resolvers 10.10.53.0/24.',
                evidenceRefs: ['ev-1'],
              },
            ],
            explanation: 'Workstations must only query internal DNS resolvers; direct external UDP/53 enables DNS tunneling.',
            rootCause: 'Permissive outbound ACL rule 20 allowed user VLAN 10.25.0.0/16 direct UDP/53 to any internet host.',
            remediationSteps: ['Replace rule 20 destination "any" with internal DNS subnet 10.10.53.0/24.'],
            tokensUsed: 0,
          },
          'Easy'
        ),
        'seed'
      )
    );

    // Step 4 (Deadline Exceeded on live generation): live Gemini times out -> backend automatically serves 1st UNSEEN validated fallback matching EXACT topic & difficulty
    failureMode = 'deadline';
    const fallbackOnDeadline = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-2')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });

    expect(fallbackOnDeadline.status).toBe(200);
    expect(fallbackOnDeadline.body.servedFromFallbackPool).toBe(true);
    expect(fallbackOnDeadline.body.difficulty).toBe('Easy');
    expect(fallbackOnDeadline.body.domain).toBe('Firewall and ACL Security');
    expect(mockGenerate).toHaveBeenCalledTimes(1);

    // Step 4 (Quality Gate Rejected): unvalidated Gemini output is NEVER served -> falls back to 2nd UNSEEN matching validated scenario
    failureMode = 'quality_gate';
    const fallbackOnQualityFail = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-2')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });

    expect(fallbackOnQualityFail.status).toBe(200);
    expect(fallbackOnQualityFail.body.servedFromFallbackPool).toBe(true);
    expect(fallbackOnQualityFail.body.difficulty).toBe('Easy');
    expect(fallbackOnQualityFail.body.domain).toBe('Firewall and ACL Security');
    expect(fallbackOnQualityFail.body.title).not.toBe(fallbackOnDeadline.body.title);
    expect(mockGenerate).toHaveBeenCalledTimes(2);

    // Once all unseen validated scenarios in this topic + difficulty have been encountered, never re-serve an old challenge when Gemini is unavailable
    failureMode = 'outage';
    const exhaustedRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-2')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });
    expect(exhaustedRes.status).toBeGreaterThanOrEqual(502);
    expect(exhaustedRes.body.error).toBe(
      'No new challenges are currently available for this selection. Please try again later or choose another topic.'
    );
  });

  it('NEVER silently changes selected topic or difficulty when live generation fails and no matching validated fallback exists, refunds quota, and returns clear retryable error', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: true,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaGuestDaily: 3,
      rateLimitGenPerMin: 50,
    });
    const store = new LocalAtomicStore(config);
    // Simulate a pool that has Easy scenarios for OTHER domains and Hard scenarios for VLAN,
    // but zero scenarios for the exact (Easy, VLAN and VRF Segmentation) pair.
    vi.spyOn(store, 'getValidatedPoolScenarios').mockResolvedValue(
      SEED_FALLBACK_POOL_SCENARIOS.filter(
        (s) => !(s.difficulty === 'Easy' && s.domain === 'VLAN and VRF Segmentation')
      )
    );

    const mockGenerate = vi.fn(async () => {
      throw Object.assign(new Error('503 UNAVAILABLE upstream overloaded'), { status: 503 });
    });

    const { app } = await createApp({
      config,
      store,
      gemini: {
        generateScenario: mockGenerate,
          askTutorStream: vi.fn(),
      },
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok) => ({ uid: tok, email: `${tok}@example.test`, name: tok, emailVerified: true }),
        store
      ),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Request a specific topic whose exact (Easy, VLAN and VRF Segmentation) bucket was cleared above
    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unified-user-3')
      .send({
        difficulty: 'Easy',
        domain: 'VLAN and VRF Segmentation',
        preferValidatedPool: true,
      });

    // Step 5: Must NOT silently serve an Easy scenario from another topic or a Hard VLAN scenario!
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.body.error).toBeTruthy();
    expect(res.body.retryable).toBe(true);
    expect(res.body.fallbackAvailable).toBe(false);
    expect(mockGenerate).toHaveBeenCalledTimes(1);

    // Quota must be refunded when no suitable challenge could be served
    const ent = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer unified-user-3');
    expect(ent.status).toBe(200);
    expect(ent.body.dailyUsed).toBe(0);
  });

  it('never includes Training Academy challenges in the Dynamic Mode validated fallback pool', () => {
    const academyChallenges = getAllAcademyChallenges();
    expect(academyChallenges.length).toBe(100);
    const academyTitles = new Set(academyChallenges.map((c) => c.title.trim().toLowerCase()));
    const academyIds = new Set(academyChallenges.map((c) => c.challengeId.trim().toLowerCase()));

    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBe(92);
    for (const poolItem of SEED_FALLBACK_POOL_SCENARIOS) {
      expect(academyTitles.has(poolItem.title.trim().toLowerCase())).toBe(false);
      expect(academyIds.has(poolItem.id.trim().toLowerCase())).toBe(false);
    }
  });

  it('serves Easy "Kubernetes and Container Network Security" cleanly without 503 or ERROR logs when Free Tier daily Gemini quota is exhausted', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-free-tier-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      validatedPoolInstantServe: true,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaGuestDaily: 10,
      rateLimitGenPerMin: 50,
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const errorSpy = vi.spyOn(logger, 'error');
    const warnSpy = vi.spyOn(logger, 'warn');

    const sdkModelsAttempted: string[] = [];
    const gateway = createGeminiGateway(
      config,
      logger,
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        sdkModelsAttempted.push(params.model);
        const quotaPayload = {
          error: {
            code: 429,
            message:
              'You exceeded your current quota, please check your plan and billing details.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaMetric:
                      'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                    quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                    quotaDimensions: { location: 'global', model: params.model },
                    quotaValue: '500',
                  },
                ],
              },
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '21369s',
              },
            ],
          },
        };
        throw Object.assign(new Error(JSON.stringify(quotaPayload)), { status: 429 });
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok: string) => ({
          uid: tok,
          email: `${tok}@example.com`,
          name: null,
          emailVerified: true,
        }),
        store
      ),
      logger,
      enableFrontendMiddleware: false,
    });

    // 1st click on Generate New Challenge (actor 1): unseen Easy Kubernetes scenario launches immediately with 0 Gemini calls
    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer k8s_actor_1')
      .send({
        difficulty: 'Easy',
        domain: 'Kubernetes and Container Network Security',
        preferValidatedPool: true,
      });

    expect(first.status).toBe(200);
    expect(first.body.difficulty).toBe('Easy');
    expect(first.body.domain).toBe('Kubernetes and Container Network Security');
    expect(first.body.servedFromValidatedPool).toBe(true);
    expect(sdkModelsAttempted).toHaveLength(0);
    expect(errorSpy).not.toHaveBeenCalled();

    // Live generation attempt for a fresh user (actor 2) whose Easy Kubernetes scenario is still UNSEEN:
    // hits Free Tier daily quota and automatically recovers via the UNSEEN validated Easy Kubernetes fallback
    // with WARN telemetry and ZERO ERROR logs or 503s.
    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer k8s_actor_2')
      .send({
        difficulty: 'Easy',
        domain: 'Kubernetes and Container Network Security',
        preferValidatedPool: false,
      });

    expect(second.status).toBe(200);
    expect(second.body.difficulty).toBe('Easy');
    expect(second.body.domain).toBe('Kubernetes and Container Network Security');
    expect(second.body.servedFromFallbackPool).toBe(true);
    expect(sdkModelsAttempted).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'gemini_generate_degraded',
      expect.objectContaining({
        difficulty: 'Easy',
        requestedDomain: 'Kubernetes and Container Network Security',
        category: 'provider_daily_quota',
        fallbackRecoveryAvailable: true,
      })
    );

    // Repeat request by actor 1 (who has ALREADY encountered the only Easy Kubernetes pool scenario):
    // must NEVER return the old scenario — returns 503 with exact message and refunds quota.
    const repeatForActor1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer k8s_actor_1')
      .send({
        difficulty: 'Easy',
        domain: 'Kubernetes and Container Network Security',
        preferValidatedPool: true,
      });
    expect(repeatForActor1.status).toBe(503);
    expect(repeatForActor1.body.error).toBe(
      'No new challenges are currently available for this selection. Please try again later or choose another topic.'
    );
  });
});

