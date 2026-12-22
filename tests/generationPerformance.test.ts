import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import {
  buildPoolScenarioFromGenerated,
  normalizeScenarioKey,
  poolScenarioToGeneratedData,
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
  summarizePoolByDifficultyAndDomain,
  ValidatedPoolManager,
} from '../server/fallbackPool';
import {
  createGeminiGateway,
  CUSTOMER_DEADLINE_EXCEEDED_MESSAGE,
  CUSTOMER_DEADLINE_WITH_POOL_MESSAGE,
  GenerationDeadlineExceededError,
  type GeminiGateway,
  type GeneratedScenarioData,
  type GenerationProgressEvent,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';
import {
  buildTargetedCorrectionSchema,
  classifyCorrectionImpact,
  isCorrectionStagnated,
  runDeterministicQualityChecks,
  TARGETED_CORRECTION_RESPONSE_SCHEMA,
  type QualityIssue,
} from '../server/scenarioPipeline';
import { DETERMINISTIC_REFERENCE_SCENARIOS } from '../server/scenarioQuality';

const perfTokenVerifier = async (token: string) => {
  if (token === 'perf-valid-token') {
    return {
      uid: 'perf-user-1',
      email: 'perf@example.com',
      emailVerified: true,
      name: 'Perf Operator',
    };
  }
  throw new Error('Unauthorized');
};
import { resolveCanonicalDynamicDomain } from '../shared/dynamicDomains';
import { LocalAtomicStore } from '../server/store';
import { withRawSelectionTasks } from './helpers/dynamicSelectionFixture';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-perf-'));
  tempDirs.push(dir);
  return dir;
}

