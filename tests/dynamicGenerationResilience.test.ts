import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import {
  normalizeScenarioKey,
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
} from '../server/fallbackPool';
import {
  classifyGeminiError,
  computeBackoffDelayMs,
  createGeminiGateway,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  type GeminiGateway,
  GeminiValidationError,
  GlobalBudgetExceededError,
  MissingApiKeyError,
  parseGeminiJson,
  redactSensitiveData,
  TimeoutError,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  DETERMINISTIC_REFERENCE_SCENARIOS,
  validateScenarioQuality,
} from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  withRawSelectionTasks,
  withSelectionTasks,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function makeDailyQuotaError(): Error {
  const err = new Error(
    JSON.stringify({
      error: {
        code: 429,
        message:
          'You exceeded your current quota, please check your plan and billing details. Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-2.5-flash. Please retry in 12h46m29s.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                quotaDimensions: { location: 'global', model: 'gemini-2.5-flash' },
                quotaValue: '20',
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '45989s',
          },
        ],
      },
    })
  ) as Error & { status?: number };
  err.status = 429;
  return err;
}

function makeRpmRateLimitError(): Error {
  const err = new Error(
    JSON.stringify({
      error: {
        code: 429,
        message:
          'Resource exhausted: GenerateRequestsPerMinutePerProjectPerModel-FreeTier exceeded.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
                quotaDimensions: { location: 'global', model: 'gemini-2.5-flash' },
                quotaValue: '5',
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '2s',
          },
        ],
      },
    })
  ) as Error & { status?: number };
  err.status = 429;
  return err;
}

function makeTokenLimitError(): Error {
  const err = new Error(
    JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded for GenerateContentInputTokensPerModelPerMinute.',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
            violations: [
              {
                quotaMetric:
                  'generativelanguage.googleapis.com/generate_content_free_tier_input_token_count',
                quotaId: 'GenerateContentInputTokensPerModelPerMinute-FreeTier',
                quotaDimensions: { location: 'global', model: 'gemini-2.5-flash' },
                quotaValue: '250000',
              },
            ],
          },
          {
            '@type': 'type.googleapis.com/google.rpc.RetryInfo',
            retryDelay: '4s',
          },
        ],
      },
    })
  ) as Error & { status?: number };
  err.status = 429;
  return err;
}

function makeValidLiveScenarioJson(title: string) {
  const ref = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
  return JSON.stringify(
    withRawSelectionTasks(
      {
        incidentId: 'INC-LIVE-901',
        environment: ref.environment,
        severity: ref.severity,
        title,
        domain: ref.domain,
        briefing: ref.briefing,
        objective: ref.objective,
        evidence: ref.evidence,
        hints: ref.hints,
        expectedAnswer: ref.expectedAnswer,
        evaluationCriteria: ref.evaluationCriteria,
        rubric: ref.rubric,
        explanation: ref.explanation,
        stepByStepExplanation: ['Step 1: Inspect ev-1 AAA fallback', 'Step 2: Correlate ev-2 syslog'],
        keyEvidenceSupportingSolution: ['ev-1: group tacacs+ none', 'ev-2: method: none login'],
        cybersecurityConcepts: ['AAA Fail-Open'],
        defensiveRecommendations: ['Replace none with local break-glass secret'],
      },
      'Easy'
    )
  );
}

