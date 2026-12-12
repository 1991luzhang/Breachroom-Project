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
import {
  classifyCorrectionImpact,
  isCorrectionStagnated,
  type QualityIssue,
} from '../server/scenarioPipeline';
import { LocalAtomicStore } from '../server/store';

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
    expect(config.geminiFallbackModelsReview).toEqual(['gemini-4-hydrogen']);
    expect(config.generationDeadlineMs).toBe(40_000);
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
      evaluateSubmission: vi.fn(),
      askTutorStream: vi.fn(),
    };

    const { app, poolManager } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });
    expect(poolManager.getStatus().autoReplenishEnabled).toBe(false);
    expect(poolManager.getStatus().running).toBe(false);

    // 1. Check pool availability before playing
    const availBefore = await request(app).get(
      '/api/dynamic-challenges/pool-availability?difficulty=Easy'
    );
    expect(availBefore.status).toBe(200);
    expect(availBefore.body.hasUnseenMatch).toBe(true);
    expect(availBefore.body.unseenCount).toBeGreaterThanOrEqual(2);

    // 2. Request with preferValidatedPool: true -> instant serve with 0 Gemini calls!
    const res1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', preferValidatedPool: true });
    expect(res1.status).toBe(200);
    expect(res1.body.servedFromValidatedPool).toBe(true);
    expect(res1.body.servedFromFallbackPool).toBe(false);
    expect(mockGenerate).not.toHaveBeenCalled();

    // 3. Encountered count dropped by 1 for this actor
    const availAfter = await request(app).get(
      '/api/dynamic-challenges/pool-availability?difficulty=Easy'
    );
    expect(availAfter.status).toBe(200);
    expect(availAfter.body.unseenCount).toBe(availBefore.body.unseenCount - 1);

    // 4. Request with forceFresh: true -> bypasses pool and invokes Gemini directly!
    const resFresh = await request(app)
      .post('/api/dynamic-challenges/generate')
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
      evaluateSubmission: vi.fn(),
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(res.status).toBe(504);
    expect(res.body.errorCode).toBe('generation_deadline_exceeded');
    expect(res.body.retryable).toBe(true);
    expect(res.body.fallbackAvailable).toBe(true);
    expect(res.body.error).toBe(CUSTOMER_DEADLINE_WITH_POOL_MESSAGE);
    // Quota must be refunded after deadline exceeded
    const ent = await request(app).get('/api/account/entitlements');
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
      evaluateSubmission: vi.fn(),
      askTutorStream: vi.fn(),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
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
      })
    );
    const fakeGemini: GeminiGateway = {
      generateScenario: mockGenerate,
      evaluateSubmission: vi.fn(),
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
        evaluateSubmission: vi.fn(),
        askTutorStream: vi.fn(),
      },
      logger: new StructuredLogger(true),
    });
    const result = await manager.replenishOnce({ difficulty: 'Easy' });
    expect(result.generated).toBe(0);
    expect(result.skippedReason).toBe('budget_headroom_low');
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});
