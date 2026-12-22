import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import {
  AllModelsUnavailableError,
  buildCompatibleModelConfig,
  createGeminiGateway,
  GenerationDeadlineExceededError,
  supportsLowThinking,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { DETERMINISTIC_REFERENCE_SCENARIOS, validateScenarioQuality } from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import { withRawSelectionTasks } from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-fallback-matrix-'));
}

const matrixTokenVerifier = async (token: string) => {
  if (token === 'matrix-valid-token') {
    return {
      uid: 'matrix-user-1',
      email: 'matrix@example.com',
      emailVerified: true,
      name: 'Matrix Operator',
    };
  }
  throw new Error('Unauthorized');
};

function makeServiceUnavailableError(model: string, retryDelay?: string): Error & { status: number } {
  const details = retryDelay
    ? [
        {
          '@type': 'type.googleapis.com/google.rpc.RetryInfo',
          retryDelay,
        },
      ]
    : [];
  const payload = {
    error: {
      code: 503,
      message: `The model ${model} is temporarily experiencing high demand.`,
      status: 'UNAVAILABLE',
      ...(details.length > 0 ? { details } : {}),
    },
  };
  const err = new Error(`got status: 503 Service Unavailable. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 503;
  return err;
}

function makeModelNotFoundError(model: string): Error & { status: number } {
  const payload = {
    error: {
      code: 404,
      message: `models/${model} is not found for API version v1beta, or is not supported for generateContent.`,
      status: 'NOT_FOUND',
    },
  };
  const err = new Error(`got status: 404 Not Found. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 404;
  return err;
}

function makeAuthError(): Error & { status: number } {
  const payload = {
    error: {
      code: 400,
      message: 'API key not valid. Please pass a valid API key.',
      status: 'INVALID_ARGUMENT',
      details: [{ reason: 'API_KEY_INVALID' }],
    },
  };
  const err = new Error(`got status: 400 Bad Request. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 400;
  return err;
}

function makeModelDailyQuotaError(model: string, retryDelay = '600s'): Error & { status: number } {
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

function makeProjectWideQuotaError(retryDelay = '900s'): Error & { status: number } {
  const payload = {
    error: {
      code: 429,
      message: 'Project quota exceeded across all models.',
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests',
              quotaId: 'GenerateRequestsPerDayPerProject-FreeTier',
              quotaDimensions: { location: 'global' },
              quotaValue: '100',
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

describe('Gemini Fallback Reliability Matrix (All 10 Failure Scenarios)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('0. builds strictly compatible per-model parameters for primary (gemini-4-hydrogen) and fallback (gemini-3.5-flash-lite)', () => {
    expect(supportsLowThinking('gemini-4-hydrogen')).toBe(true);
    expect(supportsLowThinking('gemini-3.5-flash-lite')).toBe(false);

    const schema = { type: 'OBJECT', properties: { title: { type: 'STRING' } } };
    const primaryCfg = buildCompatibleModelConfig('gemini-4-hydrogen', {
      systemInstruction: 'sys',
      temperature: 0.4,
      responseSchema: schema,
    });
    expect(primaryCfg.temperature).toBeUndefined();
    expect(primaryCfg.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(primaryCfg.responseMimeType).toBe('application/json');
    expect(primaryCfg.responseSchema).toBe(schema);

    const fallbackCfg = buildCompatibleModelConfig('gemini-3.5-flash-lite', {
      systemInstruction: 'sys',
      temperature: 0.4,
      responseSchema: schema,
    });
    expect(fallbackCfg.temperature).toBe(0.4);
    expect(fallbackCfg.thinkingConfig).toBeUndefined();
    expect(fallbackCfg.responseMimeType).toBe('application/json');
    expect(fallbackCfg.responseSchema).toBe(schema);
  });

  it('1. Primary model unavailable (503), fallback healthy -> single failover with compatible config and full deterministic validation', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });

    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const observedCalls: Array<{ model: string; config: Record<string, unknown> }> = [];
    const sdkMock = vi.fn(async (params: { model: string; config: Record<string, unknown> }) => {
      observedCalls.push({ model: params.model, config: params.config });
      if (params.model === 'gemini-4-hydrogen') {
        throw makeServiceUnavailableError(params.model);
      }
      return {
        text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 300 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const scenario = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(scenario.title).toBe(easyRef.title);
    expect(observedCalls.map((c) => c.model)).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
    // Primary used gemini-4 compatible params (no temperature, LOW thinking); fallback used flash-lite compatible params (temperature, no thinkingConfig)
    expect(observedCalls[0].config.temperature).toBeUndefined();
    expect(observedCalls[0].config.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(observedCalls[1].config.temperature).toBeTypeOf('number');
    expect(observedCalls[1].config.thinkingConfig).toBeUndefined();
    expect(observedCalls[1].config.responseMimeType).toBe('application/json');
    // Deterministic quality validation remains intact
    const qc = validateScenarioQuality({ ...scenario, difficulty: 'Easy' });
    expect(qc.valid).toBe(true);
  });

  it('2. Primary model timeout -> switches immediately to healthy fallback and cools down primary', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 120,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });

    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const calls: string[] = [];
    const sdkMock = vi.fn(async (params: { model: string; config?: { abortSignal?: AbortSignal } }) => {
      calls.push(params.model);
      if (params.model === 'gemini-4-hydrogen') {
        await new Promise<void>((_, reject) => {
          const signal = params.config?.abortSignal;
          const onAbort = () => {
            const abortErr = new Error('The operation was aborted.');
            abortErr.name = 'AbortError';
            reject(abortErr);
          };
          if (signal?.aborted) {
            onAbort();
            return;
          }
          signal?.addEventListener('abort', onAbort, { once: true });
        });
      }
      return {
        text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 250 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const scenario = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(scenario.title).toBe(easyRef.title);
    expect(calls).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    expect(gateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']?.available).toBe(false);
    expect(gateway.getModelHealthSnapshot?.()['gemini-4-hydrogen']?.reason).toBe('service_outage');
  });

  it('3. Both models unavailable (503) -> at most 1 bounded retry on fallback, serves unseen exact-match validated pool or refunds quota cleanly', async () => {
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

    const store = new LocalAtomicStore(config);
    const calls: string[] = [];
    const sdkMock = vi.fn(async (params: { model: string }) => {
      calls.push(params.model);
      throw makeServiceUnavailableError(params.model);
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(matrixTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer matrix-valid-token')
      .send({ difficulty: 'Easy', domain: 'Routing Security and BGP' });

    expect(res.status).toBe(200);
    expect(res.body.servedFromFallbackPool).toBe(true);
    expect(res.body.difficulty).toBe('Easy');
    expect(res.body.domain).toBe('Routing Security and BGP');
    expect(calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('4. Unsupported model configuration (404) & auth error (400 API_KEY_INVALID) -> zero same-model retries, 1h cooldown on 404, zero failover on auth error', async () => {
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
      maxScenarioQcAttempts: 1,
    });
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    // 4A: Primary returns 404 NOT_FOUND -> 0 retries on primary, 1h cooldown, immediate switch to healthy fallback
    const calls404: string[] = [];
    const gateway404 = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        calls404.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeModelNotFoundError(params.model);
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 220 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const recovered = await gateway404.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(recovered.title).toBe(easyRef.title);
    expect(calls404).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    const health404 = gateway404.getModelHealthSnapshot?.()['gemini-4-hydrogen'];
    expect(health404?.available).toBe(false);
    expect(health404?.reason).toBe('configuration_error');
    expect(health404?.cooldownRemainingMs).toBeGreaterThanOrEqual(3_599_000);

    // 4B: Auth error (API_KEY_INVALID) -> 0 retries and 0 fallback calls (permanent credential failure)
    const callsAuth: string[] = [];
    const gatewayAuth = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        callsAuth.push(params.model);
        throw makeAuthError();
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    await expect(
      gatewayAuth.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toThrow(/API key not valid/i);
    expect(callsAuth).toEqual(['gemini-4-hydrogen']);
  });

  it('5. Provider quota exhaustion (429) -> model-scoped fails over immediately respecting Retry-After; project-wide stops without wasting fallback call', async () => {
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
      maxScenarioQcAttempts: 1,
    });
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    // 5A: Model-scoped daily quota -> 0 same-model retries, respects Retry-After (capped at 15m), switches to fallback
    const modelScopedCalls: string[] = [];
    const modelScopedGateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        modelScopedCalls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeModelDailyQuotaError(params.model, '420s');
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 200 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    const res5A = await modelScopedGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(res5A.title).toBe(easyRef.title);
    expect(modelScopedCalls).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    const primaryHealth = modelScopedGateway.getModelHealthSnapshot?.()['gemini-4-hydrogen'];
    expect(primaryHealth?.reason).toBe('provider_daily_quota');
    expect(primaryHealth?.cooldownRemainingMs).toBe(420_000);

    // 5B: Project-wide daily quota -> stops immediately with 0 fallback calls
    const projectCalls: string[] = [];
    const projectGateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        projectCalls.push(params.model);
        throw makeProjectWideQuotaError('900s');
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    await expect(
      projectGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(projectCalls).toEqual(['gemini-4-hydrogen']);
  });

  it('6. Invalid JSON from fallback model -> at most 1 bounded same-model retry, never bypasses validation, refunds quota if unrecoverable', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
      fallbackChallengePoolEnabled: false,
    });

    const store = new LocalAtomicStore(config);
    const calls: string[] = [];
    const sdkMock = vi.fn(async (params: { model: string }) => {
      calls.push(params.model);
      if (params.model === 'gemini-4-hydrogen') {
        throw makeModelDailyQuotaError(params.model, '600s');
      }
      return {
        text: '{"title": "Broken JSON without closing brace',
        usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 40 },
      };
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(matrixTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer matrix-valid-token')
      .send({ difficulty: 'Easy' });

    expect(res.status).toBe(502);
    // 1 primary (429 daily quota) + 2 fallback (initial invalid JSON + 1 bounded retry)
    expect(calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
    // Quota refunded and zero abuse count
    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer matrix-valid-token');
    expect(entRes.status).toBe(200);
    expect(entRes.body.dailyUsed).toBe(0);
    const rawQuota = await store.getUsageQuota('user:matrix-user-1');
    expect(rawQuota.dailyCount).toBe(0);
    expect(rawQuota.dailyFailedCount ?? 0).toBe(0);
  });

  it('7. Fallback model output truncation (MAX_TOKENS) -> at most 1 bounded retry, rejects truncated scenario without bypassing quality checks', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 500,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
      fallbackChallengePoolEnabled: false,
    });

    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const calls: string[] = [];
    let fallbackCallCount = 0;

    // 7A: Truncated on attempt 1, valid on bounded retry attempt 2 -> succeeds cleanly
    const recoveringGateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        calls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeServiceUnavailableError(params.model);
        }
        fallbackCallCount += 1;
        if (fallbackCallCount === 1) {
          return {
            text: '{"title":"Truncated output',
            candidates: [{ finishReason: 'MAX_TOKENS' }],
            usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 4096 },
          };
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 300 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const recovered = await recoveringGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(recovered.title).toBe(easyRef.title);
    expect(calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);

    // 7B: Truncated on both attempts -> fails cleanly after 1 bounded retry (never returns truncated output)
    const hardTruncateCalls: string[] = [];
    const truncatingGateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        hardTruncateCalls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeServiceUnavailableError(params.model);
        }
        return {
          text: '{"title":"Still truncated',
          candidates: [{ finishReason: 'MAX_TOKENS' }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 4096 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    await expect(
      truncatingGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toThrow(/truncated|MAX_TOKENS|invalid/i);
    expect(hardTruncateCalls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('8. Insufficient remaining deadline -> refuses doomed fallback switch and aborts cleanly under shared deadline', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 5_000,
      generationDeadlineMs: 4_000,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });

    const calls: string[] = [];
    const sdkMock = vi.fn(async (params: { model: string }) => {
      calls.push(params.model);
      // Simulate primary spending 3,600ms of the 4,000ms total deadline before failing with 503
      nowMs += 3_600;
      throw makeServiceUnavailableError(params.model);
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    // Remaining budget is only 400ms (< 2000ms minimum needed for a fallback attempt) -> must NOT launch doomed fallback call
    await expect(
      gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(GenerationDeadlineExceededError);
    expect(calls).toEqual(['gemini-4-hydrogen']);
  });

  it('9. Both models in cooldown -> strictly 0 upstream API calls while active, reports accurate retryAfterSeconds, recovers after expiry', async () => {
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
      maxScenarioQcAttempts: 1,
    });

    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    let healthyNow = false;
    const calls: string[] = [];
    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      vi.fn(async (params: { model: string }) => {
        calls.push(params.model);
        if (!healthyNow) {
          throw makeServiceUnavailableError(params.model, '20s');
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 250 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3],
      undefined,
      { nowFn: () => nowMs }
    );

    // First attempt exhausts both models and puts both into 20s cooldown (from provider Retry-After).
    // Because provider Retry-After (20s) exceeds the bounded backoff window, no doomed retry is wasted.
    await expect(
      gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);

    // Advance 10s (still 10s left on cooldown): strictly 0 upstream API calls allowed
    nowMs += 10_000;
    healthyNow = true;
    let cooldownErr: unknown;
    try {
      await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    } catch (err) {
      cooldownErr = err;
    }
    expect(cooldownErr).toBeInstanceOf(AllModelsUnavailableError);
    expect((cooldownErr as AllModelsUnavailableError).retryAfterSeconds).toBe(10);
    expect(calls.length).toBe(2);

    // Advance 11s more (total 21s > 20s cooldown): automatically resumes and succeeds
    nowMs += 11_000;
    const recovered = await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(recovered.title).toBe(easyRef.title);
    expect(calls.length).toBe(3);
    expect(calls[2]).toBe('gemini-4-hydrogen');
  });

  it('10. Empty validated challenge pool (or exhausted unseen exact-domain bucket) -> zero domain drift, zero duplicates, quota refunded, zero abuse penalty', async () => {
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
    });

    const store = new LocalAtomicStore(config);
    const sdkMock = vi.fn(async (params: { model: string }) => {
      throw makeServiceUnavailableError(params.model);
    });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const { app } = await createApp({
      config,
      store,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(matrixTokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    // Request a domain that has 1 seeded Easy scenario in the fallback pool:
    // First call serves the unseen exact-match validated scenario from the pool.
    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer matrix-valid-token')
      .send({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        preferValidatedPool: true,
      });
    expect(first.status).toBe(200);
    expect(first.body.domain).toBe('Routing Security and BGP');
    expect(first.body.difficulty).toBe('Easy');

    // Now request the exact same domain + difficulty again while passing avoidTitles containing the first challenge,
    // simulating an exhausted unseen exact-match pool during live provider outage.
    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer matrix-valid-token')
      .send({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        avoidTitles: [first.body.title],
        forceFresh: true,
      });

    // Must fail cleanly with 503 (never serve a wrong domain/difficulty or duplicate seen challenge)
    expect(second.status).toBe(503);
    expect(second.body.error).toBeTruthy();

    // Verify quota accounting: only the successful first challenge counted, the failed live outage refunded cleanly with 0 abuse penalty
    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer matrix-valid-token');
    expect(entRes.status).toBe(200);
    expect(entRes.body.dailyUsed).toBe(1);
    const rawQuota = await store.getUsageQuota('user:matrix-user-1');
    expect(rawQuota.dailyFailedCount ?? 0).toBe(0);
  });
});