describe('Dynamic Challenge generation resilience, classification, backoff, fallback pool & quota safety (mocked Gemini)', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function mkTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-resilience-'));
    tempDirs.push(dir);
    return dir;
  }

  it('accurately distinguishes provider daily quota, RPM limit, token limit, app quota, auth failure, and service outage', () => {
    const daily = classifyGeminiError(makeDailyQuotaError());
    expect(daily.category).toBe('provider_daily_quota');
    expect(daily.retryable).toBe(false);
    expect(daily.quotaId).toBe('GenerateRequestsPerDayPerProjectPerModel-FreeTier');
    expect(daily.quotaLimit).toBe('20');
    expect(daily.quotaModel).toBe('gemini-2.5-flash');
    expect(daily.retryAfterSeconds).toBe(45989);
    expect(daily.publicMessage).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);

    const rpm = classifyGeminiError(makeRpmRateLimitError());
    expect(rpm.category).toBe('provider_rpm_limit');
    expect(rpm.retryable).toBe(true);
    expect(rpm.retryAfterSeconds).toBe(2);
    expect(rpm.publicMessage).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);

    const tokenLimit = classifyGeminiError(makeTokenLimitError());
    expect(tokenLimit.category).toBe('provider_token_limit');
    expect(tokenLimit.retryable).toBe(true);
    expect(tokenLimit.publicMessage).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);

    const appQuota = classifyGeminiError(new GlobalBudgetExceededError());
    expect(appQuota.category).toBe('app_quota');
    expect(appQuota.retryable).toBe(false);

    const missingAuth = classifyGeminiError(new MissingApiKeyError());
    expect(missingAuth.category).toBe('auth_error');
    expect(missingAuth.status).toBe(503);
    expect(missingAuth.retryable).toBe(false);
    expect(missingAuth.publicMessage).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);

    const badKey = Object.assign(new Error('API_KEY_INVALID: key=AIzaSySecret1234567890123456789012345'), {
      status: 401,
    });
    const authErr = classifyGeminiError(badKey, ['AIzaSySecret1234567890123456789012345']);
    expect(authErr.category).toBe('auth_error');
    expect(authErr.message).not.toContain('AIzaSySecret');
    expect(authErr.publicMessage).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);

    const outage = classifyGeminiError(
      Object.assign(new Error('503 UNAVAILABLE: model overloaded'), { status: 503 })
    );
    expect(outage.category).toBe('service_outage');
    expect(outage.retryable).toBe(true);
    expect(outage.isTimeout).toBe(false);

    const timeout = classifyGeminiError(new TimeoutError());
    expect(timeout.category).toBe('service_outage');
    expect(timeout.status).toBe(504);
    expect(timeout.isTimeout).toBe(true);
  });

  it('redacts API keys, Bearer tokens, and query secrets from log strings', () => {
    const raw =
      'Request failed with key=AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz12345 and Authorization: Bearer eyJhbGciOi.secret.token api_key=my-secret';
    const cleaned = redactSensitiveData(raw, ['my-secret']);
    expect(cleaned).not.toContain('AIzaSy');
    expect(cleaned).not.toContain('eyJhbGciOi');
    expect(cleaned).not.toContain('my-secret');
    expect(cleaned).toContain('[REDACTED]');
  });

  it('retries transient RPM rate limits with bounded exponential backoff + jitter and does NOT retry exhausted daily quotas', async () => {
    const delay1 = computeBackoffDelayMs(1, { baseMs: 100, maxMs: 500, randomFn: () => 0.5 });
    const delay2 = computeBackoffDelayMs(2, { baseMs: 100, maxMs: 500, randomFn: () => 1.0 });
    expect(delay1).toBeGreaterThanOrEqual(50);
    expect(delay1).toBeLessThanOrEqual(500);
    expect(delay2).toBeLessThanOrEqual(500);

    const config = loadServerConfig({
      geminiApiKey: 'AIzaSyFakeTestKey123456789012345678901234',
      geminiFallbackModels: [],
      geminiTimeoutMs: 2500,
      aiReviewMode: 'off',
    });

    // 1) Daily quota exhaustion must execute strictly ONCE (0 retries)
    let dailyCalls = 0;
    const dailyMockGenerate = (async () => {
      dailyCalls += 1;
      throw makeDailyQuotaError();
    }) as never;

    const dailyLogger = new StructuredLogger();
    const errorSpy = vi.spyOn(dailyLogger, 'error').mockImplementation(() => {});
    const dailyGateway = createGeminiGateway(
      config,
      dailyLogger,
      new MetricsRegistry(),
      dailyMockGenerate
    );

    await expect(
      dailyGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toThrow();
    expect(dailyCalls).toBe(1);
    expect(errorSpy).toHaveBeenCalledWith(
      'gemini_generate_failed',
      expect.objectContaining({
        category: 'provider_daily_quota',
        quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
        retryable: false,
      })
    );
    // Ensure API key never appears in logged metadata
    const loggedJson = JSON.stringify(errorSpy.mock.calls);
    expect(loggedJson).not.toContain('AIzaSyFakeTestKey');

    // 2) Transient RPM 429 retries and recovers on attempt 2
    let rpmCalls = 0;
    const rpmMockGenerate = (async () => {
      rpmCalls += 1;
      if (rpmCalls === 1) {
        throw makeRpmRateLimitError();
      }
      return {
        text: makeValidLiveScenarioJson('Recovered After Transient RPM Backoff'),
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 210 },
      };
    }) as never;

    const rpmLogger = new StructuredLogger();
    const warnSpy = vi.spyOn(rpmLogger, 'warn').mockImplementation(() => {});
    const rpmGateway = createGeminiGateway(
      config,
      rpmLogger,
      new MetricsRegistry(),
      rpmMockGenerate
    );

    const recovered = await rpmGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(rpmCalls).toBe(2);
    expect(recovered.title).toBe('Recovered After Transient RPM Backoff');
    expect(warnSpy).toHaveBeenCalledWith(
      'gemini_transient_retry',
      expect.objectContaining({
        category: 'provider_rpm_limit',
      })
    );
  });

  it('validates every seed fallback pool scenario against strict difficulty quality standards', () => {
    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBeGreaterThanOrEqual(8);
    for (const scenario of SEED_FALLBACK_POOL_SCENARIOS) {
      const qc = validateScenarioQuality(scenario, { enforceDifficultyArtifactBounds: true });
      expect(qc.valid, `Scenario "${scenario.title}" failed QC: ${qc.errors.join('; ')}`).toBe(true);
    }
  });

  it('automatically serves validated fallback scenarios on provider daily quota exhaustion, persists live scenarios, and avoids completed challenges', async () => {
    const dir = mkTempDir();
    const config = loadServerConfig({
      dataDir: dir,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
      rateLimitGenPerMin: 30,
      fallbackChallengePoolEnabled: true,
    });
    const store = new LocalAtomicStore(config);

    let failWithDailyQuota = false;
    const fakeGemini: GeminiGateway = {
      async generateScenario({ difficulty }) {
        if (failWithDailyQuota) {
          throw makeDailyQuotaError();
        }
        const ref = DETERMINISTIC_REFERENCE_SCENARIOS[difficulty];
        return {
          ...ref,
          title: 'Live Validated BGP Hijack Cached Into Pool',
          domain: 'Routing Security and BGP',
          investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
          gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
          tokensUsed: 320,
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      enableFrontendMiddleware: false,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(async (tok) => {
        if (tok === 'user-tok') {
          return { uid: 'uid-pool-1', email: 'player@example.com', name: 'Player', emailVerified: true };
        }
        throw new Error('Unauthorized');
      }, store),
    });

    // 1) First call succeeds live and persists into fallback pool
    const liveRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-tok')
      .send({ difficulty: 'Easy' });
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.servedFromFallbackPool).toBe(false);
    expect(liveRes.body.title).toBe('Live Validated BGP Hijack Cached Into Pool');

    // Mark that live scenario completed by solving it deterministically
    const solveLive = await request(app)
      .post(`/api/dynamic-challenges/${liveRes.body.sessionId}/submit`)
      .set('Authorization', 'Bearer user-tok')
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(solveLive.status).toBe(200);
    expect(solveLive.body.correct).toBe(true);

    // 2) Now upstream hits provider daily quota exhaustion -> auto-fallback serves an UNCOMPLETED scenario
    failWithDailyQuota = true;
    const fb1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-tok')
      .send({ difficulty: 'Easy' });
    expect(fb1.status).toBe(200);
    expect(fb1.body.servedFromFallbackPool).toBe(true);
    expect(fb1.body.title).not.toBe('Live Validated BGP Hijack Cached Into Pool');

    // Mark fb1 completed via give-up
    const giveUpFb1 = await request(app)
      .post(`/api/dynamic-challenges/${fb1.body.sessionId}/give-up`)
      .set('Authorization', 'Bearer user-tok');
    expect(giveUpFb1.status).toBe(200);

    // 3) Next fallback generation avoids both completed scenarios and serves a 3rd distinct Easy scenario
    const fb2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-tok')
      .send({ difficulty: 'Easy' });
    expect(fb2.status).toBe(200);
    expect(fb2.body.servedFromFallbackPool).toBe(true);
    expect(fb2.body.title).not.toBe('Live Validated BGP Hijack Cached Into Pool');
    expect(fb2.body.title).not.toBe(fb1.body.title);

    // Selector unit check: prefers uncompleted matching domain first
    const pool = await store.getValidatedPoolScenarios('Easy');
    const selected = selectBestFallbackScenario({
      pool,
      difficulty: 'Easy',
      domain: 'Firewall and ACL Security',
      completedKeys: [
        normalizeScenarioKey('Easy', DETERMINISTIC_REFERENCE_SCENARIOS.Easy.title),
      ],
    });
    expect(selected?.domain).toBe('Firewall and ACL Security');
  });

  it('prevents duplicate concurrent generation requests and preserves user quota & scorecards when generation fails', async () => {
    const dir = mkTempDir();
    const config = loadServerConfig({
      dataDir: dir,
      quotaFreeDaily: 3,
      quotaFreeMonthly: 10,
      rateLimitGenPerMin: 20,
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);

    let mode: 'slow_ok' | 'daily_quota_fail' = 'slow_ok';
    let generateInvocations = 0;

    const fakeGemini: GeminiGateway = {
      async generateScenario({ difficulty }) {
        generateInvocations += 1;
        if (mode === 'slow_ok') {
          await new Promise((r) => setTimeout(r, 120));
          return {
            ...withSelectionTasks(DETERMINISTIC_REFERENCE_SCENARIOS[difficulty], difficulty),
            tokensUsed: 250,
          };
        }
        throw makeDailyQuotaError();
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      enableFrontendMiddleware: false,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(async () => ({
        uid: 'uid-dedupe-1',
        email: 'dedupe@example.com',
        name: 'Dedupe Tester',
        emailVerified: true,
      }), store),
    });

    // 1) Fire two concurrent requests from the same user -> one succeeds (200), duplicate is blocked (409)
    const [r1, r2] = await Promise.all([
      request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok')
        .send({ difficulty: 'Easy' }),
      request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer tok')
        .send({ difficulty: 'Easy' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(generateInvocations).toBe(1);

    const entAfterSingle = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer tok');
    expect(entAfterSingle.body.dailyUsed).toBe(1);

    // 2) Now force generation failure with fallback disabled -> customer-safe message, quota NOT deducted, scorecard unchanged
    mode = 'daily_quota_fail';
    const failRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer tok')
      .send({ difficulty: 'Easy' });
    expect(failRes.status).toBe(503);
    expect(failRes.body.error).toBe(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);
    expect(failRes.body.errorCode).toBe('provider_daily_quota');
    expect(failRes.body.error).not.toMatch(/gemini|quota|429|resource_exhausted/i);

    const entAfterFailure = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer tok');
    expect(entAfterFailure.body.dailyUsed).toBe(1);

    const statsAfterFailure = await request(app)
      .get('/api/dynamic-challenges/stats')
      .set('Authorization', 'Bearer tok');
    expect(statsAfterFailure.status).toBe(200);
    expect(statsAfterFailure.body.challengesAttempted).toBe(0);
    expect(statsAfterFailure.body.challengesSolved).toBe(0);
    expect(statsAfterFailure.body.totalPoints).toBe(0);
  });

  it('repairs recoverable Gemini JSON syntax defects (BGP regex escapes, raw newlines, unescaped inner quotes, trailing commas) while still rejecting truncated or broken JSON', () => {
    const rawBgpMalformed = [
      'Here is the generated BGP scenario:',
      '```json',
      '{',
      '  "title": "BGP Route Leak via Unfiltered AS-Path Regex",',
      '  "domain": "Routing Security and BGP",',
      '  "evidence": [',
      '    {',
      '      "id": "ev-1",',
      '      "content": "router bgp 65001',
      ' neighbor 198.51.100.2 description "Upstream Transit Peer"',
      ' ip as-path access-list 10 permit ^65002_\\d+\\.$",',
      '    },',
      '  ],',
      '}',
      '```',
      'Note: {trailing prose brace should be ignored}',
    ].join('\n');

    const parsed = parseGeminiJson(rawBgpMalformed, 50_000);
    expect(parsed.title).toBe('BGP Route Leak via Unfiltered AS-Path Regex');
    expect(parsed.domain).toBe('Routing Security and BGP');
    const evidence = parsed.evidence as Array<{ id: string; content: string }>;
    expect(evidence).toHaveLength(1);
    expect(evidence[0].content).toContain('description "Upstream Transit Peer"');
    expect(evidence[0].content).toContain('permit ^65002_\\d+\\.$');
    expect(evidence[0].content.split('\n')).toHaveLength(3);

    // Truly broken or truncated JSON must still throw GeminiValidationError
    expect(() => parseGeminiJson('{bad json:::', 50_000)).toThrow(GeminiValidationError);
    expect(() =>
      parseGeminiJson('{"title":"Partial","evidence":[{"id":"ev-1"', 50_000)
    ).toThrow(GeminiValidationError);
  });

  it('fails over to fallback Gemini model when primary returns malformed JSON repeatedly with sufficient deadline budget', async () => {
    const dataDir = mkTempDir();
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-4-hydrogen',
      geminiFallbackModels: ['gemini-3.5-flash-lite'],
      geminiTimeoutMs: 6_000,
      generationDeadlineMs: 30_000,
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const modelsCalled: string[] = [];
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      vi.fn(async (params: { model: string }) => {
        modelsCalled.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          return {
            text: '{malformed json output from primary',
            usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 80 },
          };
        }
        return {
          text: JSON.stringify(withRawSelectionTasks(easyRef, 'Easy')),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 250 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const generated = await gateway.generateScenario({
      difficulty: 'Easy',
      avoidTitles: [],
    });
    expect(generated.title).toBe(easyRef.title);
    expect(modelsCalled).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('recovers via unseen validated pool fallback on malformed JSON validation errors under Generate New Challenge flow without logging ERROR', async () => {
    const dataDir = mkTempDir();
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      validatedPoolInstantServe: false,
      fallbackChallengePoolEnabled: true,
      poolAutoReplenishEnabled: false,
      quotaFreeDaily: 10,
      rateLimitGenPerMin: 50,
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const errorSpy = vi.spyOn(logger, 'error');

    const { app } = await createApp({
      config,
      store,
      logger,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(async (token) => {
        if (token === 'valid-res-token') {
          return {
            uid: 'uid-resilience-op',
            email: 'res@example.com',
            emailVerified: true,
            name: 'Resilience Operator',
          };
        }
        throw new Error('Unauthorized');
      }, store),
      enableFrontendMiddleware: false,
      gemini: {
        generateScenario: async () => {
          throw new GeminiValidationError('Model response was malformed JSON.');
        },
        askTutorStream: async () => {
          throw new Error('Not used');
        },
      },
    });

    const res = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-res-token')
      .send({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        preferValidatedPool: true,
      });

    expect(res.status).toBe(200);
    expect(res.body.difficulty).toBe('Easy');
    expect(res.body.domain).toBe('Routing Security and BGP');
    expect(res.body.servedFromFallbackPool).toBe(true);
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