function makeSampleGeneratedScenario(overrides: Partial<GeneratedScenarioData> = {}): GeneratedScenarioData {
  const base = poolScenarioToGeneratedData(SEED_FALLBACK_POOL_SCENARIOS[0]);
  return {
    ...base,
    title: 'Freshly Validated BGP Route Leak Investigation',
    domain: 'BGP and Routing Security',
    tokensUsed: 4200,
    ...overrides,
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Generation Performance Optimization & Quality Safeguards', () => {
  it('defaults review model to gemini-3.5-flash-lite and auto-replenishment to disabled', () => {
    const config = loadServerConfig({
      geminiApiKey: 'test-key',
      nodeEnv: 'test',
    });
    expect(config.geminiModelReview).toBe('gemini-3.5-flash-lite');
    expect(config.geminiFallbackModelsReview).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ]);
    expect(config.generationDeadlineMs).toBe(65_000);
    expect(config.poolAutoReplenishEnabled).toBe(false);
    expect(config.validatedPoolInstantServe).toBe(true);
  });

  it('classifies correction impact strictly so solvability/evidence edits always require full Blind Solve', () => {
    const evidenceIssue: QualityIssue = {
      id: 'iss-1',
      source: 'technical_review',
      severity: 'major',
      criterion: 'evidence_consistency',
      targetSection: 'evidence',
      evidenceId: 'ev-2',
      description: 'IP mismatch in ev-2',
      suggestedFix: 'Fix IP in ev-2',
    };
    const evidenceImpact = classifyCorrectionImpact([evidenceIssue], {
      evidencePatches: [{ id: 'ev-2', content: '2026-12-10T01:00:00Z host line1\nline2\nline3\nline4' }],
      tokensUsed: 500,
    });
    expect(evidenceImpact.requiresFullBlindSolve).toBe(true);
    expect(evidenceImpact.affectedEvidenceIds).toContain('ev-2');

    const rubricIssue: QualityIssue = {
      id: 'iss-2',
      source: 'technical_review',
      severity: 'major',
      criterion: 'answer_correctness',
      targetSection: 'rubric',
      description: 'Rubric weights do not sum to 100',
      suggestedFix: 'Adjust rubric weights',
    };
    const rubricImpact = classifyCorrectionImpact([rubricIssue], {
      rubric: [
        { category: 'Root cause', weight: 50, criteria: 'Identify cause', evidenceRefs: ['ev-1'] },
        { category: 'Remediation', weight: 50, criteria: 'Fix issue', evidenceRefs: ['ev-2'] },
      ],
      tokensUsed: 400,
    });
    expect(rubricImpact.requiresFullBlindSolve).toBe(true);

    const hintOnlyIssue: QualityIssue = {
      id: 'iss-3',
      source: 'technical_review',
      severity: 'major',
      criterion: 'difficulty_alignment',
      targetSection: 'hints',
      description: 'Hint 2 phrasing is slightly unclear',
      suggestedFix: 'Clarify hint 2',
    };
    const hintOnlyImpact = classifyCorrectionImpact([hintOnlyIssue], {
      hints: ['Hint 1', 'Clearer hint 2', 'Hint 3'],
      tokensUsed: 200,
    });
    expect(hintOnlyImpact.requiresFullBlindSolve).toBe(false);
  });

  it('detects non-improving correction loops early via isCorrectionStagnated', () => {
    const prev: QualityIssue[] = [
      {
        id: 'iss-p1',
        source: 'technical_review',
        severity: 'critical',
        criterion: 'challenge_solvability',
        targetSection: 'evidence',
        description: 'Missing routing table entry',
        suggestedFix: 'Add route',
      },
    ];
    const same: QualityIssue[] = [
      {
        id: 'iss-s1',
        source: 'technical_review',
        severity: 'critical',
        criterion: 'challenge_solvability',
        targetSection: 'evidence',
        description: 'Missing routing table entry',
        suggestedFix: 'Add route',
      },
    ];
    const worse: QualityIssue[] = [
      ...same,
      {
        id: 'iss-w2',
        source: 'technical_review',
        severity: 'major',
        criterion: 'evidence_consistency',
        targetSection: 'evidence',
        description: 'New contradiction introduced',
        suggestedFix: 'Fix contradiction',
      },
    ];
    const improved: QualityIssue[] = [
      {
        id: 'iss-i1',
        source: 'technical_review',
        severity: 'major',
        criterion: 'difficulty_alignment',
        targetSection: 'hints',
        description: 'Minor hint tweak',
        suggestedFix: 'Adjust hint',
      },
    ];

    expect(isCorrectionStagnated(prev, same)).toBe(true);
    expect(isCorrectionStagnated(prev, worse)).toBe(true);
    expect(isCorrectionStagnated(prev, improved)).toBe(false);
    expect(isCorrectionStagnated([], prev)).toBe(false);
  });

  it('aggregates median/p95 latency, tokens, API calls, and pool hits in MetricsRegistry', () => {
    const metrics = new MetricsRegistry();
    metrics.recordGenerationProfile({
      difficulty: 'Easy',
      totalDurationMs: 10_000,
      apiCalls: 4,
      totalTokens: 8_000,
      correctionRoundsUsed: 0,
      redesignAttempts: 0,
      qualityGateRejected: false,
      deadlineExceeded: false,
      servedFromPool: false,
      passed: true,
      stageDurationsMs: { incident_architecture: 3000, evidence_generation: 4000 },
    });
    metrics.recordGenerationProfile({
      difficulty: 'Medium',
      totalDurationMs: 16_000,
      apiCalls: 4,
      totalTokens: 10_000,
      correctionRoundsUsed: 0,
      redesignAttempts: 0,
      qualityGateRejected: false,
      deadlineExceeded: false,
      servedFromPool: false,
      passed: true,
      stageDurationsMs: { incident_architecture: 4000, evidence_generation: 6000 },
    });
    metrics.recordGenerationProfile({
      difficulty: 'Hard',
      totalDurationMs: 22_000,
      apiCalls: 7,
      totalTokens: 12_000,
      correctionRoundsUsed: 1,
      redesignAttempts: 0,
      qualityGateRejected: false,
      deadlineExceeded: false,
      servedFromPool: false,
      passed: true,
      stageDurationsMs: { incident_architecture: 5000, evidence_generation: 9000 },
    });
    metrics.recordGenerationProfile({
      difficulty: 'Easy',
      totalDurationMs: 12,
      apiCalls: 0,
      totalTokens: 0,
      correctionRoundsUsed: 0,
      redesignAttempts: 0,
      qualityGateRejected: false,
      deadlineExceeded: false,
      servedFromPool: true,
      passed: true,
      stageDurationsMs: {},
    });

    const summary = metrics.snapshot().generationPerformance;
    expect(summary.sampleCount).toBe(3);
    expect(summary.validatedPoolInstantHits).toBe(1);
    expect(summary.medianLatencyMs).toBe(16_000);
    expect(summary.p95LatencyMs).toBe(22_000);
    expect(summary.avgApiCalls).toBe(5);
    expect(summary.avgTokens).toBe(10_000);
    expect(summary.correctionFrequency).toBeCloseTo(0.333, 2);
    expect(summary.qualityGateRejectionRate).toBe(0);
    expect(summary.byDifficulty.Easy?.count).toBe(1);
    expect(summary.byDifficulty.Hard?.correctionRate).toBe(1);
  });

  it('enforces generationDeadlineMs inside createGeminiGateway and never releases unvalidated scenarios', async () => {
    const config = loadServerConfig({
      geminiApiKey: 'test-key',
      nodeEnv: 'test',
      generationDeadlineMs: 600,
      geminiTimeoutMs: 5000,
      geminiFallbackModels: [],
      geminiFallbackModelsGenerate: [],
      geminiFallbackModelsReview: [],
    });
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const slowGenerateContent = vi.fn(
      async ({ config: callCfg }: { config?: { abortSignal?: AbortSignal } }) =>
        new Promise<never>((_resolve, reject) => {
          const timer = setTimeout(() => {
            reject(new Error('should have aborted before timeout'));
          }, 3000);
          callCfg?.abortSignal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('Aborted'));
            },
            { once: true }
          );
        })
    );

    const gateway = createGeminiGateway(config, logger, metrics, slowGenerateContent as never);
    const events: GenerationProgressEvent[] = [];

    await expect(
      gateway.generateScenario({
        difficulty: 'Easy',
        avoidTitles: [],
        deadlineMs: 550,
        onProgress: (ev) => events.push(ev),
      })
    ).rejects.toBeInstanceOf(GenerationDeadlineExceededError);

    expect(events.some((e) => e.stage === 'designing_incident')).toBe(true);
    expect(events.some((e) => e.stage === 'saving_challenge')).toBe(false);
    expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(1);
  });

  it('tracks encountered scenarios per user and serves unseen validated pool challenges immediately while supporting forceFresh', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: true,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaGuestDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const mockGenerate = vi.fn(async () => makeSampleGeneratedScenario());
    const fakeGemini: GeminiGateway = {
      generateScenario: mockGenerate,
      askTutorStream: vi.fn(),
    };

    const { app, poolManager } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(perfTokenVerifier, store),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });
    expect(poolManager.getStatus().autoReplenishEnabled).toBe(false);
    expect(poolManager.getStatus().running).toBe(false);

    // 1. Check pool availability before playing
    const availBefore = await request(app)
      .get('/api/dynamic-challenges/pool-availability?difficulty=Easy')
      .set('Authorization', 'Bearer perf-valid-token');
    expect(availBefore.status).toBe(200);
    expect(availBefore.body.hasUnseenMatch).toBe(true);
    expect(availBefore.body.unseenCount).toBeGreaterThanOrEqual(2);

    // 2. Request with preferValidatedPool: true -> instant serve with 0 Gemini calls!
    const res1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer perf-valid-token')
      .send({ difficulty: 'Easy', preferValidatedPool: true });
    expect(res1.status).toBe(200);
    expect(res1.body.servedFromValidatedPool).toBe(true);
    expect(res1.body.servedFromFallbackPool).toBe(false);
    expect(mockGenerate).not.toHaveBeenCalled();

    // 3. Encountered count dropped by 1 for this actor
    const availAfter = await request(app)
      .get('/api/dynamic-challenges/pool-availability?difficulty=Easy')
      .set('Authorization', 'Bearer perf-valid-token');
    expect(availAfter.status).toBe(200);
    expect(availAfter.body.unseenCount).toBe(availBefore.body.unseenCount - 1);

    // 4. Request with forceFresh: true -> bypasses pool and invokes Gemini directly!
    const resFresh = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer perf-valid-token')
      .send({ difficulty: 'Easy', forceFresh: true, preferValidatedPool: true });
    expect(resFresh.status).toBe(200);
    expect(resFresh.body.servedFromValidatedPool).toBe(false);
    expect(resFresh.body.title).toBe('Freshly Validated BGP Route Leak Investigation');
    expect(mockGenerate).toHaveBeenCalledTimes(1);
  });

  it('handles GenerationDeadlineExceededError by refunding quota and offering matching validated pool challenge', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      quotaGuestDaily: 2,
      fallbackChallengePoolEnabled: true,
      validatedPoolInstantServe: false,
    });
    const store = new LocalAtomicStore(config);
    const fakeGemini: GeminiGateway = {
      generateScenario: vi.fn(async () => {
        throw new GenerationDeadlineExceededError({
          deadlineMs: 35_000,
          elapsedMs: 35_012,
          stage: 'holistic_technical_review',
          performanceProfile: {
            difficulty: 'Easy',
            requestedDomain: null,
            totalDurationMs: 35_012,
            deadlineMs: 35_000,
            deadlineExceeded: true,
            apiCalls: 3,
            totalPromptTokens: 2000,
            totalCandidateTokens: 1500,
            totalTokens: 3500,
            retries: 0,
            modelFallbacks: 0,
            correctionRoundsUsed: 0,
            redesignAttempts: 0,
            blindSolveReusedCount: 0,
            qualityGateRejected: false,
            passed: false,
            stageDurationsMs: {},
            stages: [],
          },
        });
      }),
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(perfTokenVerifier, store),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer perf-valid-token')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(res.status).toBe(504);
    expect(res.body.errorCode).toBe('generation_deadline_exceeded');
    expect(res.body.retryable).toBe(true);
    expect(res.body.fallbackAvailable).toBe(true);
    expect(res.body.error).toBe(CUSTOMER_DEADLINE_WITH_POOL_MESSAGE);
    // Quota must be refunded after deadline exceeded
    const ent = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer perf-valid-token');
    expect(ent.body.dailyUsed).toBe(0);
  });

  it('streams accurate real-time SSE stages and only emits saving_challenge after validation passes', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: true,
      quotaGuestDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const fakeGemini: GeminiGateway = {
      generateScenario: vi.fn(async ({ onProgress }) => {
        onProgress?.({
          stage: 'designing_incident',
          label: 'Designing incident',
          detail: 'Architecting incident',
          elapsedMs: 10,
        });
        onProgress?.({
          stage: 'generating_evidence',
          label: 'Generating evidence',
          detail: 'Building evidence',
          elapsedMs: 25,
        });
        onProgress?.({
          stage: 'solving_independently',
          label: 'Independently solving challenge',
          detail: 'Blind solving',
          elapsedMs: 45,
        });
        onProgress?.({
          stage: 'reviewing_accuracy',
          label: 'Reviewing technical accuracy',
          detail: 'Auditing consistency',
          elapsedMs: 60,
        });
        return makeSampleGeneratedScenario();
      }),
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(perfTokenVerifier, store),
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
      .set('Authorization', 'Bearer perf-valid-token')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');

    const frames = res.text
      .split('\n\n')
      .map((f) => f.trim())
      .filter(Boolean);
    const progressStages: string[] = [];
    let completePayload: Record<string, unknown> | null = null;
    for (const frame of frames) {
      const eventLine = frame.split('\n').find((l) => l.startsWith('event:'));
      const dataLine = frame.split('\n').find((l) => l.startsWith('data:'));
      const evName = eventLine?.slice(6).trim();
      const parsed = dataLine ? JSON.parse(dataLine.slice(5).trim()) : null;
      if (evName === 'progress' && parsed?.stage) {
        progressStages.push(parsed.stage);
      } else if (evName === 'complete') {
        completePayload = parsed;
      }
    }

    expect(progressStages).toEqual([
      'designing_incident',
      'generating_evidence',
      'solving_independently',
      'reviewing_accuracy',
      'saving_challenge',
    ]);
    expect(completePayload).not.toBeNull();
    expect(completePayload?.title).toBe('Freshly Validated BGP Route Leak Investigation');
    // Private rubric/answer must never leak over SSE
    expect(completePayload?.expectedAnswer).toBeUndefined();
    expect(completePayload?.rubric).toBeUndefined();
  });

  it('protects /api/admin/pool/replenish with operator auth and prevents duplicate replenishment', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      metricsToken: 'secret-ops-token',
      poolAutoReplenishEnabled: false,
      poolTargetPerBucket: 1,
      poolReplenishMaxPerRun: 1,
    });
    const store = new LocalAtomicStore(config);
    const mockGenerate = vi.fn(async () =>
      makeSampleGeneratedScenario({
        title: `Pregenerated Pool Scenario ${Math.random().toString(36).slice(2, 6)}`,
        domain: 'Routing Security and BGP',
        briefing:
          'At 2026-09-12T04:15:00Z, eBGP session 198.51.100.2 on border-rtr-04 dropped with %BGP-3-NOTIFICATION hold timer expired after BFD echo packets were dropped by a newly applied control-plane policing (CoPP) ACL.',
        objective:
          'Identify why BFD multihop/echo failure tore down the eBGP peering on border-rtr-04 and specify the exact CoPP class-map and ACL remediation.',
        evidence: [
          {
            id: 'ev-1',
            label: 'Border Router CoPP Policy and Drops',
            category: 'Configuration',
            formatHint: 'config',
            content:
              'ip access-list extended ACL-COPP-CRITICAL\n permit tcp any any eq bgp\nclass-map match-all CM-COPP-DEFAULT\n policy-map PM-COPP -> class-default police 8000 conform transmit exceed drop (UDP 3784/3785 drops: 48210)',
          },
          {
            id: 'ev-2',
            label: 'BGP and BFD Neighbor Syslog',
            category: 'Syslog',
            formatHint: 'syslog',
            content:
              '2026-09-12T04:14:58Z border-rtr-04 %BFD-6-BFD_SESS_DESTROYED: Neigh 198.51.100.2 proc:BGP, diag:Control Detection Time Expired\n2026-09-12T04:14:58Z border-rtr-04 %BGP-5-ADJCHANGE: neighbor 198.51.100.2 Down BFD adjacency down',
          },
        ],
        rootCause:
          'CoPP critical routing ACL permitted TCP/179 BGP but omitted UDP 3784/3785 BFD control/echo packets, causing BFD timeouts under class-default rate-limiting.',
        expectedAnswer:
          'Permit UDP ports 3784 and 3785 from authorized BGP peers in ACL-COPP-CRITICAL under the high-priority CoPP routing class so BFD keepalives are not policed by class-default.',
      })
    );
    const fakeGemini: GeminiGateway = {
      generateScenario: mockGenerate,
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Unauthenticated request must be rejected with 401
    const unauth = await request(app)
      .post('/api/admin/pool/replenish')
      .send({ difficulty: 'Easy' });
    expect(unauth.status).toBe(401);

    // Operator token authorized
    const authed = await request(app)
      .post('/api/admin/pool/replenish')
      .set('x-metrics-token', 'secret-ops-token')
      .send({ difficulty: 'Easy', maxToGenerate: 1 });
    expect(authed.status).toBe(200);
    expect(authed.body.ok).toBe(true);
    expect(authed.body.result.generated).toBe(1);
    expect(mockGenerate).toHaveBeenCalledTimes(1);

    // Verify it is stored as pregenerated and served immediately
    const pool = await store.getValidatedPoolScenarios('Easy');
    expect(pool.some((p) => p.source === 'pregenerated')).toBe(true);
  });

  it('selectBestFallbackScenario enforces requireExactDomain, requireUnseen, and encountered prioritization', () => {
    const seedEasy = SEED_FALLBACK_POOL_SCENARIOS.filter((s) => s.difficulty === 'Easy');
    const pregen = buildPoolScenarioFromGenerated(
      'Easy',
      makeSampleGeneratedScenario({
        title: 'Pregen DNS Exfil',
        domain: 'DNS and Resolver Security',
      }),
      'pregenerated'
    );
    const pool = [...seedEasy, pregen];

    // Exact domain match finds pregenerated entry
    const match = selectBestFallbackScenario({
      pool,
      difficulty: 'Easy',
      domain: 'DNS and Resolver Security',
      completedKeys: [],
      encounteredKeys: [],
      requireExactDomain: true,
      requireUnseen: true,
    });
    expect(match?.title).toBe('Pregen DNS Exfil');

    // Marking it encountered causes requireUnseen + requireExactDomain to return null
    const encounteredKey = normalizeScenarioKey('Easy', 'Pregen DNS Exfil');
    const afterEncounter = selectBestFallbackScenario({
      pool,
      difficulty: 'Easy',
      domain: 'DNS and Resolver Security',
      completedKeys: [],
      encounteredKeys: [encounteredKey],
      requireExactDomain: true,
      requireUnseen: true,
    });
    expect(afterEncounter).toBeNull();

    // Summary accurately reflects 0 unseen for that domain
    const summary = summarizePoolByDifficultyAndDomain({
      pool,
      difficulty: 'Easy',
      domain: 'DNS and Resolver Security',
      encounteredKeys: [encounteredKey],
    });
    expect(summary.hasUnseenMatch).toBe(false);
    expect(summary.unseenCount).toBe(0);
    expect(summary.totalMatchingCount).toBe(1);

    expect(CUSTOMER_DEADLINE_EXCEEDED_MESSAGE).toContain('try again');
  });

  it('ValidatedPoolManager skips replenishment when global budget headroom is low', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      globalGeminiDailyRequests: 10,
      poolAutoReplenishEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    for (let i = 0; i < 8; i++) {
      await store.reserveGlobalGeminiAttemptBudget(
        {
          dailyRequestLimit: 10,
          monthlyRequestLimit: 100,
          dailyTokenLimit: 1_000_000,
          monthlyTokenLimit: 10_000_000,
        },
        100
      );
    }
    const mockGenerate = vi.fn();
    const manager = new ValidatedPoolManager({
      config,
      store,
      gemini: {
        generateScenario: mockGenerate,
          askTutorStream: vi.fn(),
      },
      logger: new StructuredLogger(true),
    });
    const result = await manager.replenishOnce({ difficulty: 'Easy' });
    expect(result.generated).toBe(0);
    expect(result.skippedReason).toBe('budget_headroom_low');
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  it('fails over from a stalled primary model during incident_architecture before exhausting the 40s generation deadline', async () => {
    vi.useFakeTimers();
    try {
      const config = loadServerConfig({
        geminiApiKey: 'test-key',
        nodeEnv: 'test',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 25_000,
        generationDeadlineMs: 40_000,
        generationPipelineMode: 'multi_stage',
        aiReviewMode: 'complex',
      });
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();

      const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
      const canonicalPayload = {
        incidentId: 'INC-FAST-01',
        domain: easyRef.domain,
        difficulty: 'Easy',
        severity: 'Medium',
        title: easyRef.title,
        technicalEnvironment: {
          organizationType: 'Multi-site Financial Enterprise',
          vendorPlatforms: ['Cisco IOS-XE 17.9', 'Cisco ISE 3.2'],
          architectureSummary:
            'Branch router BR-RTR-01 authenticates VTY management logins via TACACS+ server CORP-ISE-01 (10.10.50.10).',
          networkSegments: [
            { name: 'Branch Mgmt', cidr: '10.10.50.0/24', zone: 'corp-mgmt', purpose: 'AAA' },
            { name: 'DMZ', cidr: '198.51.100.0/24', zone: 'external', purpose: 'Peer' },
          ],
        },
        networkTopology: {
          summary: 'BR-RTR-01 connected to CORP-ISE-01',
          nodes: [
            { id: 'n1', label: 'BR-RTR-01', type: 'router', zone: 'corp-mgmt', ipOrCidr: '10.10.50.1' },
            { id: 'n2', label: 'CORP-ISE-01', type: 'server', zone: 'corp-mgmt', ipOrCidr: '10.10.50.10' },
          ],
          links: [{ from: 'n1', to: 'n2', label: 'TACACS+ TCP/49' }],
        },
        intendedSecurityRequirements: [
          'Enforce centralized TACACS+ authentication on VTY management plane.',
        ],
        actualDeviceState: [
          {
            deviceName: 'BR-RTR-01',
            platform: 'Cisco IOS-XE 17.9',
            role: 'Branch Gateway Router',
            interfacesOrEndpoints: ['GigabitEthernet0/0 (198.51.100.1)'],
            actualConfigurationState: 'aaa authentication login default group tacacs+ none',
            deviationFromPolicy: 'Uses "none" fallback instead of "local".',
          },
        ],
        incidentTimeline: [
          {
            timestamp: '2026-12-10T09:14:02Z',
            actorOrDevice: 'BR-RTR-01',
            event: 'TACACS+ 10.10.50.10 became unreachable',
            evidenceId: 'ev-2',
          },
          {
            timestamp: '2026-12-10T09:14:18Z',
            actorOrDevice: '198.51.100.22',
            event: 'SSH login succeeded with method none for ops_temp',
            evidenceId: 'ev-2',
          },
        ],
        rootCause: {
          summary: 'BR-RTR-01 AAA authentication falls back to "none" during TACACS+ outage.',
          mechanism: 'IOS-XE sequential fallback reaches "none" and permits passwordless access.',
          primaryDeviceOrComponent: 'BR-RTR-01',
          exploitedOrBrokenControl: 'AAA fallback method list',
        },
        evidenceRelationships: [
          {
            evidenceId: 'ev-1',
            artifactType: 'Cisco IOS-XE Config',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Shows group tacacs+ none misconfiguration',
            correlatesWithIds: ['ev-2'],
          },
          {
            evidenceId: 'ev-2',
            artifactType: 'Syslog',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Records unreachable TACACS+ 10.10.50.10 and method none SSH login',
            correlatesWithIds: ['ev-1'],
          },
        ],
        expectedAnswers: {
          primaryAnswer: easyRef.expectedAnswer,
          requiredFindings: ['group tacacs+ none fallback', 'Replace none with local'],
          acceptableAlternativeAnswers: ['Use local-case fallback with secondary TACACS+ peer'],
        },
        remediationSteps: [
          {
            stepOrder: 1,
            targetDeviceOrControl: 'BR-RTR-01',
            action: 'Replace fallback none with local',
            vendorCommandsOrControls: ['aaa authentication login default group tacacs+ local'],
            operationalImpactNote: 'Verify console break-glass first.',
          },
        ],
        expectedPostRemediationBehavior: ['Unauthenticated logins fail if TACACS+ is unreachable.'],
      };

      const calledModels: string[] = [];
      const mockGenerateContent = vi.fn(
        async (params: {
          model: string;
          config?: { abortSignal?: AbortSignal; responseSchema?: { required?: string[] } };
        }) => {
          calledModels.push(params.model);
          if (params.model === 'gemini-4-hydrogen') {
            // Simulate a stalled primary model that would otherwise burn 25s+ and blow the 40s deadline
            return new Promise<never>((_resolve, reject) => {
              params.config?.abortSignal?.addEventListener(
                'abort',
                () => reject(new Error('Aborted')),
                { once: true }
              );
            });
          }
          const req = params.config?.responseSchema?.required ?? [];
          if (req.includes('technicalEnvironment')) {
            return {
              text: JSON.stringify(canonicalPayload),
              usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 300 },
            };
          }
          return {
            text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
            usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 800 },
          };
        }
      );

      const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
      const genPromise = gateway.generateScenario({
        difficulty: 'Easy',
        avoidTitles: [],
      });

      // Advance past Stage 1's 11s cap so stalled gemini-4-hydrogen fails over cleanly to gemini-3.5-flash-lite
      await vi.advanceTimersByTimeAsync(11_500);
      const scenario = await genPromise;

      expect(scenario.title).toBe(easyRef.title);
      expect(calledModels).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
      ]);
      expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('converts truncated brace-containing Stage 1 JSON into retryable GeminiValidationError and provides >=4800 maxOutputTokens on Hard', async () => {
    const config = loadServerConfig({
      geminiApiKey: 'test-key',
      nodeEnv: 'test',
      geminiModelGenerate: 'gemini-4-hydrogen',
      geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      generationDeadlineMs: 15_000,
      generationPipelineMode: 'multi_stage',
      aiReviewMode: 'off',
    });
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const hardRef = DETERMINISTIC_REFERENCE_SCENARIOS.Hard;
    const canonicalPayload = {
      incidentId: 'INC-HARD-JSON',
      domain: hardRef.domain,
      difficulty: 'Hard',
      severity: 'Critical',
      title: hardRef.title,
      technicalEnvironment: {
        organizationType: 'Enterprise Data Center',
        vendorPlatforms: ['Juniper Junos 22.4', 'Linux Ubuntu 24.04'],
        architectureSummary: 'Spine-leaf MPLS/VRF fabric separating VRF-GUEST, VRF-MGMT, and VRF-APP.',
        networkSegments: [
          { name: 'VRF-GUEST', cidr: '10.100.10.0/24', zone: 'guest', purpose: 'Guest tenant' },
          { name: 'VRF-MGMT', cidr: '10.250.99.0/24', zone: 'mgmt', purpose: 'Out-of-band management' },
        ],
      },
      networkTopology: {
        summary: 'PE-LEAF-01 terminates VRF-GUEST and VRF-MGMT alongside mgmt-bastion',
        nodes: [
          { id: 'n1', label: 'PE-LEAF-01', type: 'router', zone: 'core', ipOrCidr: '10.255.0.2' },
          { id: 'n2', label: 'mgmt-bastion', type: 'server', zone: 'mgmt', ipOrCidr: '10.250.99.12' },
        ],
        links: [{ from: 'n1', to: 'n2', label: 'VRF-MGMT' }],
      },
      intendedSecurityRequirements: ['Isolate VRF-GUEST route targets from VRF-MGMT'],
      actualDeviceState: [
        {
          deviceName: 'PE-LEAF-01',
          platform: 'Juniper Junos 22.4',
          role: 'PE Leaf Router',
          interfacesOrEndpoints: ['irb.100 (10.100.10.1)'],
          actualConfigurationState:
            'policy-statement IMP-GUEST { term allow { from community [ RT-GUEST RT-MGMT ]; then accept; } }',
          deviationFromPolicy: 'IMP-GUEST imports RT-MGMT and IMP-MGMT imports RT-GUEST.',
        },
      ],
      incidentTimeline: [
        {
          timestamp: '2026-12-10T14:04:55Z',
          actorOrDevice: 'app-gw-01',
          event: 'Prometheus scrape latency benign check on 10.50.1.20',
          evidenceId: 'ev-4',
        },
        {
          timestamp: '2026-12-10T14:05:12Z',
          actorOrDevice: 'mgmt-bastion',
          event: 'Failed SSH password for admin from 10.100.10.54',
          evidenceId: 'ev-3',
        },
      ],
      rootCause: {
        summary: 'Bidirectional VRF route leaking via IMP-GUEST and IMP-MGMT on PE-LEAF-01.',
        mechanism: 'Cross-imported RT-MGMT and RT-GUEST communities expose 10.250.99.0/24 to 10.100.10.0/24.',
        primaryDeviceOrComponent: 'PE-LEAF-01',
        exploitedOrBrokenControl: 'vrf-import route-target policy',
      },
      evidenceRelationships: hardRef.evidence.map((ev, idx) => ({
        evidenceId: ev.id,
        artifactType: ev.category,
        sourceDevice: ev.id === 'ev-3' ? 'mgmt-bastion' : ev.id === 'ev-4' ? 'app-gw-01' : 'PE-LEAF-01',
        provesWhat: `Supports ${ev.label}`,
        correlatesWithIds: [hardRef.evidence[(idx + 1) % hardRef.evidence.length].id],
        ...(idx === hardRef.evidence.length - 1
          ? {
              isDistractor: true,
              distractorJustification: 'Benign VRF-APP Prometheus scrape latency within SLA.',
            }
          : {}),
      })),
      expectedAnswers: {
        primaryAnswer: hardRef.expectedAnswer,
        requiredFindings: ['IMP-GUEST imports RT-MGMT', 'Remove cross-VRF route-target imports'],
        acceptableAlternativeAnswers: ['Isolate VRF-GUEST and VRF-MGMT route-target import communities'],
      },
      remediationSteps: [
        {
          stepOrder: 1,
          targetDeviceOrControl: 'PE-LEAF-01',
          action: 'Remove RT-MGMT from IMP-GUEST and RT-GUEST from IMP-MGMT',
          vendorCommandsOrControls: ['delete policy-options policy-statement IMP-GUEST term allow from community RT-MGMT'],
          operationalImpactNote: 'Leaves VRF-APP and netops management access intact.',
        },
      ],
      expectedPostRemediationBehavior: ['10.250.99.0/24 no longer appears in VRF-GUEST.inet.0.'],
    };

    let stage1Attempts = 0;
    let observedStage1MaxTokens: number | undefined;
    const mockGenerateContent = vi.fn(
      async (params: {
        model: string;
        config?: { maxOutputTokens?: number; responseSchema?: { required?: string[] } };
      }) => {
        const req = params.config?.responseSchema?.required ?? [];
        if (req.includes('technicalEnvironment')) {
          stage1Attempts += 1;
          observedStage1MaxTokens = params.config?.maxOutputTokens;
          if (stage1Attempts === 1) {
            // Exact V8 failure shape: truncated mid-array after an earlier object '}'
            return {
              text: '{"incidentId":"INC-HARD-JSON","actualDeviceState":[{"deviceName":"CORE-SW-01","actualConfigurationState":"permit"},"truncated',
              candidates: [{ finishReason: 'MAX_TOKENS' }],
              usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 2000 },
            };
          }
          return {
            text: JSON.stringify(canonicalPayload),
            usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 800 },
          };
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(hardRef, 'Hard')),
          usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 900 },
        };
      }
    );

    const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
    const scenario = await gateway.generateScenario({
      difficulty: 'Hard',
      domain: hardRef.domain,
      avoidTitles: [],
    });

    expect(scenario.title).toBe(hardRef.title);
    expect(stage1Attempts).toBe(2);
    expect(observedStage1MaxTokens === undefined || observedStage1MaxTokens >= 4800).toBe(true);
    expect(metrics.geminiMalformedFailures).toBe(1);
  });

  it('aborts Stage 2 streaming repetition loops immediately and succeeds on fast retry', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      geminiApiKey: 'test-key-perf',
      geminiModelGenerate: 'gemini-3.5-flash-lite',
      geminiFallbackModelsGenerate: [],
      geminiTimeoutMs: 10_000,
      generationDeadlineMs: 20_000,
      aiReviewMode: 'off',
    });
    const logger = new StructuredLogger();
    const metrics = new MetricsRegistry();

    const easyRef = { ...DETERMINISTIC_REFERENCE_SCENARIOS.Easy };
    const canonicalPayload = {
      incidentId: 'INC-STREAM-LOOP',
      domain: easyRef.domain,
      difficulty: 'Easy',
      severity: 'Medium',
      title: easyRef.title,
      technicalEnvironment: {
        organizationType: 'Enterprise SaaS',
        vendorPlatforms: ['Cisco IOS-XE 17.9', 'Linux Ubuntu 24.04'],
        architectureSummary: 'Segmented enterprise edge.',
        networkSegments: [{ name: 'Corp', cidr: '10.10.0.0/16', zone: 'Internal', purpose: 'Corporate LAN' }],
      },
      networkTopology: easyRef.topology,
      intendedSecurityRequirements: ['Block unauthorized edge access'],
      actualDeviceState: [
        {
          deviceName: easyRef.evidence[0]?.sourceDevice || 'edge-fw-01',
          platform: 'Cisco IOS-XE 17.9',
          role: 'Perimeter Firewall',
          interfacesOrEndpoints: ['GigabitEthernet0/1'],
          actualConfigurationState: 'Permissive ACL allows inbound admin access.',
          deviationFromPolicy: 'Shadowed deny rule placed below permit.',
        },
      ],
      incidentTimeline: [
        { timestamp: '2026-01-10T10:00:00Z', actorOrDevice: 'edge-fw-01', event: 'Alert fired', evidenceId: 'ev-1' },
        { timestamp: '2026-01-10T10:05:00Z', actorOrDevice: 'edge-fw-01', event: 'Flow logged', evidenceId: 'ev-2' },
        { timestamp: '2026-01-10T10:10:00Z', actorOrDevice: 'edge-fw-01', event: 'Rule verified', evidenceId: 'ev-3' },
      ],
      rootCause: {
        summary: easyRef.expectedAnswer,
        mechanism: 'Misordered ACL entry.',
        primaryDeviceOrComponent: easyRef.evidence[0]?.sourceDevice || 'edge-fw-01',
        exploitedOrBrokenControl: 'Ingress ACL',
      },
      evidenceRelationships: easyRef.evidence.map((ev) => ({
        evidenceId: ev.id,
        artifactType: ev.category,
        sourceDevice: ev.sourceDevice || 'edge-fw-01',
        provesWhat: `Supports ${ev.label}`,
        correlatesWithIds: [],
      })),
      expectedAnswers: {
        primaryAnswer: easyRef.expectedAnswer,
        requiredFindings: ['Identify shadowed deny rule'],
        acceptableAlternativeAnswers: [],
      },
      remediationSteps: [
        {
          stepOrder: 1,
          targetDeviceOrControl: 'edge-fw-01',
          action: 'Reorder ACL entries',
          vendorCommandsOrControls: ['no permit ip any any'],
          operationalImpactNote: 'Safe.',
        },
      ],
      expectedPostRemediationBehavior: ['Inbound admin traffic blocked.'],
    };

    const mockGenerateContent = vi.fn(async () => ({
      text: JSON.stringify(canonicalPayload),
      usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 500 },
    }));

    let streamCalls = 0;
    const mockGenerateContentStream = vi.fn(async (params: { config?: { abortSignal?: AbortSignal } }) => {
      streamCalls += 1;
      const callIdx = streamCalls;
      return (async function* () {
        if (callIdx === 1) {
          yield { text: '{"title":"Partial","briefing":"' + 'x'.repeat(6100) + 'rshtn'.repeat(20) };
          if (params.config?.abortSignal?.aborted) {
            throw new Error('Aborted');
          }
          yield { text: 'rshtn'.repeat(100) };
          return;
        }
        yield {
          text: JSON.stringify({
            ...withRawSelectionTasks(easyRef, 'Easy'),
            rubric: [
              {
                category: 'Root Cause',
                weight: 50,
                criteria: 'Identify the root cause',
                evidenceRefs: [easyRef.evidence[0].label],
              },
              {
                category: 'Remediation',
                weight: 50,
                criteria: 'Provide remediation steps',
                evidenceRefs: [`Evidence (${easyRef.evidence[1].id})`],
              },
            ],
          }),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 900 },
        };
      })();
    });

    const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never, undefined, {
      generateContentStreamOverride: mockGenerateContentStream as never,
    });

    const scenario = await gateway.generateScenario({
      difficulty: 'Easy',
      domain: easyRef.domain,
      avoidTitles: [],
    });

    expect(streamCalls).toBe(2);
    expect(scenario.title).toBe(easyRef.title);
    expect(scenario.rubric?.[0].evidenceRefs).toEqual([easyRef.evidence[0].id]);
    expect(scenario.rubric?.[1].evidenceRefs).toEqual([easyRef.evidence[1].id]);
  });

  it('resolves compound primary devices deterministically and aliases legacy Incident Response and Threat Hunting domain', () => {
    expect(resolveCanonicalDynamicDomain('Incident Response and Threat Hunting')).toBe(
      'Incident Response and Digital Forensics'
    );
    const ref = { ...DETERMINISTIC_REFERENCE_SCENARIOS.Medium };
    const canonical = {
      incidentId: 'INC-COMPOUND',
      domain: ref.domain,
      difficulty: 'Medium' as const,
      severity: 'Medium' as const,
      title: ref.title,
      technicalEnvironment: {
        organizationType: 'Enterprise',
        vendorPlatforms: ['Cisco IOS'],
        architectureSummary: 'Core + edge.',
        networkSegments: [],
      },
      networkTopology: ref.topology ?? null,
      intendedSecurityRequirements: ['Enforce edge policy'],
      actualDeviceState: [],
      incidentTimeline: [],
      rootCause: {
        summary: ref.expectedAnswer,
        mechanism: 'Misconfiguration',
        primaryDeviceOrComponent: `${ref.topology?.nodes?.[0]?.id || ref.evidence[0]?.label} and ${ref.topology?.nodes?.[1]?.id || ref.evidence[1]?.label}`,
        exploitedOrBrokenControl: 'ACL',
      },
      evidenceRelationships: ref.evidence.map((e) => ({
        evidenceId: e.id,
        artifactType: e.category,
        sourceDevice: e.sourceDevice || 'edge-fw-01',
        provesWhat: 'Proof',
        correlatesWithIds: [],
      })),
      expectedAnswers: {
        primaryAnswer: ref.expectedAnswer,
        requiredFindings: ['Find ACL defect'],
        acceptableAlternativeAnswers: [],
      },
      remediationSteps: [],
      expectedPostRemediationBehavior: [],
    };
    const qc = runDeterministicQualityChecks(ref, canonical);
    expect(
      qc.issues.some((i) => i.description.includes('Primary canonical device/component'))
    ).toBe(false);
  });

  it('records evidence_generation trace and apiCalls inside GenerationDeadlineExceededError performanceProfile', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      geminiApiKey: 'test-key-perf',
      geminiModelGenerate: 'gemini-3.5-flash-lite',
      geminiFallbackModelsGenerate: [],
      geminiTimeoutMs: 5_000,
      generationDeadlineMs: 1_200,
      generationPipelineMode: 'multi_stage',
      aiReviewMode: 'off',
    });
    const logger = new StructuredLogger();
    const metrics = new MetricsRegistry();
    const easyRef = { ...DETERMINISTIC_REFERENCE_SCENARIOS.Easy };
    const canonicalPayload = {
      incidentId: 'INC-DL-TRACE',
      domain: easyRef.domain,
      difficulty: 'Easy',
      severity: 'Medium',
      title: easyRef.title,
      technicalEnvironment: {
        organizationType: 'Enterprise SaaS',
        vendorPlatforms: ['Cisco IOS-XE 17.9'],
        architectureSummary: 'Segmented enterprise edge.',
        networkSegments: [{ name: 'Corp', cidr: '10.10.0.0/16', zone: 'Internal', purpose: 'Corp' }],
      },
      networkTopology: easyRef.topology,
      intendedSecurityRequirements: ['Block unauthorized edge access'],
      actualDeviceState: [
        {
          deviceName: 'edge-fw-01',
          platform: 'Cisco IOS-XE 17.9',
          role: 'Firewall',
          interfacesOrEndpoints: ['GigabitEthernet0/1'],
          actualConfigurationState: 'Permissive ACL.',
          deviationFromPolicy: 'Shadowed deny.',
        },
      ],
      incidentTimeline: [
        { timestamp: '2026-01-10T10:00:00Z', actorOrDevice: 'edge-fw-01', event: 'Alert', evidenceId: 'ev-1' },
        { timestamp: '2026-01-10T10:05:00Z', actorOrDevice: 'edge-fw-01', event: 'Log', evidenceId: 'ev-2' },
        { timestamp: '2026-01-10T10:10:00Z', actorOrDevice: 'edge-fw-01', event: 'Verify', evidenceId: 'ev-3' },
      ],
      rootCause: {
        summary: easyRef.expectedAnswer,
        mechanism: 'Misordered ACL.',
        primaryDeviceOrComponent: 'edge-fw-01',
        exploitedOrBrokenControl: 'ACL',
      },
      evidenceRelationships: easyRef.evidence.map((ev) => ({
        evidenceId: ev.id,
        artifactType: ev.category,
        sourceDevice: 'edge-fw-01',
        provesWhat: `Supports ${ev.label}`,
        correlatesWithIds: [],
      })),
      expectedAnswers: {
        primaryAnswer: easyRef.expectedAnswer,
        requiredFindings: ['Identify shadowed deny rule'],
        acceptableAlternativeAnswers: [],
      },
      remediationSteps: [
        {
          stepOrder: 1,
          targetDeviceOrControl: 'edge-fw-01',
          action: 'Reorder ACL',
          vendorCommandsOrControls: ['no permit ip any any'],
          operationalImpactNote: 'Safe.',
        },
      ],
      expectedPostRemediationBehavior: ['Blocked.'],
    };

    const mockGenerateContent = vi.fn(async (params: { config?: { responseSchema?: { required?: string[] }; abortSignal?: AbortSignal } }) => {
      const req = params.config?.responseSchema?.required ?? [];
      if (req.includes('technicalEnvironment')) {
        return {
          text: JSON.stringify(canonicalPayload),
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 300 },
        };
      }
      return await new Promise<never>((_, reject) => {
        params.config?.abortSignal?.addEventListener('abort', () => reject(new Error('Aborted')), {
          once: true,
        });
      });
    });

    const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
    let caught: unknown;
    try {
      await gateway.generateScenario({
        difficulty: 'Easy',
        domain: easyRef.domain,
        avoidTitles: [],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(GenerationDeadlineExceededError);
    const dlErr = caught as GenerationDeadlineExceededError;
    expect(dlErr.lastStage).toBe('evidence_generation');
    expect(dlErr.performanceProfile?.apiCalls).toBe(2);
    expect(dlErr.performanceProfile?.stageDurationsMs.evidence_generation).toBeGreaterThanOrEqual(0);
    expect(dlErr.performanceProfile?.stages.some((s) => s.stage === 'evidence_generation' && !s.ok)).toBe(true);
  });

  it('does not prematurely abort healthy gemini-4-hydrogen Stage 2 streams after 8s and reuses canonical topology + derived summary fields', async () => {
    vi.useFakeTimers();
    try {
      const config = loadServerConfig({
        dataDir: createTempDir(),
        geminiApiKey: 'test-key-perf',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 25_000,
        generationDeadlineMs: 40_000,
        generationPipelineMode: 'multi_stage',
        aiReviewMode: 'off',
      });
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();
      const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

      const canonicalPayload = {
        incidentId: 'INC-G4-TTFT',
        domain: easyRef.domain,
        difficulty: 'Easy',
        severity: 'Medium',
        title: easyRef.title,
        technicalEnvironment: {
          organizationType: 'Multi-site Financial Enterprise',
          vendorPlatforms: ['Cisco IOS-XE 17.9', 'Cisco ISE 3.2'],
          architectureSummary:
            'Branch router BR-RTR-01 authenticates VTY management logins via TACACS+ server CORP-ISE-01 (10.10.50.10).',
          networkSegments: [
            { name: 'Branch Mgmt', cidr: '10.10.50.0/24', zone: 'corp-mgmt', purpose: 'AAA' },
            { name: 'DMZ', cidr: '198.51.100.0/24', zone: 'external', purpose: 'Peer' },
          ],
        },
        networkTopology: {
          summary: 'BR-RTR-01 connected to CORP-ISE-01',
          nodes: [
            { id: 'n1', label: 'BR-RTR-01', type: 'router', zone: 'corp-mgmt', ipOrCidr: '10.10.50.1' },
            { id: 'n2', label: 'CORP-ISE-01', type: 'server', zone: 'corp-mgmt', ipOrCidr: '10.10.50.10' },
          ],
          links: [{ from: 'n1', to: 'n2', label: 'TACACS+ TCP/49' }],
        },
        intendedSecurityRequirements: [
          'Enforce centralized TACACS+ authentication on VTY management plane.',
        ],
        actualDeviceState: [
          {
            deviceName: 'BR-RTR-01',
            platform: 'Cisco IOS-XE 17.9',
            role: 'Branch Gateway Router',
            interfacesOrEndpoints: ['GigabitEthernet0/0 (198.51.100.1)'],
            actualConfigurationState: 'aaa authentication login default group tacacs+ none',
            deviationFromPolicy: 'Uses "none" fallback instead of "local".',
          },
        ],
        incidentTimeline: [
          {
            timestamp: '2026-12-10T09:14:02Z',
            actorOrDevice: 'BR-RTR-01',
            event: 'TACACS+ 10.10.50.10 became unreachable',
            evidenceId: 'ev-2',
          },
          {
            timestamp: '2026-12-10T09:14:18Z',
            actorOrDevice: '198.51.100.22',
            event: 'SSH login succeeded with method none for ops_temp',
            evidenceId: 'ev-2',
          },
        ],
        rootCause: {
          summary: 'BR-RTR-01 AAA authentication falls back to "none" during TACACS+ outage.',
          mechanism: 'IOS-XE sequential fallback reaches "none" and permits passwordless access.',
          primaryDeviceOrComponent: 'BR-RTR-01',
          exploitedOrBrokenControl: 'AAA fallback method list',
        },
        evidenceRelationships: [
          {
            evidenceId: 'ev-1',
            artifactType: 'Cisco IOS-XE Config',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Shows group tacacs+ none misconfiguration',
            correlatesWithIds: ['ev-2'],
          },
          {
            evidenceId: 'ev-2',
            artifactType: 'Syslog',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Records unreachable TACACS+ 10.10.50.10 and method none SSH login',
            correlatesWithIds: ['ev-1'],
          },
        ],
        expectedAnswers: {
          primaryAnswer: easyRef.expectedAnswer,
          requiredFindings: ['group tacacs+ none fallback', 'Replace none with local'],
          acceptableAlternativeAnswers: ['Use local-case fallback with secondary TACACS+ peer'],
        },
        remediationSteps: [
          {
            stepOrder: 1,
            targetDeviceOrControl: 'BR-RTR-01',
            action: 'Replace fallback none with local',
            vendorCommandsOrControls: ['aaa authentication login default group tacacs+ local'],
            operationalImpactNote: 'Verify console break-glass first.',
          },
        ],
        expectedPostRemediationBehavior: ['Unauthenticated logins fail if TACACS+ is unreachable.'],
      };

      const mockGenerateContent = vi.fn(async () => ({
        text: JSON.stringify(canonicalPayload),
        usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 500 },
      }));

      const streamModels: string[] = [];
      let observedStage2SchemaProps: string[] = [];
      const mockGenerateContentStream = vi.fn(
        async (params: {
          model: string;
          config?: {
            abortSignal?: AbortSignal;
            responseSchema?: { properties?: Record<string, unknown> };
          };
        }) => {
          streamModels.push(params.model);
          observedStage2SchemaProps = Object.keys(params.config?.responseSchema?.properties ?? {});
          // Simulate realistic 10.5s time-to-first-token on gemini-4-hydrogen (previously killed at 8s)
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => reject(new Error('Aborted'));
            params.config?.abortSignal?.addEventListener('abort', onAbort, { once: true });
            setTimeout(() => {
              params.config?.abortSignal?.removeEventListener('abort', onAbort);
              resolve();
            }, 10_500);
          });
          // Omit topology, explanation, keyEvidenceSupportingSolution, cybersecurityConcepts, defensiveRecommendations
          const slimStage2Payload = {
            title: easyRef.title,
            domain: easyRef.domain,
            briefing: easyRef.briefing,
            objective: easyRef.objective,
            evidence: easyRef.evidence,
            hints: easyRef.hints,
            expectedAnswer: easyRef.expectedAnswer,
            evaluationCriteria: easyRef.evaluationCriteria,
            rubric: easyRef.rubric,
            selectionTasks: withRawSelectionTasks(easyRef, 'Easy').selectionTasks,
            incidentSummary:
              'Confirmed unauthorized passwordless SSH access occurred on BR-RTR-01 while CORP-ISE-01 (10.10.50.10) was unreachable.',
            rootCause:
              'BR-RTR-01 uses "aaa authentication login default group tacacs+ none", allowing unauthenticated logins whenever TACACS+ fails.',
            supportingEvidence: [
              {
                evidenceId: easyRef.evidence[0].id,
                artifactLabel: easyRef.evidence[0].label,
                finding: 'Configured default login method list ends with "none" fallback.',
                supportsConclusion: 'Explains why logins succeed without credentials during TACACS+ outage.',
              },
              {
                evidenceId: easyRef.evidence[1].id,
                artifactLabel: easyRef.evidence[1].label,
                finding: 'Syslog shows TACACS+ timeout followed by SSH login with method none from 198.51.100.22.',
                supportsConclusion: 'Directly confirms exploitation of the insecure fallback path.',
              },
            ],
            stepByStepExplanation: [
              'Correlated the TACACS+ unreachability alert with subsequent SSH login events in router syslog.',
              'Inspected the running AAA configuration on BR-RTR-01 and identified the trailing "none" fallback method.',
            ],
            containmentSteps: [
              'Terminate active unauthorized VTY sessions from 198.51.100.22 and restrict VTY access with an ingress ACL.',
            ],
            remediationSteps: [
              'Update AAA login authentication to "aaa authentication login default group tacacs+ local" and configure an encrypted break-glass local account.',
            ],
            verificationSteps: [
              'Simulate TACACS+ unavailability and verify passwordless SSH logins are rejected while local break-glass credentials remain enforced.',
            ],
            keyTakeaways: [
              'Never terminate production AAA authentication method lists with "none", as any AAA server outage becomes an authentication bypass.',
            ],
          };
          return (async function* () {
            yield {
              text: JSON.stringify(slimStage2Payload),
              candidates: [{ finishReason: 'STOP' }],
              usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 1200 },
            };
          })();
        }
      );

      const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never, undefined, {
        generateContentStreamOverride: mockGenerateContentStream as never,
      });

      const genPromise = gateway.generateScenario({
        difficulty: 'Easy',
        domain: easyRef.domain,
        avoidTitles: [],
      });

      await vi.advanceTimersByTimeAsync(11_000);
      const scenario = await genPromise;

      expect(streamModels).toEqual(['gemini-4-hydrogen']);
      expect(observedStage2SchemaProps).not.toContain('topology');
      expect(observedStage2SchemaProps).not.toContain('keyEvidenceSupportingSolution');
      expect(observedStage2SchemaProps).not.toContain('explanation');
      expect(scenario.topology?.nodes.length).toBe(2);
      expect(scenario.topology?.nodes[0].evidenceIds).toEqual(expect.arrayContaining(['ev-1', 'ev-2']));
      expect(scenario.explanation.length).toBeGreaterThan(10);
      expect((scenario.keyEvidenceSupportingSolution ?? []).length).toBeGreaterThan(0);
      expect((scenario.defensiveRecommendations ?? []).length).toBeGreaterThan(0);
      expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cools down a stalled primary after Stage 1 timeout and recovers Stage 2 by retrying fallback on transient 503', async () => {
    vi.useFakeTimers();
    try {
      const config = loadServerConfig({
        dataDir: createTempDir(),
        geminiApiKey: 'test-key-expert',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 30_000,
        generationDeadlineMs: 40_000,
        generationPipelineMode: 'multi_stage',
        aiReviewMode: 'off',
      });
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();
      const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

      const canonicalPayload = {
        incidentId: 'INC-EXP-RECOVERY',
        domain: easyRef.domain,
        difficulty: 'Easy',
        severity: 'Medium',
        title: easyRef.title,
        technicalEnvironment: {
          organizationType: 'Multi-site Financial Enterprise',
          vendorPlatforms: ['Cisco IOS-XE 17.9', 'Cisco ISE 3.2'],
          architectureSummary:
            'Branch router BR-RTR-01 authenticates VTY management logins via TACACS+ server CORP-ISE-01 (10.10.50.10).',
          networkSegments: [
            { name: 'Branch Mgmt', cidr: '10.10.50.0/24', zone: 'corp-mgmt', purpose: 'AAA' },
            { name: 'DMZ', cidr: '198.51.100.0/24', zone: 'external', purpose: 'Peer' },
          ],
        },
        networkTopology: {
          summary: 'BR-RTR-01 connected to CORP-ISE-01',
          nodes: [
            { id: 'n1', label: 'BR-RTR-01', type: 'router', zone: 'corp-mgmt', ipOrCidr: '10.10.50.1' },
            { id: 'n2', label: 'CORP-ISE-01', type: 'server', zone: 'corp-mgmt', ipOrCidr: '10.10.50.10' },
          ],
          links: [{ from: 'n1', to: 'n2', label: 'TACACS+ TCP/49' }],
        },
        intendedSecurityRequirements: [
          'Enforce centralized TACACS+ authentication on VTY management plane.',
        ],
        actualDeviceState: [
          {
            deviceName: 'BR-RTR-01',
            platform: 'Cisco IOS-XE 17.9',
            role: 'Branch Gateway Router',
            interfacesOrEndpoints: ['GigabitEthernet0/0 (198.51.100.1)'],
            actualConfigurationState: 'aaa authentication login default group tacacs+ none',
            deviationFromPolicy: 'Uses "none" fallback instead of "local".',
          },
        ],
        incidentTimeline: [
          {
            timestamp: '2026-12-10T09:14:02Z',
            actorOrDevice: 'BR-RTR-01',
            event: 'TACACS+ 10.10.50.10 became unreachable',
            evidenceId: 'ev-2',
          },
          {
            timestamp: '2026-12-10T09:14:18Z',
            actorOrDevice: '198.51.100.22',
            event: 'SSH login succeeded with method none for ops_temp',
            evidenceId: 'ev-2',
          },
        ],
        rootCause: {
          summary: 'BR-RTR-01 AAA authentication falls back to "none" during TACACS+ outage.',
          mechanism: 'IOS-XE sequential fallback reaches "none" and permits passwordless access.',
          primaryDeviceOrComponent: 'BR-RTR-01',
          exploitedOrBrokenControl: 'AAA fallback method list',
        },
        evidenceRelationships: [
          {
            evidenceId: 'ev-1',
            artifactType: 'Cisco IOS-XE Config',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Shows group tacacs+ none misconfiguration',
            correlatesWithIds: ['ev-2'],
          },
          {
            evidenceId: 'ev-2',
            artifactType: 'Syslog',
            sourceDevice: 'BR-RTR-01',
            provesWhat: 'Records unreachable TACACS+ 10.10.50.10 and method none SSH login',
            correlatesWithIds: ['ev-1'],
          },
        ],
        expectedAnswers: {
          primaryAnswer: easyRef.expectedAnswer,
          requiredFindings: ['group tacacs+ none fallback', 'Replace none with local'],
          acceptableAlternativeAnswers: ['Use local-case fallback with secondary TACACS+ peer'],
        },
        remediationSteps: [
          {
            stepOrder: 1,
            targetDeviceOrControl: 'BR-RTR-01',
            action: 'Replace fallback none with local',
            vendorCommandsOrControls: ['aaa authentication login default group tacacs+ local'],
            operationalImpactNote: 'Verify console break-glass first.',
          },
        ],
        expectedPostRemediationBehavior: ['Unauthenticated logins fail if TACACS+ is unreachable.'],
      };

      const stage2Models: string[] = [];
      let stage1Call = 0;
      let stage2FallbackCalls = 0;
      const mockGenerateContent = vi.fn(
        async (params: {
          model: string;
          config?: { abortSignal?: AbortSignal; responseSchema?: { required?: string[] } };
        }) => {
          const req = params.config?.responseSchema?.required ?? [];
          if (req.includes('technicalEnvironment')) {
            stage1Call += 1;
            if (stage1Call === 1) {
              // Simulate a Stage 1 stall on gemini-4-hydrogen past its 10s cap
              return new Promise<never>((_resolve, reject) => {
                params.config?.abortSignal?.addEventListener(
                  'abort',
                  () => reject(new Error('Aborted')),
                  { once: true }
                );
              });
            }
            return {
              text: JSON.stringify(canonicalPayload),
              usageMetadata: { promptTokenCount: 400, candidatesTokenCount: 300 },
            };
          }
          stage2Models.push(params.model);
          if (params.model === 'gemini-3.5-flash-lite') {
            stage2FallbackCalls += 1;
            if (stage2FallbackCalls === 1) {
              // Simulate fallback returning a brief transient 503 during Stage 2
              const err = Object.assign(new Error('503 UNAVAILABLE'), { status: 503 });
              throw err;
            }
          }
          return {
            text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
            usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 800 },
          };
        }
      );

      const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
      const genPromise = gateway.generateScenario({
        difficulty: 'Easy',
        domain: easyRef.domain,
        avoidTitles: [],
      });

      await vi.advanceTimersByTimeAsync(15_000);
      const scenario = await genPromise;

      expect(scenario.title).toBe(easyRef.title);
      // Stage 2 stays on gemini-3.5-flash-lite across a transient 503 instead of failing back to stalled gemini-4-hydrogen
      expect(stage2Models).toEqual(['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite']);
      expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('completes Medium multi-stage generation + scoped Stage 4 targeted_correction on gemini-4-hydrogen without premature self-abort or 40s deadline failure', async () => {
    const evidenceOnlyIssue: QualityIssue = {
      id: 'iss-ev-ts',
      source: 'deterministic',
      severity: 'critical',
      criterion: 'technical_accuracy',
      targetSection: 'evidence',
      evidenceId: 'ev-3',
      description: 'Invalid calendar timestamp 2026-02-30T11:02:10Z in ev-3',
      suggestedFix: 'Use valid ISO-8601 date 2026-12-10T11:02:10Z in ev-3',
    };
    const scopedSchema = buildTargetedCorrectionSchema([evidenceOnlyIssue]);
    expect(Object.keys(scopedSchema.properties)).toEqual(['evidencePatches', 'supportingEvidence']);
    expect(Object.keys(scopedSchema.properties).length).toBeLessThan(
      Object.keys(TARGETED_CORRECTION_RESPONSE_SCHEMA.properties).length
    );

    vi.useFakeTimers();
    try {
      const config = loadServerConfig({
        dataDir: createTempDir(),
        geminiApiKey: 'test-key-medium-hydrogen',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
        generationPipelineMode: 'multi_stage',
        aiReviewMode: 'off',
      });
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();
      const medBase = DETERMINISTIC_REFERENCE_SCENARIOS.Medium;

      const cleanEv3Content = [
        '2026-12-10T11:01:55Z EDGE-R1 %BGP-5-NBR_STATE: peer 198.51.100.1 Established (AS64501)',
        '2026-12-10T11:02:10Z EDGE-R1 %BGP-5-ADJCHANGE: neighbor 203.0.113.1 Up (AS64502)',
        '2026-12-10T11:02:25Z EDGE-R1 %BGP-4-PFX_EXPORT: advertised 3 prefixes to 203.0.113.1',
        '2026-12-10T11:02:45Z EDGE-R1 %IF-4-HIGH_UTIL: Gi0/0/1 outbound 98% (flows 198.51.100.0/24 -> 203.0.113.1)',
        '2026-12-10T11:03:05Z EDGE-R1 %QOS-4-DROP: queue tail-drop on Gi0/0/1 egress',
      ].join('\n');

      const mediumCandidate = {
        ...medBase,
        domain: 'Telecom and Broadband Network Security',
        hints: [
          'Compare the prefixes originated locally in EDGE-R1 BGP configuration with what is advertised toward neighbor 203.0.113.1.',
          'Check whether any outbound export policy restricts routes learned from one external peer before advertising to another external peer.',
          'Apply an outbound prefix-list permitting only 192.0.2.0/24 (and AS-path ^$) to both eBGP neighbors, then perform soft outbound BGP reset.',
        ] as [string, string, string],
        evidence: [
          medBase.evidence[0],
          {
            ...medBase.evidence[1],
            content: [
              'EDGE-R1# show bgp ipv4 unicast neighbors 203.0.113.1 advertised-routes',
              'BGP table version is 42, local router ID is 192.0.2.1',
              '*> 192.0.2.0/24      0.0.0.0         0 32768 i',
              '*> 198.51.100.0/24   198.51.100.1    0 64501 i',
              '*> 203.0.113.128/25  198.51.100.1    0 64501 64509 i',
            ].join('\n'),
          },
          {
            ...medBase.evidence[2],
            content: cleanEv3Content,
          },
        ],
        incidentSummary:
          'Dual-homed edge router EDGE-R1 leaked transit BGP routes learned from ISP-A (AS64501) out toward ISP-B (AS64502), saturating the WAN uplink.',
        rootCause:
          'EDGE-R1 eBGP neighbor statements for 198.51.100.1 and 203.0.113.1 lack outbound prefix-list or AS-path export filtering, causing BGP to re-advertise external peer prefixes.',
        supportingEvidence: [
          {
            evidenceId: 'ev-1',
            artifactLabel: medBase.evidence[0].label,
            finding: 'Neighbors 198.51.100.1 and 203.0.113.1 are activated without outbound prefix-list or filter-list.',
            supportsConclusion: 'Demonstrates absence of outbound route export controls on EDGE-R1.',
          },
          {
            evidenceId: 'ev-2',
            artifactLabel: medBase.evidence[1].label,
            finding: 'Prefixes 198.51.100.0/24 and 203.0.113.128/25 with AS64501 in AS_PATH are advertised to 203.0.113.1.',
            supportsConclusion: 'Confirms transit route leak toward AS64502.',
          },
        ],
        stepByStepExplanation: [
          'Inspect WAN interface utilization telemetry to correlate saturation onset with BGP adjacency establishment on 203.0.113.1.',
          'Examine advertised BGP routes toward 203.0.113.1 to observe non-local AS64501 prefixes being exported.',
          'Audit EDGE-R1 BGP address-family configuration to confirm missing outbound prefix-list and AS-path filtering.',
        ],
        containmentSteps: [
          'Apply an emergency outbound prefix-list permitting only 192.0.2.0/24 on eBGP peers 198.51.100.1 and 203.0.113.1.',
          'Trigger non-disruptive BGP route refresh via clear ip bgp * soft out.',
        ],
        remediationSteps: [
          'Enforce explicit outbound prefix-lists and AS-path filter ^$ on all eBGP peerings via standardized peer-policy templates.',
          'Configure inbound maximum-prefix limits and bogon/martian filtering on external WAN peers.',
        ],
        recoverySteps: [
          'Monitor Gi0/0/1 egress utilization return to baseline enterprise traffic levels.',
        ],
        verificationSteps: [
          'Run show bgp ipv4 unicast neighbors 203.0.113.1 advertised-routes and confirm only 192.0.2.0/24 is exported.',
          'Verify interface packet drop counters stop incrementing on Gi0/0/1.',
        ],
        keyTakeaways: [
          'Dual-homed enterprise BGP edges must always enforce explicit outbound prefix-list and empty AS-path (^$) filters to prevent unintended transit routing.',
          'Soft outbound BGP route refresh applies export policy corrections safely without tearing down active TCP/179 sessions.',
        ],
      };

      const canonicalMediumPayload = {
        incidentId: 'INC-MED-TELECOM',
        domain: 'Telecom and Broadband Network Security',
        difficulty: 'Medium',
        severity: 'High',
        title: mediumCandidate.title,
        technicalEnvironment: {
          organizationType: 'Regional Broadband Edge Provider',
          vendorPlatforms: ['Cisco IOS-XE 17.9'],
          architectureSummary:
            'Dual-homed edge router EDGE-R1 (AS65100, 192.0.2.1) peers via eBGP with ISP-A (198.51.100.1, AS64501) and ISP-B (203.0.113.1, AS64502).',
          networkSegments: [
            { name: 'Local Public Block', cidr: '192.0.2.0/24', zone: 'Edge', purpose: 'Originated block' },
            { name: 'ISP-A Peering', cidr: '198.51.100.0/24', zone: 'Upstream WAN', purpose: 'eBGP Peer A' },
            { name: 'ISP-B Peering', cidr: '203.0.113.0/24', zone: 'Upstream WAN', purpose: 'eBGP Peer B' },
          ],
        },
        networkTopology: mediumCandidate.topology,
        intendedSecurityRequirements: [
          'Advertise only locally originated 192.0.2.0/24 prefix to upstream eBGP neighbors.',
        ],
        actualDeviceState: [
          {
            deviceName: 'EDGE-R1',
            platform: 'Cisco IOS-XE 17.9',
            role: 'WAN Edge Router',
            interfacesOrEndpoints: ['Gi0/0/0 (198.51.100.2)', 'Gi0/0/1 (203.0.113.2)'],
            actualConfigurationState: 'eBGP neighbors activated in ipv4 unicast without outbound prefix-list',
            deviationFromPolicy: 'Missing outbound route export filter on both eBGP neighbors.',
          },
        ],
        incidentTimeline: [
          {
            timestamp: '2026-12-10T11:01:55Z',
            actorOrDevice: 'EDGE-R1',
            event: 'eBGP session established with ISP-A 198.51.100.1 (AS64501)',
            evidenceId: 'ev-3',
          },
          {
            timestamp: '2026-12-10T11:02:10Z',
            actorOrDevice: 'EDGE-R1',
            event: 'eBGP session established with ISP-B 203.0.113.1 (AS64502) and transit prefixes leaked',
            evidenceId: 'ev-2',
          },
          {
            timestamp: '2026-12-10T11:02:45Z',
            actorOrDevice: 'EDGE-R1',
            event: 'Gi0/0/1 outbound utilization hit 98% due to transit traffic',
            evidenceId: 'ev-3',
          },
        ],
        rootCause: {
          summary: mediumCandidate.rootCause,
          mechanism: 'Unfiltered eBGP export re-advertises AS64501 routes to AS64502.',
          primaryDeviceOrComponent: 'EDGE-R1',
          exploitedOrBrokenControl: 'Outbound eBGP prefix-list / AS-path filter',
        },
        evidenceRelationships: [
          {
            evidenceId: 'ev-1',
            artifactType: 'Cisco IOS-XE Config',
            sourceDevice: 'EDGE-R1',
            provesWhat: 'Shows missing outbound route policy on eBGP peers',
            correlatesWithIds: ['ev-2'],
          },
          {
            evidenceId: 'ev-2',
            artifactType: 'BGP Telemetry',
            sourceDevice: 'EDGE-R1',
            provesWhat: 'Shows AS64501 routes advertised outbound to 203.0.113.1',
            correlatesWithIds: ['ev-1', 'ev-3'],
          },
          {
            evidenceId: 'ev-3',
            artifactType: 'Syslog',
            sourceDevice: 'EDGE-R1',
            provesWhat: 'Correlates BGP peer-up with 98% egress link saturation',
            correlatesWithIds: ['ev-2'],
          },
        ],
        expectedAnswers: {
          primaryAnswer: mediumCandidate.expectedAnswer,
          requiredFindings: ['Missing outbound eBGP filter', 'AS64501 transit route leak to AS64502'],
          acceptableAlternativeAnswers: ['Apply AS-path filter ^$ and soft outbound BGP reset'],
        },
        remediationSteps: [
          {
            stepOrder: 1,
            targetDeviceOrControl: 'EDGE-R1',
            action: 'Restrict outbound eBGP advertisements to 192.0.2.0/24 and reset soft out',
            vendorCommandsOrControls: [
              'ip prefix-list OWN-PFX seq 5 permit 192.0.2.0/24',
              'clear ip bgp * soft out',
            ],
            operationalImpactNote: 'Soft outbound refresh avoids BGP session flap.',
          },
        ],
        expectedPostRemediationBehavior: ['Only 192.0.2.0/24 is advertised to AS64501 and AS64502.'],
      };

      const modelsCalled: string[] = [];
      let stage4SchemaKeys: string[] = [];

      const waitWithAbort = (ms: number, signal?: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new Error('Aborted'));
            return;
          }
          const t = setTimeout(() => resolve(), ms);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(t);
              reject(new Error('Aborted'));
            },
            { once: true }
          );
        });

      const mockGenerateContent = vi.fn(
        async (params: {
          model: string;
          contents?: unknown;
          config?: {
            abortSignal?: AbortSignal;
            systemInstruction?: string;
            responseSchema?: { required?: string[]; properties?: Record<string, unknown> };
          };
        }) => {
          modelsCalled.push(params.model);
          const req = params.config?.responseSchema?.required ?? [];
          const contentsStr = JSON.stringify(params.contents ?? '');

          // Stage 1 takes 12.5s on gemini-4-hydrogen (previously aborted at 10s!)
          if (req.includes('technicalEnvironment')) {
            await waitWithAbort(12_500, params.config?.abortSignal);
            return {
              text: JSON.stringify(canonicalMediumPayload),
              usageMetadata: { promptTokenCount: 550, candidatesTokenCount: 650 },
            };
          }

          // Stage 4 takes 11.5s on gemini-4-hydrogen (previously aborted at 7s and blew the 40s deadline!)
          if (
            params.config?.systemInstruction?.includes('surgical QA corrections') ||
            contentsStr.includes('STAGE 4')
          ) {
            stage4SchemaKeys = Object.keys(params.config?.responseSchema?.properties ?? {});
            await waitWithAbort(11_500, params.config?.abortSignal);
            return {
              text: JSON.stringify({
                evidencePatches: [
                  {
                    id: 'ev-3',
                    content: cleanEv3Content,
                  },
                ],
              }),
              usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 280 },
            };
          }

          // Stage 2 takes 8.5s and emits a single deterministic calendar typo (2026-02-30) in ev-3
          await waitWithAbort(8_500, params.config?.abortSignal);
          const flawedCandidate = {
            ...withRawSelectionTasks(mediumCandidate, 'Medium'),
            evidence: [
              mediumCandidate.evidence[0],
              mediumCandidate.evidence[1],
              {
                ...mediumCandidate.evidence[2],
                content: cleanEv3Content.replace('2026-12-10T11:02:10Z', '2026-02-30T11:02:10Z'),
              },
            ],
          };
          return {
            text: JSON.stringify(flawedCandidate),
            usageMetadata: { promptTokenCount: 1100, candidatesTokenCount: 1300 },
          };
        }
      );

      const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
      const genPromise = gateway.generateScenario({
        difficulty: 'Medium',
        domain: 'Telecom and Broadband Network Security',
        avoidTitles: [],
      });

      await vi.advanceTimersByTimeAsync(35_000);
      const scenario = await genPromise;

      expect(scenario.title).toBe(mediumCandidate.title);
      // All 3 stages succeeded on primary gemini-4-hydrogen without premature self-abort or cascading failover
      expect(modelsCalled).toEqual([
        'gemini-4-hydrogen',
        'gemini-4-hydrogen',
        'gemini-4-hydrogen',
      ]);
      expect(stage4SchemaKeys).toEqual(['evidencePatches', 'supportingEvidence']);
      expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a Stage-1-stalled primary deprioritized during targeted_correction after 15s global cooldown expiry so Expert generation finishes inside the 65s deadline', async () => {
    vi.useFakeTimers();
    try {
      const config = loadServerConfig({
        dataDir: createTempDir(),
        geminiApiKey: 'test-key-expert-stalled-reentry',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
        geminiModelReview: 'gemini-3.5-flash-lite',
        geminiFallbackModelsReview: ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'],
        geminiTimeoutMs: 26_000,
        geminiOutageCooldownMs: 15_000,
        generationDeadlineMs: 65_000,
        generationPipelineMode: 'multi_stage',
        aiReviewMode: 'complex',
      });
      const logger = new StructuredLogger(true);
      const metrics = new MetricsRegistry();
      const expBase = poolScenarioToGeneratedData(
        SEED_FALLBACK_POOL_SCENARIOS.find(
          (s) => s.difficulty === 'Expert' && s.domain === 'Cloud Networking and IAM'
        ) ?? SEED_FALLBACK_POOL_SCENARIOS[0]
      );

      const cleanEv0 = expBase.evidence[0].content;
      const primaryDevice =
        expBase.evidence[0].sourceDevice ||
        expBase.topology?.nodes?.[0]?.label ||
        'ProdWebPreviewRole';
      const firstIsoMatch = expBase.evidence
        .map((e) => e.content.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/)?.[0])
        .find(Boolean);
      const canonicalExpertPayload = {
        incidentId: expBase.incidentId || 'INC-EXP-CLOUD-65S',
        domain: expBase.domain,
        difficulty: 'Expert',
        severity: expBase.severity || 'Critical',
        title: expBase.title,
        technicalEnvironment: {
          organizationType: 'Cloud-Native Financial Platform',
          vendorPlatforms: ['AWS IAM', 'AWS VPC'],
          architectureSummary: expBase.briefing,
          networkSegments: [
            { name: 'Production VPC', cidr: '10.140.0.0/16', zone: 'prod-vpc', purpose: 'Core workloads' },
          ],
        },
        networkTopology: expBase.topology,
        intendedSecurityRequirements: ['Enforce least-privilege IAM and strict VPC perimeter controls.'],
        actualDeviceState: [
          {
            deviceName: primaryDevice,
            platform: 'AWS IAM',
            role: 'Identity & Access Control Plane',
            interfacesOrEndpoints: ['sts.amazonaws.com'],
            actualConfigurationState: expBase.rootCause || expBase.expectedAnswer,
            deviationFromPolicy: 'Overly permissive trust or policy configuration enabled unauthorized access.',
          },
        ],
        incidentTimeline: [
          {
            timestamp: firstIsoMatch || '2026-12-10T09:00:00Z',
            actorOrDevice: primaryDevice,
            event: 'Observed unauthorized cloud access sequence.',
            evidenceId: expBase.evidence[0].id,
          },
        ],
        rootCause: {
          summary: expBase.rootCause || expBase.expectedAnswer,
          mechanism: expBase.explanation,
          primaryDeviceOrComponent: primaryDevice,
          exploitedOrBrokenControl: 'IAM trust and network policy enforcement',
        },
        evidenceRelationships: expBase.evidence.map((ev) => ({
          evidenceId: ev.id,
          artifactType: ev.category,
          sourceDevice: ev.sourceDevice || primaryDevice,
          provesWhat: ev.label,
          correlatesWithIds: [],
        })),
        expectedAnswers: {
          primaryAnswer: expBase.expectedAnswer,
          requiredFindings: expBase.evaluationCriteria.slice(0, 3),
          acceptableAlternativeAnswers: expBase.acceptableAlternativeAnswers ?? [],
        },
        remediationSteps: [
          {
            stepOrder: 1,
            targetDeviceOrControl: primaryDevice,
            action: expBase.remediationSteps?.[0] || 'Tighten IAM trust policy and revoke exposed credentials.',
            vendorCommandsOrControls: ['Restrict IAM principal and condition keys'],
            operationalImpactNote: 'Preserve active production service roles.',
          },
        ],
        expectedPostRemediationBehavior: ['Unauthorized cross-account or wildcard access is denied.'],
      };

      const waitWithAbort = (ms: number, signal?: AbortSignal) =>
        new Promise<void>((resolve, reject) => {
          if (signal?.aborted) {
            reject(new Error('Aborted'));
            return;
          }
          const timer = setTimeout(() => resolve(), ms);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('Aborted'));
            },
            { once: true }
          );
        });

      const modelsCalled: string[] = [];
      let hydrogenCalls = 0;

      const mockGenerateContent = vi.fn(
        async (params: {
          model: string;
          contents?: unknown;
          config?: {
            abortSignal?: AbortSignal;
            systemInstruction?: string;
            responseSchema?: { required?: string[] };
          };
        }) => {
          modelsCalled.push(params.model);
          if (params.model === 'gemini-4-hydrogen') {
            hydrogenCalls += 1;
            // Stalled primary model that never answers before attempt abort
            return new Promise<never>((_resolve, reject) => {
              params.config?.abortSignal?.addEventListener(
                'abort',
                () => reject(new Error('Aborted')),
                { once: true }
              );
            });
          }

          const req = params.config?.responseSchema?.required ?? [];
          const sys = params.config?.systemInstruction ?? '';

          // Stage 1 Design on fallback: 12s (total Stage 1 = 16s timeout + 12s = 28s)
          if (req.includes('technicalEnvironment')) {
            await waitWithAbort(12_000, params.config?.abortSignal);
            return {
              text: JSON.stringify(canonicalExpertPayload),
              usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 700 },
            };
          }

          // Stage 4 Targeted Correction: 3.5s on healthy fallback (runs at t=35.5s, AFTER 15s cooldown expired!)
          if (sys.includes('surgical QA corrections')) {
            await waitWithAbort(3_500, params.config?.abortSignal);
            return {
              text: JSON.stringify({
                evidencePatches: [{ id: expBase.evidence[0].id, content: cleanEv0 }],
              }),
              usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 250 },
            };
          }

          // Stage 3A Independent Blind Solve: 3s
          if (req.includes('derivedRootCause')) {
            await waitWithAbort(3_000, params.config?.abortSignal);
            return {
              text: JSON.stringify({
                derivedRootCause: expBase.rootCause || expBase.expectedAnswer,
                supportingEvidenceCitations: [expBase.evidence[0].id, expBase.evidence[1].id],
                proposedRemediation: expBase.remediationSteps?.[0] || 'Enforce least-privilege IAM controls.',
                competingHypotheses: [],
                missingInformationGaps: [],
                solvableFromEvidenceAlone: true,
                confidence: 'high',
              }),
              usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 200 },
            };
          }

          // Stage 3B Holistic Technical Review: 3s
          if (req.includes('criteriaScores')) {
            await waitWithAbort(3_000, params.config?.abortSignal);
            return {
              text: JSON.stringify({
                approved: true,
                blindSolveAligned: true,
                confidenceLevel: 'high',
                discoveredValidAlternatives: [],
                criteriaScores: {
                  technicalAccuracy: 95,
                  evidenceConsistency: 95,
                  challengeSolvability: 95,
                  answerCorrectness: 95,
                  difficultyAlignment: 95,
                  operationalRealism: 95,
                },
                issues: [],
              }),
              usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 220 },
            };
          }

          // Stage 2 Evidence Generation: 7.5s, injects an invalid calendar date so deterministic QC triggers Stage 4
          await waitWithAbort(7_500, params.config?.abortSignal);
          return {
            text: JSON.stringify({
              ...withRawSelectionTasks(expBase, 'Expert'),
              evidence: [
                {
                  ...expBase.evidence[0],
                  content: `2026-02-30T09:00:00Z invalid-date-trigger\n${cleanEv0}`,
                },
                ...expBase.evidence.slice(1),
              ],
            }),
            usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 1200 },
          };
        }
      );

      const gateway = createGeminiGateway(config, logger, metrics, mockGenerateContent as never);
      const genPromise = gateway.generateScenario({
        difficulty: 'Expert',
        domain: 'Cloud Networking and IAM',
        avoidTitles: [],
      });

      await vi.advanceTimersByTimeAsync(55_000);
      const scenario = await genPromise;

      expect(scenario.title).toBe(expBase.title);
      // Primary gemini-4-hydrogen stalled ONCE in Stage 1 and was NEVER re-entered in Stage 4 after the 15s cooldown expired
      expect(hydrogenCalls).toBe(1);
      expect(modelsCalled).toEqual([
        'gemini-4-hydrogen',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash-lite',
      ]);
      expect(metrics.snapshot().generationPerformance.deadlineExceededCount).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
