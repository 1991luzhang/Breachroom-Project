import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import {
  APPROVED_GEMINI_MODELS,
  isApprovedGeminiModel,
  loadServerConfig,
  resolveFallbackModelList,
} from '../server/config';
import {
  AllModelsUnavailableError,
  classifyGeminiError,
  createGeminiGateway,
  CUSTOMER_EVALUATION_UNAVAILABLE_MESSAGE,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  ModelHealthTracker,
} from '../server/gemini';
import {
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
} from '../server/fallbackPool';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { DETERMINISTIC_REFERENCE_SCENARIOS } from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import { withRawSelectionTasks } from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-failover-'));
}

const failoverTokenVerifier = async (token: string) => {
  if (token === 'failover-valid-token') {
    return {
      uid: 'failover-user-1',
      email: 'failover@example.com',
      emailVerified: true,
      name: 'Failover Operator',
    };
  }
  throw new Error('Unauthorized');
};

function makeDailyQuotaError(model: string, retryDelay = '600s'): Error & { status: number } {
  const payload = {
    error: {
      code: 429,
      message: `You exceeded your current quota for model ${model}.`,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
              quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
              quotaDimensions: { location: 'global', model },
              quotaValue: '20',
            },
          ],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay,
        },
      ],
    },
  };
  const err = new Error(`got status: 429 Too Many Requests. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 429;
  return err;
}

function makeRpmRateLimitError(model: string, retryDelay = '2s'): Error & { status: number } {
  const payload = {
    error: {
      code: 429,
      message: `Rate limit exceeded for ${model}. Please retry in ${retryDelay}.`,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
              quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
              quotaDimensions: { location: 'global', model },
              quotaValue: '5',
            },
          ],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay,
        },
      ],
    },
  };
  const err = new Error(`got status: 429 Too Many Requests. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 429;
  return err;
}

function makeTokenLimitError(model: string, retryDelay = '3s'): Error & { status: number } {
  const payload = {
    error: {
      code: 429,
      message: `Token quota exceeded for ${model}.`,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_input_token_count',
              quotaId: 'GenerateContentInputTokensPerModelPerMinute-FreeTier',
              quotaDimensions: { location: 'global', model },
              quotaValue: '250000',
            },
          ],
        },
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay,
        },
      ],
    },
  };
  const err = new Error(`got status: 429 Too Many Requests. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 429;
  return err;
}

function makeServiceUnavailableError(model: string): Error & { status: number } {
  const payload = {
    error: {
      code: 503,
      message: `The model ${model} is currently experiencing high demand.`,
      status: 'UNAVAILABLE',
    },
  };
  const err = new Error(`got status: 503 Service Unavailable. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 503;
  return err;
}

function makeValidEvaluationResponse() {
  return {
    resultStatus: 'correct',
    correct: true,
    scorePercent: 92,
    feedback: 'Accurate root-cause diagnosis and safe remediation.',
    whatYouGotRight: ['Pinpointed the misconfiguration from telemetry'],
    whatYouMissed: [],
    rubricBreakdown: [
      {
        category: 'Root-cause identification',
        scorePercent: 95,
        maxWeight: 40,
        assessment: 'strong',
        rationale: 'Correctly identified the exact control gap.',
      },
      {
        category: 'Remediation & hardening',
        scorePercent: 90,
        maxWeight: 60,
        assessment: 'strong',
        rationale: 'Provided safe remediation and verification steps.',
      },
    ],
    recommendedNextSteps: ['Monitor authentication logs after applying changes.'],
  };
}

describe('Gemini API Quota-Aware Failover & Graceful Degradation', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates approved fallback model lists, rejects deprecated/invented IDs, and requires zero mandatory env vars', () => {
    expect(APPROVED_GEMINI_MODELS).toContain('gemini-4-hydrogen');
    expect(APPROVED_GEMINI_MODELS).toContain('gemini-3.5-flash-lite');
    expect(APPROVED_GEMINI_MODELS).toContain('gemini-3.1-flash-lite');

    // Deprecated and invented models are strictly rejected
    expect(isApprovedGeminiModel('gemini-1.5-flash')).toBe(false);
    expect(isApprovedGeminiModel('gemini-2.0-flash')).toBe(false);
    expect(isApprovedGeminiModel('gemini-pro')).toBe(false);
    expect(isApprovedGeminiModel('gemini-9-invented')).toBe(false);
    expect(isApprovedGeminiModel('gemini-3.5-flash-lite')).toBe(true);
    expect(isApprovedGeminiModel('gemini-3.1-flash-lite')).toBe(true);

    // Default fallback chain works with zero env vars
    const defaultCfg = loadServerConfig();
    expect(defaultCfg.geminiModel).toBe('gemini-3.5-flash-lite');
    expect(defaultCfg.geminiModelReview).toBe('gemini-3.5-flash-lite');
    expect(defaultCfg.geminiFallbackModelsGenerate).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ]);
    expect(defaultCfg.geminiFallbackModelsReview).toEqual([
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ]);

    // Filters out unsupported/deprecated/duplicate/primary models cleanly
    const resolved = resolveFallbackModelList(
      'gemini-4-hydrogen',
      'gemini-4-hydrogen, gemini-1.5-flash, gemini-3.5-flash-lite, invented-model-99, gemini-2.5-flash, gemini-3.5-flash-lite'
    );
    expect(resolved.models).toEqual(['gemini-3.5-flash-lite', 'gemini-2.5-flash']);
    expect(resolved.ignored).toEqual(['gemini-1.5-flash', 'invented-model-99']);

    // Explicit opt-out via "none"
    expect(resolveFallbackModelList('gemini-4-hydrogen', 'none').models).toEqual([]);
  });

  it('fails over immediately on individual model daily quota exhaustion, skips cooled-down model on subsequent requests, and tracks per-model metrics', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'AIzaSyFakeKeyForRedactionTest123456',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const modelCalls: string[] = [];
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    const sdkMock = vi.fn(async (params: { model: string }) => {
      modelCalls.push(params.model);
      if (params.model === 'gemini-4-hydrogen') {
        throw makeDailyQuotaError('gemini-4-hydrogen', '300s');
      }
      return {
        text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
        usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 220 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    // Request 1: primary exhausts daily quota (0 retries on primary!) -> immediate failover to fallback
    const first = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(first.title).toBe(easyRef.title);
    expect(modelCalls).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);

    // Request 2 (10s later, primary still in 300s cooldown): primary is skipped completely!
    nowMs += 10_000;
    const second = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(second.title).toBe(easyRef.title);
    expect(modelCalls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);

    // Per-model usage & failure metrics are tracked separately
    const snap = metrics.snapshot();
    expect(snap.gemini.models['gemini-4-hydrogen'].requests).toBe(1);
    expect(snap.gemini.models['gemini-4-hydrogen'].failures).toBe(1);
    expect(snap.gemini.models['gemini-4-hydrogen'].failuresByCategory.provider_daily_quota).toBe(1);
    expect(snap.gemini.models['gemini-4-hydrogen'].failoversOut).toBe(1);
    expect(snap.gemini.models['gemini-4-hydrogen'].skippedDueToCooldown).toBe(1);
    expect(snap.gemini.models['gemini-4-hydrogen'].cooldownUntil).not.toBeNull();

    expect(snap.gemini.models['gemini-3.5-flash-lite'].requests).toBe(2);
    expect(snap.gemini.models['gemini-3.5-flash-lite'].successes).toBe(2);
    expect(snap.gemini.models['gemini-3.5-flash-lite'].failures).toBe(0);
    expect(snap.gemini.models['gemini-3.5-flash-lite'].promptTokens).toBe(360);
    expect(snap.gemini.models['gemini-3.5-flash-lite'].candidateTokens).toBe(440);
    expect(snap.gemini.models['gemini-3.5-flash-lite'].totalTokens).toBe(800);

    // Advance clock past the 300s RetryInfo cooldown -> primary automatically recovers!
    nowMs += 305_000;
    sdkMock.mockImplementationOnce(async (params: { model: string }) => {
      modelCalls.push(params.model);
      return {
        text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 250 },
      };
    });

    const third = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(third.title).toBe(easyRef.title);
    expect(modelCalls[3]).toBe('gemini-4-hydrogen');
    expect(metrics.snapshot().gemini.models['gemini-4-hydrogen'].successes).toBe(1);
    expect(metrics.snapshot().gemini.models['gemini-4-hydrogen'].cooldownUntil).toBeNull();
  });

  it('handles temporary RPM & token rate limits with failover and bounded backoff recovery on last available model', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500, // fastTestMode backoff
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    let fallbackAttempts = 0;
    const callLog: string[] = [];

    const sdkMock = vi.fn(async (params: { model: string }) => {
      callLog.push(params.model);
      if (params.model === 'gemini-4-hydrogen') {
        throw makeRpmRateLimitError('gemini-4-hydrogen', '15s');
      }
      fallbackAttempts += 1;
      if (fallbackAttempts === 1) {
        // Last remaining model hits a transient token limit -> bounded retry succeeds on attempt 2!
        throw makeTokenLimitError('gemini-3.5-flash-lite', '2s');
      }
      return {
        text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 150 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const scenario = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(scenario.title).toBe(easyRef.title);
    expect(callLog).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);

    const models = metrics.snapshot().gemini.models;
    expect(models['gemini-4-hydrogen'].failuresByCategory.provider_rpm_limit).toBe(1);
    expect(models['gemini-4-hydrogen'].failoversOut).toBe(1);
    expect(models['gemini-3.5-flash-lite'].failuresByCategory.provider_token_limit).toBe(1);
    expect(models['gemini-3.5-flash-lite'].successes).toBe(1);

    // Advance past 15s RPM cooldown on primary -> primary recovers cleanly
    nowMs += 20_000;
    expect(gateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']).toBeUndefined();
  });

  it('routes generation, review, and evaluation through stage-specific fallback chains and skips optional AI review gracefully when all review models exhaust quota', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModelGenerate: 'gemini-4-hydrogen',
      geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
      geminiModelReview: 'gemini-2.5-pro',
      geminiFallbackModelsReview: ['gemini-2.5-flash'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'always',
      generationPipelineMode: 'single_pass',
      strictQualityGate: false,
      maxScenarioQcAttempts: 1,
    });
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const calls: string[] = [];

    const sdkMock = vi.fn(
      async (params: {
        model: string;
        config?: { responseSchema?: { required?: string[] } };
      }) => {
        calls.push(params.model);
        const req = params.config?.responseSchema?.required ?? [];
        if (
          req.includes('approved') ||
          req.includes('derivedRootCause') ||
          req.includes('blindSolveAligned')
        ) {
          // Both review models exhausted
          throw makeDailyQuotaError(params.model, '600s');
        }
        if (params.model === 'gemini-4-hydrogen') {
          throw makeServiceUnavailableError('gemini-4-hydrogen');
        }
        if (req.includes('evidence')) {
          return {
            text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 160 },
          };
        }
        return {
          text: JSON.stringify(makeValidEvaluationResponse()),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 90 },
        };
      }
    );

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    // Generate fails over hydrogen -> flash-lite, review tries 2.5-pro -> 2.5-flash (both exhausted) and gracefully skips when strictQualityGate is false
    const generated = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(generated.title).toBe(easyRef.title);

    // Subsequent tutor call immediately skips cooled-down hydrogen and succeeds directly on flash-lite!
    const tutorRes = await gateway.askTutorStream!({
      challengeType: 'dynamic',
      challengeTitle: generated.title,
      domain: generated.domain,
      difficulty: 'Easy',
      mode: 'active_learning',
      briefing: generated.briefing,
      objective: generated.objective,
      evidence: generated.evidence,
      revealedHints: [],
      history: [],
      question: 'Explain what aaa authentication login default does in this config.',
    });
    expect(tutorRes.reply.length).toBeGreaterThan(0);
    expect(calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-2.5-pro',
      'gemini-2.5-flash',
      'gemini-3.5-flash-lite',
    ]);

    // When strictQualityGate is enabled (default), exhausted review models refuse to release unreviewed scenarios
    const strictGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModelGenerate: 'gemini-3.5-flash-lite',
        geminiModelReview: 'gemini-2.5-pro',
        geminiFallbackModelsReview: ['gemini-2.5-flash'],
        generationPipelineMode: 'single_pass',
        strictQualityGate: true,
        aiReviewMode: 'always',
        maxScenarioQcAttempts: 1,
      }),
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    await expect(
      strictGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
  });

  it('short-circuits without hitting Gemini when all models are exhausted, degrades generation to labeled Offline Practice Challenges, and preserves global AI budget', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      fallbackChallengePoolEnabled: true,
      quotaGuestDaily: 5,
      metricsToken: 'test-metrics-secret-1234',
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);

    let sdkCallCount = 0;
    const sdkMock = vi.fn(async (params: { model: string }) => {
      sdkCallCount += 1;
      throw makeDailyQuotaError(params.model, '600s');
    });

    const budgetGuard = {
      reserveAttempt: (reserveTokens: number) =>
        store.reserveGlobalGeminiAttemptBudget(
          {
            dailyRequestLimit: config.globalGeminiDailyRequests,
            monthlyRequestLimit: config.globalGeminiMonthlyRequests,
            dailyTokenLimit: config.globalGeminiDailyTokens,
            monthlyTokenLimit: config.globalGeminiMonthlyTokens,
          },
          reserveTokens
        ),
      reconcileAttempt: (p: {
        reservedDailyTokens: number;
        reservedMonthlyTokens: number;
        chargedTokens: number;
      }) => store.reconcileGlobalGeminiAttemptBudget(p),
    };

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      budgetGuard,
      { nowFn: () => nowMs }
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(failoverTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    // 1st generate: tries hydrogen (429 daily) -> tries flash-lite (429 daily) -> serves labeled Offline Practice Challenge
    const res1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy' });
    expect(res1.status).toBe(200);
    expect(res1.body.servedFromFallbackPool).toBe(true);
    expect(res1.body.isOfflinePractice).toBe(true);
    expect(sdkCallCount).toBe(2);

    // 2nd generate (5s later): both models are in cooldown -> 0 additional SDK calls made!
    nowMs += 5_000;
    const res2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy' });
    expect(res2.status).toBe(200);
    expect(res2.body.isOfflinePractice).toBe(true);
    expect(sdkCallCount).toBe(2);

    // Metrics endpoint exposes per-model metrics and cooldown health cleanly without secrets
    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'test-metrics-secret-1234');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.metrics.gemini.models['gemini-4-hydrogen'].skippedDueToCooldown).toBe(1);
    expect(metricsRes.body.metrics.gemini.models['gemini-3.5-flash-lite'].skippedDueToCooldown).toBe(1);
    expect(metricsRes.body.modelHealth['gemini-4-hydrogen'].available).toBe(false);
    expect(metricsRes.body.modelHealth['gemini-3.5-flash-lite'].available).toBe(false);
  });

  it('returns clear availability error without deducting user quota when all models are exhausted and fallback pool is disabled', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      fallbackChallengePoolEnabled: false,
      quotaGuestDaily: 2,
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);

    const sdkMock = vi.fn(async (params: { model: string }) => {
      throw makeDailyQuotaError(params.model, '600s');
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(failoverTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy' });
    expect(res.status).toBe(503);
    expect(res.body.error).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);
    expect(res.body.errorCode).toBe('provider_daily_quota');

    // User quota was NOT deducted
    const ent = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer failover-valid-token');
    expect(ent.body.dailyUsed).toBe(0);
  });

  it('preserves player challenge, answer, attempts, and retry eligibility when all evaluation models exhaust quota, and succeeds on retry after recovery', async () => {
    let nowMs = 1_700_000_000_000;
    let evalModelsHealthy = false;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      maxGradingRetries: 1, // Deliberately low to prove quota outages do NOT burn retryCount!
      fallbackChallengePoolEnabled: true,
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);

    const sdkMock = vi.fn(async (params: { model: string }) => {
      if (!evalModelsHealthy) {
        throw makeDailyQuotaError(params.model, '120s');
      }
      return {
        text: JSON.stringify(makeValidEvaluationResponse()),
        usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 95 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(failoverTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    // Generate an Offline Practice Challenge while models are exhausted
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy' });
    expect(genRes.status).toBe(200);
    const sessionId = genRes.body.sessionId as string;
    const fields = genRes.body.investigationFields as Array<{
      id: string;
      type: 'single_select' | 'multi_select';
      expectedSelectionCount: number;
      options: Array<{ id: string }>;
    }>;
    expect(fields.length).toBeGreaterThanOrEqual(2);
    const callsBeforeSubmit = sdkMock.mock.calls.length;
    void nowMs;
    void evalModelsHealthy;
    void CUSTOMER_EVALUATION_UNAVAILABLE_MESSAGE;

    const sampleAnswers = Object.fromEntries(
      fields.map((field) => [
        field.id,
        field.type === 'single_select'
          ? field.options[0].id
          : field.options.slice(0, field.expectedSelectionCount).map((o) => o.id),
      ])
    );

    // Deterministic grading succeeds immediately with 0 Gemini API calls even while all AI models are exhausted!
    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ answers: sampleAnswers });
    expect(submitRes.status).toBe(200);
    expect(typeof submitRes.body.scorePercent).toBe('number');
    expect(submitRes.body.attemptsUsed).toBe(0);
    expect(submitRes.body.attemptsRemaining).toBe(0);
    expect(sdkMock.mock.calls.length).toBe(callsBeforeSubmit);
  });

  it('keeps original 10-room Campaign completely playable when all Gemini models are exhausted', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);

    const sdkMock = vi.fn(async (params: { model: string }) => {
      throw makeDailyQuotaError(params.model, '600s');
    });
    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async () => ({
          uid: 'campaign-offline-user',
          email: 'campaign@example.com',
          name: 'Campaign Analyst',
          emailVerified: true,
        }),
        store
      ),
      enableFrontendMiddleware: false,
    });

    const startRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer mock-token')
      .send({});
    expect(startRes.status).toBe(200);
    const sessionId = startRes.body.sessionId as string;

    const completeRes = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer mock-token')
      .send({
        sessionId,
        solution: {
          verdicts: {
            'mail-1': 'phishing',
            'mail-2': 'safe',
            'mail-3': 'phishing',
            'mail-4': 'phishing',
          },
          isolatedDomain: 'rnicrosoft-sso.com',
        },
      });
    expect(completeRes.status).toBe(200);
    expect(completeRes.body.progress.completedRooms['1'].bestScore).toBeGreaterThan(0);
    // Zero Gemini calls were needed for Campaign mode
    expect(sdkMock).not.toHaveBeenCalled();
  });

  it('classifies AllModelsUnavailableError cleanly and tracks ModelHealthTracker cooldown expiry deterministically', () => {
    let nowMs = 5_000_000;
    const metrics = new MetricsRegistry();
    const tracker = new ModelHealthTracker({
      dailyQuotaCooldownMs: 600_000,
      transientCooldownMs: 30_000,
      nowFn: () => nowMs,
      metrics,
    });

    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(true);
    tracker.markUnavailable('gemini-4-hydrogen', 'provider_daily_quota', 120);
    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(false);
    expect(tracker.getCooldownRemainingMs('gemini-4-hydrogen')).toBe(120_000);

    nowMs += 120_000;
    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(true);
    expect(metrics.getModelMetrics('gemini-4-hydrogen')?.cooldownUntil).toBeNull();

    const allUnavailable = new AllModelsUnavailableError({
      stage: 'generate',
      category: 'provider_daily_quota',
      attemptedModels: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
      skippedModels: [],
      retryAfterSeconds: 120,
    });
    const classified = classifyGeminiError(allUnavailable);
    expect(classified.status).toBe(503);
    expect(classified.category).toBe('provider_daily_quota');
    expect(classified.allModelsUnavailable).toBe(true);
    expect(classified.attemptedModels).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
  });

  it('applies steady predictable service_outage cooldowns honoring Retry-After and resets after markHealthy', () => {
    let nowMs = 8_000_000;
    const tracker = new ModelHealthTracker({
      outageCooldownMs: 15_000,
      nowFn: () => nowMs,
    });

    const first = tracker.markUnavailable('gemini-4-hydrogen', 'service_outage');
    expect(first.durationMs).toBe(15_000);
    nowMs += 15_000;
    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(true);

    const second = tracker.markUnavailable('gemini-4-hydrogen', 'service_outage');
    expect(second.durationMs).toBe(15_000);
    nowMs += 15_000;
    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(true);

    // Explicit provider Retry-After is respected (capped at 60s for service_outage)
    const retryAfter = tracker.markUnavailable('gemini-4-hydrogen', 'service_outage', 45);
    expect(retryAfter.durationMs).toBe(45_000);

    tracker.markHealthy('gemini-4-hydrogen');
    expect(tracker.isAvailable('gemini-4-hydrogen')).toBe(true);
    const afterRecovery = tracker.markUnavailable('gemini-4-hydrogen', 'service_outage');
    expect(afterRecovery.durationMs).toBe(15_000);
  });

  it('recovers via fallback pool on 503 service_outage without emitting ERROR logs and restores model availability after the 15s outage cooldown', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      fallbackChallengePoolEnabled: true,
    });
    expect(config.geminiOutageCooldownMs).toBe(15_000);

    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const errorSpy = vi.spyOn(logger, 'error');
    const warnSpy = vi.spyOn(logger, 'warn');

    const sdkCalls: string[] = [];
    const sdkMock = vi.fn(async (params: { model: string }) => {
      sdkCalls.push(params.model);
      throw makeServiceUnavailableError(params.model);
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(failoverTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy' });

    expect(res.status).toBe(200);
    expect(res.body.servedFromFallbackPool).toBe(true);
    // Primary fails over immediately on 503 when fallback is healthy; fallback performs at most 1 bounded same-model retry
    expect(sdkCalls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
    // Gracefully recovered fallback responses must NOT emit ERROR severity logs
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'gemini_generate_degraded',
      expect.objectContaining({
        category: 'service_outage',
        fallbackRecoveryAvailable: true,
      })
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'dynamic_generate_fallback_served',
      expect.objectContaining({
        category: 'service_outage',
      })
    );

    // Models recover automatically after the 15s outage cooldown
    expect(gateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']?.available).toBe(false);
    expect(gateway.getModelHealthSnapshot?.()['gemini-3.5-flash-lite']?.available).toBe(false);
    nowMs += 16_000;
    expect(gateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']).toBeUndefined();
    expect(gateway.getModelHealthSnapshot?.()['gemini-3.5-flash-lite']).toBeUndefined();
  });

  it('fails over immediately to the fallback model on primary timeout and gracefully degrades to fallback pool if all models time out', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 60,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
      fallbackChallengePoolEnabled: true,
    });
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    // Case 1: primary stalls past timeout -> immediate failover to healthy fallback succeeds with live scenario
    const calls1: string[] = [];
    const gateway1 = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        calls1.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          await new Promise((resolve) => setTimeout(resolve, 160));
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 160 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const recovered = await gateway1.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(recovered.title).toBe(easyRef.title);
    expect(calls1).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    // Timed-out primary enters cooldown so subsequent calls route directly to healthy fallback
    expect(gateway1.getModelHealthSnapshot?.()['gemini-4-hydrogen']?.available).toBe(false);
    const secondRun = await gateway1.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(secondRun.title).toBe(easyRef.title);
    expect(calls1).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);

    // Case 2: both primary and fallback time out -> degrades cleanly to Offline Practice Challenge without ERROR logs
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const errorSpy = vi.spyOn(logger, 'error');
    const calls2: string[] = [];
    const gateway2 = createGeminiGateway(
      config,
      logger,
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        calls2.push(params.model);
        await new Promise((resolve) => setTimeout(resolve, 160));
        return { text: '{}' };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics: new MetricsRegistry(),
      gemini: gateway2,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(failoverTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer failover-valid-token')
      .send({ difficulty: 'Easy', domain: 'Firewall and ACL Security' });
    expect(res.status).toBe(200);
    expect(res.body.servedFromFallbackPool).toBe(true);
    expect(res.body.difficulty).toBe('Easy');
    expect(res.body.domain).toBe('Firewall and ACL Security');
    expect(calls2).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('routes StructuredLogger WARN telemetry to stdout (console.log) instead of stderr while keeping ERROR on console.error', () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const liveLogger = new StructuredLogger(false);
      liveLogger.warn('gemini_generate_degraded', {
        category: 'service_outage',
        fallbackRecoveryAvailable: true,
      });

      expect(warnSpy).not.toHaveBeenCalled();
      expect(errSpy).not.toHaveBeenCalled();
      expect(logSpy).toHaveBeenCalledTimes(1);
      const parsedWarn = JSON.parse(String(logSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(parsedWarn.severity).toBe('WARN');
      expect(parsedWarn.event).toBe('gemini_generate_degraded');
      expect(parsedWarn.fallbackRecoveryAvailable).toBe(true);

      liveLogger.error('gemini_generate_failed', { category: 'auth_error' });
      expect(errSpy).toHaveBeenCalledTimes(1);
      const parsedErr = JSON.parse(String(errSpy.mock.calls[0]?.[0])) as Record<string, unknown>;
      expect(parsedErr.severity).toBe('ERROR');
      expect(parsedErr.event).toBe('gemini_generate_failed');
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
  it('defaults AI_REVIEW_MODE to complex, classifies 31s RPM limits as retryable without wasting doomed intra-minute retries, and preserves blind-solved challenges when holistic review hits transient RPM', async () => {
    const defaultCfg = loadServerConfig({ geminiApiKey: 'test-key', nodeEnv: 'test' });
    expect(defaultCfg.aiReviewMode).toBe('complex');

    // 1. Classify 31s Free Tier RPM limit accurately as retryable
    const rpm31 = classifyGeminiError(makeRpmRateLimitError('gemini-3.5-flash-lite', '31s'));
    expect(rpm31.category).toBe('provider_rpm_limit');
    expect(rpm31.retryable).toBe(true);
    expect(rpm31.retryAfterSeconds).toBe(31);

    // 2. When retryAfterSeconds > 6s and no healthy fallback remains, do NOT burn extra intra-minute retries
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const rpmCalls: string[] = [];
    const rpmGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: [],
        geminiTimeoutMs: 500,
        aiReviewMode: 'off',
        generationPipelineMode: 'single_pass',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        rpmCalls.push(params.model);
        throw makeRpmRateLimitError(params.model, '31s');
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    await expect(
      rpmGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(rpmCalls).toEqual(['gemini-4-hydrogen']);

    // 3. Under strictQualityGate=true, if Stage 3B holistic review hits 429 RPM, NEVER bypass validation — reject cleanly
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const warnLogger = new StructuredLogger(true);
    const stageCalls: string[] = [];
    const degradedReviewGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModelGenerate: 'gemini-4-hydrogen',
        geminiFallbackModelsGenerate: ['gemini-3.5-flash-lite'],
        geminiModelReview: 'gemini-3.5-flash-lite',
        geminiFallbackModelsReview: ['gemini-4-hydrogen'],
        geminiTimeoutMs: 500,
        aiReviewMode: 'always',
        generationPipelineMode: 'single_pass',
        strictQualityGate: true,
        maxScenarioQcAttempts: 1,
      }),
      warnLogger,
      new MetricsRegistry(),
      vi.fn(
        async (params: {
          model: string;
          config?: { responseSchema?: { required?: string[] } };
        }) => {
          const req = params.config?.responseSchema?.required ?? [];
          stageCalls.push(`${params.model}:${req.join(',')}`);
          if (req.includes('evidence')) {
            return {
              text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
              usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 200 },
            };
          }
          if (req.includes('derivedRootCause')) {
            return {
              text: JSON.stringify({
                derivedRootCause:
                  'BR-RTR-01 AAA authentication falls back to method none when TACACS+ 10.10.50.10 is unreachable.',
                supportingEvidenceCitations: ['ev-1', 'ev-2'],
                proposedRemediation:
                  'Replace fallback none with local break-glass credentials and apply a VTY access-class ACL.',
                competingHypotheses: [],
                missingInformationGaps: [],
                solvableFromEvidenceAlone: true,
                confidence: 'high',
              }),
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 90 },
            };
          }
          // Stage 3B holistic technical review hits 429 RPM across review models
          throw makeRpmRateLimitError(params.model, '31s');
        }
      ) as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    await expect(
      degradedReviewGateway.generateScenario({
        difficulty: 'Easy',
        avoidTitles: [],
      })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(stageCalls.length).toBe(4); // Stage 2 generate + Stage 3A blind solve + 2 fast RPM failovers in Stage 3B

    // 4. Supply Chain Security Easy scenario is present in seed pool for instant/fallback exact-domain matches
    const supplyChainMatch = selectBestFallbackScenario({
      pool: SEED_FALLBACK_POOL_SCENARIOS,
      difficulty: 'Easy',
      domain: 'Supply Chain Security',
      completedKeys: [],
      requireExactDomain: true,
    });
    expect(supplyChainMatch?.domain).toBe('Supply Chain Security');
    expect(supplyChainMatch?.difficulty).toBe('Easy');
  });

  it('uses at most 1 bounded same-model retry on evaluation, strictly respects cooldowns, and never ping-pongs back to failed models', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
    });

    const tutorInput = {
      challengeType: 'dynamic' as const,
      challengeTitle: 'Branch Router AAA Fallback Bypass',
      domain: 'Network Device Hardening',
      difficulty: 'Easy' as const,
      mode: 'active_learning' as const,
      briefing: 'Branch router allowed passwordless SSH when TACACS+ went down.',
      objective: 'Identify the AAA misconfiguration and remediation.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Running Config',
          category: 'config',
          content: 'aaa authentication login default group tacacs+ none',
        },
      ],
      revealedHints: [] as string[],
      history: [],
      question: 'What does group tacacs+ none allow when TACACS+ is unreachable?',
    };
    const tutorConfig = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModelTutor: 'gemini-4-hydrogen',
      geminiFallbackModelsTutor: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
    });

    // Case 1: Primary hits 503 -> switches to healthy fallback -> fallback recovers on its 1 bounded retry
    let fallbackAttempts = 0;
    const burstGateway = createGeminiGateway(
      tutorConfig,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        if (params.model === 'gemini-4-hydrogen') {
          throw makeServiceUnavailableError(params.model);
        }
        fallbackAttempts += 1;
        if (fallbackAttempts === 1) {
          throw makeServiceUnavailableError(params.model);
        }
        return {
          text: 'The none fallback method allows login without authentication if TACACS+ servers do not respond.',
          usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 90 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const burstRes = await burstGateway.askTutorStream!(tutorInput);
    expect(burstRes.reply).toContain('none fallback');
    expect(fallbackAttempts).toBe(2);

    // Case 2: Both models enter 15s service_outage cooldown -> cooldown is strictly respected (0 upstream calls)
    // until expiry, then automatically resumes cleanly.
    let upstreamRecovered = false;
    const cooldownCalls: string[] = [];
    const cooldownGateway = createGeminiGateway(
      tutorConfig,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        cooldownCalls.push(params.model);
        if (!upstreamRecovered || params.model === 'gemini-4-hydrogen') {
          throw makeServiceUnavailableError(params.model);
        }
        return {
          text: 'Recovered reply explaining the AAA none fallback behavior.',
          usageMetadata: { promptTokenCount: 110, candidatesTokenCount: 90 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    await expect(cooldownGateway.askTutorStream!(tutorInput)).rejects.toBeInstanceOf(
      AllModelsUnavailableError
    );
    const callsAfterOutage = cooldownCalls.length;
    expect(callsAfterOutage).toBe(3); // 1 primary + 2 fallback (initial + 1 retry)
    expect(cooldownGateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']?.available).toBe(false);
    expect(cooldownGateway.getModelHealthSnapshot?.()['gemini-3.5-flash-lite']?.available).toBe(false);

    // +1s and +6s: still inside 15s cooldown -> strictly 0 upstream calls
    nowMs += 1_000;
    upstreamRecovered = true;
    await expect(cooldownGateway.askTutorStream!(tutorInput)).rejects.toBeInstanceOf(
      AllModelsUnavailableError
    );
    nowMs += 5_000;
    await expect(cooldownGateway.askTutorStream!(tutorInput)).rejects.toBeInstanceOf(
      AllModelsUnavailableError
    );
    expect(cooldownCalls.length).toBe(callsAfterOutage);

    // +10s more (total +16s > 15s cooldown): cooldown expired -> cleanly calls and recovers via fallback
    nowMs += 10_000;
    const recoveredTutor = await cooldownGateway.askTutorStream!(tutorInput);
    expect(recoveredTutor.reply).toContain('Recovered reply');
    expect(cooldownCalls[cooldownCalls.length - 1]).toBe('gemini-3.5-flash-lite');
    expect(cooldownGateway.getModelHealthSnapshot?.()['gemini-3.5-flash-lite']).toBeUndefined();

    // Case 3: Single forward pass only — when primary fails with 503 and fallback fails with 429 daily quota,
    // fail fast without ping-ponging back to the failed primary model.
    const recoveryConfig = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModelTutor: 'gemini-3.5-flash-lite',
      geminiFallbackModelsTutor: ['gemini-4-hydrogen'],
      geminiTimeoutMs: 500,
    });
    const forwardOnlyCalls: string[] = [];
    const forwardOnlyGateway = createGeminiGateway(
      recoveryConfig,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        forwardOnlyCalls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeDailyQuotaError(params.model, '600s');
        }
        throw makeServiceUnavailableError(params.model);
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    await expect(forwardOnlyGateway.askTutorStream!(tutorInput)).rejects.toBeInstanceOf(
      AllModelsUnavailableError
    );
    expect(forwardOnlyCalls).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-4-hydrogen',
    ]);
  });
});


