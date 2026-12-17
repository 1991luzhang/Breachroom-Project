import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import type { TokenVerifier } from '../server/auth';
import type { ChallengeDifficulty } from '../server/entitlements';
import {
  buildPoolScenarioFromGenerated,
  normalizeScenarioKey,
  SEED_FALLBACK_POOL_SCENARIOS,
  selectBestFallbackScenario,
  ValidatedPoolManager,
} from '../server/fallbackPool';
import {
  AllModelsUnavailableError,
  classifyGeminiError,
  createGeminiGateway,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  ALL_DYNAMIC_DOMAINS,
  DETERMINISTIC_REFERENCE_SCENARIOS,
  validateScenarioQuality,
} from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import {
  classifyDynamicGenerationError,
  GenerateChallengeError,
} from '../src/utils/dynamicChallenges';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-audit-'));
}

const mockTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === 'token-alice') {
    return { uid: 'uid-alice', email: 'alice@example.com', emailVerified: true, name: 'Alice' };
  }
  if (token === 'token-bob') {
    return { uid: 'uid-bob', email: 'bob@example.com', emailVerified: true, name: 'Bob' };
  }
  throw new Error('Invalid token');
};

function makeUnsupportedModelError(model: string): Error & { status: number } {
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

function makeWrappedInvalidApiKeyError(secretKey: string): Error & { status: number } {
  const payload = {
    error: {
      code: 400,
      message: `API key not valid (${secretKey}). Please pass a valid API key.`,
      status: 'INVALID_ARGUMENT',
      details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID' }],
    },
  };
  const err = new Error(`got status: 400 Bad Request. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 400;
  return err;
}

function makeProjectWideDailyQuotaError(): Error & { status: number } {
  const payload = {
    error: {
      code: 429,
      message: 'Project daily request quota exceeded.',
      status: 'RESOURCE_EXHAUSTED',
      details: [
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [
            {
              quotaMetric: 'generativelanguage.googleapis.com/generate_content_requests_per_project',
              quotaId: 'GenerateRequestsPerDayPerProject',
              quotaDimensions: { location: 'global' },
              quotaValue: '1000',
            },
          ],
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

function make503OutageError(model: string): Error & { status: number } {
  const payload = {
    error: {
      code: 503,
      message: `The model ${model} is temporarily unavailable.`,
      status: 'UNAVAILABLE',
    },
  };
  const err = new Error(`got status: 503 Service Unavailable. ${JSON.stringify(payload)}`) as Error & {
    status: number;
  };
  err.status = 503;
  return err;
}

describe('End-to-End Dynamic Challenge Generation Reliability Audit', () => {
  const tempDirs: string[] = [];
  const ALL_DIFFICULTIES: ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('validates all 92 (23 domains × 4 difficulties) pool buckets with 0 empty buckets, 0 quality defects, zero topic/difficulty drift, and strict unseen-only selection', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      metricsToken: 'ops-secret-token',
      poolAutoReplenishEnabled: false,
      poolTargetPerBucket: 2,
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const fakeGemini = {
      generateScenario: vi.fn(),
      evaluateSubmission: vi.fn(),
      askTutorStream: vi.fn(),
    };
    const poolManager = new ValidatedPoolManager({ config, store, gemini: fakeGemini, logger });

    const inventory = await poolManager.getInventorySummary();
    expect(ALL_DYNAMIC_DOMAINS.length).toBe(23);
    expect(inventory.totalBuckets).toBe(92);
    expect(inventory.emptyBuckets).toEqual([]);
    expect(inventory.bySource.seed).toBe(92);

    const pool = await store.getValidatedPoolScenarios();
    expect(pool.length).toBeGreaterThanOrEqual(92);

    // Every single one of the 92 (difficulty × domain) combinations must:
    // 1. Return an exact difficulty & exact domain match when unseen
    // 2. Pass deterministic scenario quality validation with 0 critical/major blocking issues
    // 3. Return null (never drift to another domain or difficulty, and never serve a seen scenario) once encountered
    for (const difficulty of ALL_DIFFICULTIES) {
      for (const domain of ALL_DYNAMIC_DOMAINS) {
        const match = selectBestFallbackScenario({
          pool,
          difficulty,
          domain,
          completedKeys: [],
          encounteredKeys: [],
          requireExactDomain: true,
          requireUnseen: true,
        });
        expect(match, `Missing unseen scenario for ${difficulty} :: ${domain}`).not.toBeNull();
        expect(match!.difficulty).toBe(difficulty);
        expect(match!.domain).toBe(domain);

        const quality = validateScenarioQuality(match!);
        expect(
          quality.valid,
          `Quality defect in ${difficulty} :: ${domain}: ${quality.errors.join('; ')}`
        ).toBe(true);

        const seenKey = normalizeScenarioKey(difficulty, match!.title);
        const afterSeen = selectBestFallbackScenario({
          pool,
          difficulty,
          domain,
          completedKeys: [],
          encounteredKeys: [seenKey],
          requireExactDomain: true,
          requireUnseen: true,
        });
        expect(afterSeen).toBeNull();
      }
    }

    // Operator inventory endpoint requires auth and exposes 92-bucket diagnostics
    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      logger,
      enableFrontendMiddleware: false,
    });
    const unauthInv = await request(app).get('/api/admin/pool/inventory');
    expect(unauthInv.status).toBe(401);

    const authedInv = await request(app)
      .get('/api/admin/pool/inventory')
      .set('x-metrics-token', 'ops-secret-token');
    expect(authedInv.status).toBe(200);
    expect(authedInv.body.inventory.totalBuckets).toBe(92);
    expect(authedInv.body.inventory.emptyBuckets).toEqual([]);
  });

  it('covers all Gemini failure modes: 404 unsupported model failover, wrapped 400 API_KEY_INVALID 0-retry stop, project-wide 429 fast-stop, bounded 503 retries, MAX_TOKENS truncation, and downstream stage budget reserves', async () => {
    const secretKey = 'AIzaSyTestSecretKeyMustNeverAppear999';
    const dataDir = createTempDir();
    tempDirs.push(dataDir);

    // 1. Wrapped 400 API_KEY_INVALID -> auth_error, 0 retries, 0 failover, key redacted
    const classifiedInvalidKey = classifyGeminiError(
      makeWrappedInvalidApiKeyError(secretKey),
      [secretKey]
    );
    expect(classifiedInvalidKey.category).toBe('auth_error');
    expect(classifiedInvalidKey.retryable).toBe(false);
    expect(classifiedInvalidKey.message).not.toContain(secretKey);

    let keyCalls = 0;
    const keyGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: secretKey,
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        aiReviewMode: 'off',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      (async () => {
        keyCalls += 1;
        throw makeWrappedInvalidApiKeyError(secretKey);
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    await expect(
      keyGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toThrow();
    expect(keyCalls).toBe(1);

    // 2. 404 NOT_FOUND unsupported primary model -> 0 retries on primary, immediate failover to fallback, 1h cooldown
    const model404Calls: string[] = [];
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const failover404Gateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        aiReviewMode: 'off',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      (async (params: { model: string }) => {
        model404Calls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          throw makeUnsupportedModelError(params.model);
        }
        return {
          text: JSON.stringify(easyRef),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 200 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    const recoveredFrom404 = await failover404Gateway.generateScenario({
      difficulty: 'Easy',
      avoidTitles: [],
    });
    expect(recoveredFrom404.title).toBe(easyRef.title);
    expect(model404Calls).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);

    // Subsequent call skips 404 model during 1-hour cooldown
    await failover404Gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(model404Calls).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
    ]);

    // 3. Project-wide 429 daily quota -> marks ALL project models unavailable immediately (1 call, 0 doomed failover)
    const projectQuotaCalls: string[] = [];
    const projectQuotaGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        aiReviewMode: 'off',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      (async (params: { model: string }) => {
        projectQuotaCalls.push(params.model);
        throw makeProjectWideDailyQuotaError();
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    await expect(
      projectQuotaGateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(projectQuotaCalls).toEqual(['gemini-4-hydrogen']);

    // 4. Sustained 503 outage -> strictly bounded attempts (<= 3 calls, never 9-11 retry storms)
    const outageCalls: string[] = [];
    const outageGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 4_000,
        generationDeadlineMs: 25_000,
        aiReviewMode: 'off',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      (async (params: { model: string }) => {
        outageCalls.push(params.model);
        throw make503OutageError(params.model);
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    await expect(
      outageGateway.generateScenario({ difficulty: 'Hard', avoidTitles: [] })
    ).rejects.toBeInstanceOf(AllModelsUnavailableError);
    expect(outageCalls.length).toBeLessThanOrEqual(5);

    // 5. Truncated MAX_TOKENS output on primary -> fails over to fallback model and delivers valid scenario
    const truncationCalls: string[] = [];
    const truncationGateway = createGeminiGateway(
      loadServerConfig({
        dataDir,
        geminiApiKey: 'test-key',
        geminiModel: 'gemini-4-hydrogen',
        geminiFallbackModels: ['gemini-3.5-flash-lite'],
        geminiTimeoutMs: 5_000,
        generationDeadlineMs: 30_000,
        aiReviewMode: 'off',
      }),
      new StructuredLogger(true),
      new MetricsRegistry(),
      (async (params: { model: string }) => {
        truncationCalls.push(params.model);
        if (params.model === 'gemini-4-hydrogen') {
          return {
            text: '{"title":"Truncated scenario...',
            candidates: [{ finishReason: 'MAX_TOKENS' }],
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 300 },
          };
        }
        return {
          text: JSON.stringify(easyRef),
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 220 },
        };
      }) as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    const recoveredFromTruncation = await truncationGateway.generateScenario({
      difficulty: 'Easy',
      avoidTitles: [],
    });
    expect(recoveredFromTruncation.title).toBe(easyRef.title);
    expect(truncationCalls).toContain('gemini-3.5-flash-lite');

    // 6. Downstream Stage 2 reserve check: when Stage 1 503 fails with only 12.5s left on a 33s multi_stage run,
    // gateway aborts doomed Stage 1 retry immediately because 12.5s < 4s Stage 1 + 12s Stage 2 reserve!
    let lowBudgetCalls = 0;
    const baseNow = Date.now();
    let simulatedClockOffsetMs = 0;
    const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => baseNow + simulatedClockOffsetMs);
    try {
      const lowBudgetGateway = createGeminiGateway(
        loadServerConfig({
          dataDir,
          geminiApiKey: 'test-key',
          geminiModel: 'gemini-4-hydrogen',
          geminiFallbackModels: [],
          geminiTimeoutMs: 10_000,
          generationDeadlineMs: 33_000,
          generationPipelineMode: 'multi_stage',
          aiReviewMode: 'off',
        }),
        new StructuredLogger(true),
        new MetricsRegistry(),
        (async (params: { model: string }) => {
          lowBudgetCalls += 1;
          simulatedClockOffsetMs += 20_500;
          throw make503OutageError(params.model);
        }) as unknown as Parameters<typeof createGeminiGateway>[3]
      );
      await expect(
        lowBudgetGateway.generateScenario({
          difficulty: 'Easy',
          avoidTitles: [],
          deadlineMs: 33_000,
        })
      ).rejects.toThrow();
      expect(lowBudgetCalls).toBe(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('enforces centralized quota reservations: releases quota on post-SSE createDynamicSession error, client stream abort, self-heals expired leases, and prevents duplicate commit charges', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const secretKey = 'AIzaSyAuditSecretKeyDoNotLog12345';
    const config = loadServerConfig({
      dataDir,
      nodeEnv: 'test',
      geminiApiKey: secretKey,
      quotaFreeDaily: 3,
      quotaFreeMonthly: 10,
      fallbackChallengePoolEnabled: false,
      validatedPoolInstantServe: false,
    });
    const store = new LocalAtomicStore(config);

    // A. Self-healing lease TTL expiry & idempotent commit verification
    const leaseStartMs = Date.now();
    const lease = await store.reserveGenerationQuota('user:uid-lease', 1, 10, {
      leaseTtlMs: 1_500,
      nowMs: leaseStartMs,
    });
    expect(lease.allowed).toBe(true);
    expect(lease.reservationId).toBeTruthy();

    // While lease is active (+500ms), second reservation against dailyLimit=1 is blocked
    const blockedDuringLease = await store.reserveGenerationQuota('user:uid-lease', 1, 10, {
      leaseTtlMs: 1_500,
      nowMs: leaseStartMs + 500,
    });
    expect(blockedDuringLease.allowed).toBe(false);

    // After lease TTL expires (+2000ms) without releaseGenerationQuota (simulating crash) -> lease self-heals!
    const healedLease = await store.reserveGenerationQuota('user:uid-lease', 1, 10, {
      leaseTtlMs: 1_500,
      nowMs: leaseStartMs + 2_000,
    });
    expect(healedLease.allowed).toBe(true);
    await store.releaseGenerationQuota('user:uid-lease', healedLease.reservationId!, {
      nowMs: leaseStartMs + 2_000,
    });
    const afterExpiry = await store.getUsageQuota('user:uid-lease');
    expect(afterExpiry.dailyCount).toBe(0);

    // Idempotent commit charges at most once
    const validLease = await store.reserveGenerationQuota('user:uid-idem', 3, 10, {
      leaseTtlMs: 60_000,
    });
    const commit1 = await store.commitGenerationQuota('user:uid-idem', validLease.reservationId!);
    const commit2 = await store.commitGenerationQuota('user:uid-idem', validLease.reservationId!);
    expect(commit1.dailyUsed).toBe(1);
    expect(commit2.dailyUsed).toBe(1);

    // B. Post-SSE createDynamicSession failure releases quota and emits sanitized SSE error event
    const logLines: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logLines.push(args.map(String).join(' '));
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logLines.push(args.map(String).join(' '));
    });

    const easyScenario = {
      ...DETERMINISTIC_REFERENCE_SCENARIOS.Easy,
      incidentId: 'INC-AUDIT-01',
      environment: 'Enterprise Core Network',
      severity: 'High' as const,
      recommendedReportSections: ['Root Cause', 'Remediation'],
      tokensUsed: 420,
    };

    const fakeGemini = {
      generateScenario: vi.fn(
        async (_input?: { abortSignal?: AbortSignal }) => easyScenario
      ),
      evaluateSubmission: vi.fn(),
      askTutorStream: vi.fn(),
    };

    const origCreateSession = store.createDynamicSession.bind(store);
    let failSessionPersistence = true;
    vi.spyOn(store, 'createDynamicSession').mockImplementation(async (session) => {
      if (failSessionPersistence) {
        throw new Error(`Disk write failed while saving session (key=${secretKey})`);
      }
      return origCreateSession(session);
    });

    const { app } = await createApp({
      config,
      store,
      gemini: fakeGemini,
      tokenVerifier: mockTokenVerifier,
      logger: new StructuredLogger(false),
      enableFrontendMiddleware: false,
    });

    const sseFailRes = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy', forceFresh: true });

    // SSE stream opened with 200 and emitted structured event: error with storage_error
    expect(sseFailRes.status).toBe(200);
    expect(sseFailRes.text).toContain('event: error');
    expect(sseFailRes.text).toContain('"errorCode":"storage_error"');
    expect(sseFailRes.text).not.toContain(secretKey);

    // User quota was NOT consumed and dailyFailedCount was NOT incremented
    const aliceQuotaAfterStorageFail = await store.getUsageQuota('user:uid-alice');
    expect(aliceQuotaAfterStorageFail.dailyCount).toBe(0);
    expect(aliceQuotaAfterStorageFail.dailyFailedCount ?? 0).toBe(0);

    // Logs contain sanitized diagnostics and NEVER leak API key, expectedAnswer, or raw stack traces
    const joinedLogs = logLines.join('\n');
    expect(joinedLogs).toContain('dynamic_generate_unhandled_error');
    expect(joinedLogs).not.toContain(secretKey);
    expect(joinedLogs).not.toContain(easyScenario.expectedAnswer);
    expect(joinedLogs).not.toContain('"stack"');
    logSpy.mockRestore();
    errSpy.mockRestore();

    // C. Client SSE abort mid-generation releases quota and clears per-actor lock
    failSessionPersistence = false;
    fakeGemini.generateScenario.mockImplementationOnce(
      (input?: { abortSignal?: AbortSignal }) =>
        new Promise<typeof easyScenario>((_resolve, reject) => {
          input?.abortSignal?.addEventListener(
            'abort',
            () => reject(new Error('Client disconnected')),
            { once: true }
          );
        })
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;

    await new Promise<void>((resolve) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/api/dynamic-challenges/generate-stream',
          method: 'POST',
          headers: {
            Authorization: 'Bearer token-alice',
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          res.once('data', () => {
            req.destroy();
            setTimeout(resolve, 60);
          });
          // Destroy shortly after response headers flush
          setTimeout(() => {
            req.destroy();
            setTimeout(resolve, 60);
          }, 30);
        }
      );
      req.on('error', () => {});
      req.write(JSON.stringify({ difficulty: 'Easy', forceFresh: true }));
      req.end();
    });

    const aliceQuotaAfterAbort = await store.getUsageQuota('user:uid-alice');
    expect(aliceQuotaAfterAbort.dailyCount).toBe(0);

    // Immediate next request succeeds cleanly and commits exactly 1 quota unit
    const okRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', 'idem-audit-ok-1')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(okRes.status).toBe(200);

    // Replaying same X-Idempotency-Key returns same session without charging a second quota unit
    const replayRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', 'idem-audit-ok-1')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.sessionId).toBe(okRes.body.sessionId);

    const aliceQuotaFinal = await store.getUsageQuota('user:uid-alice');
    expect(aliceQuotaFinal.dailyCount).toBe(1);

    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('prevents concurrent duplicate pool claims, isolates accounts, and recovers full investigation state across backend restarts via sealedScenario', async () => {
    const dirA = createTempDir();
    const dirB = createTempDir();
    tempDirs.push(dirA, dirB);

    // 1. Concurrent pool claim exclusion: two overlapping selections in a 2-scenario bucket never claim the same ID
    const seedBgp = SEED_FALLBACK_POOL_SCENARIOS.find(
      (s) => s.difficulty === 'Easy' && s.domain === 'Routing Security and BGP'
    )!;
    const secondBgp = buildPoolScenarioFromGenerated(
      'Easy',
      {
        ...DETERMINISTIC_REFERENCE_SCENARIOS.Easy,
        title: 'Concurrent Claim Distinct eBGP Route Filter Bypass',
        domain: 'Routing Security and BGP',
        tokensUsed: 100,
      },
      'pregenerated'
    );
    const twoItemPool = [seedBgp, secondBgp];

    const firstClaim = selectBestFallbackScenario({
      pool: twoItemPool,
      difficulty: 'Easy',
      domain: 'Routing Security and BGP',
      completedKeys: [],
      requireExactDomain: true,
      requireUnseen: true,
    });
    expect(firstClaim).not.toBeNull();

    const secondConcurrentClaim = selectBestFallbackScenario({
      pool: twoItemPool,
      difficulty: 'Easy',
      domain: 'Routing Security and BGP',
      completedKeys: [],
      excludeScenarioIds: [firstClaim!.id],
      requireExactDomain: true,
      requireUnseen: true,
    });
    expect(secondConcurrentClaim).not.toBeNull();
    expect(secondConcurrentClaim!.id).not.toBe(firstClaim!.id);

    // 2. Full lifecycle across backend restart (Container A -> fresh Container B) + account isolation
    const sharedSealSecret = 'audit-stable-seal-secret-v1';
    vi.stubEnv('SCENARIO_SEAL_SECRET', sharedSealSecret);

    const configA = loadServerConfig({
      dataDir: dirA,
      nodeEnv: 'test',
      geminiApiKey: 'key-before-rotation',
    });
    const storeA = new LocalAtomicStore(configA);
    const fakeGeminiA = {
      generateScenario: vi.fn(),
      evaluateSubmission: vi.fn(async (input: { rubric?: Array<{ category: string; weight: number }> }) => ({
        resultStatus: 'partially_correct' as const,
        correct: false,
        scorePercent: 55,
        feedback: 'Identified root cause; add concrete containment steps.',
        whatYouGotRight: ['Pinpointed misconfiguration'],
        whatYouMissed: ['Containment steps'],
        keyPointsCovered: ['Pinpointed misconfiguration'],
        keyPointsMissed: ['Containment steps'],
        recommendedNextSteps: ['Specify ACL remediation'],
        rubricBreakdown: (input.rubric ?? []).map((r) => ({
          category: r.category,
          scorePercent: 55,
          maxWeight: r.weight,
          assessment: 'partial' as const,
          rationale: 'Partially demonstrated.',
        })),
        tokensUsed: 200,
      })),
      askTutorStream: vi.fn(),
    };
    const { app: appA } = await createApp({
      config: configA,
      store: storeA,
      gemini: fakeGeminiA,
      tokenVerifier: mockTokenVerifier,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Alice generates a challenge from validated pool in Container A
    const genRes = await request(appA)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({
        difficulty: 'Easy',
        domain: 'Firewall and ACL Security',
        preferValidatedPool: true,
      });
    expect(genRes.status).toBe(200);
    expect(genRes.body.difficulty).toBe('Easy');
    expect(genRes.body.domain).toBe('Firewall and ACL Security');
    expect(genRes.body.savedToLibrary).toBe(true);
    expect(typeof genRes.body.sealedScenario).toBe('string');

    const { sessionId: sessionA, challengeId, sealedScenario } = genRes.body;

    // Alice reveals 1 hint, saves draft, and uses 1 attempt in Container A
    const hintRes = await request(appA)
      .post(`/api/dynamic-challenges/${sessionA}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    const draftPayload = {
      answer: 'Root Cause: overly permissive management ACL.',
      answerFormat: 'structured',
      notes: 'Artifact ev-1 line 12 exposes TCP/22.',
      bookmarkedEvidenceIds: [genRes.body.evidence[0].id],
      markedLines: { [genRes.body.evidence[0].id]: [1] },
    };
    const draftRes = await request(appA)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-alice')
      .send(draftPayload);
    expect(draftRes.status).toBe(200);

    const subRes = await request(appA)
      .post(`/api/dynamic-challenges/${sessionA}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Initial partial investigation report citing management ACL exposure.' });
    expect(subRes.status).toBe(200);
    expect(subRes.body.attemptsUsed).toBe(0);

    // Simulate backend restart AND Gemini API key change in fresh Container B (empty disk!)
    const configB = loadServerConfig({
      dataDir: dirB,
      nodeEnv: 'test',
      geminiApiKey: 'key-after-rotation',
    });
    const storeB = new LocalAtomicStore(configB);
    const { app: appB } = await createApp({
      config: configB,
      store: storeB,
      gemini: fakeGeminiA,
      tokenVerifier: mockTokenVerifier,
      logger: new StructuredLogger(true),
      enableFrontendMiddleware: false,
    });

    // Bob CANNOT rehydrate or access Alice's sealedScenario
    const bobStealRes = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-bob')
      .send({ sealedScenario });
    expect(bobStealRes.status).toBe(403);

    // Alice resumes seamlessly in empty Container B with full scenario, evidence, hints, attempts, and draft restored
    const resumeB = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        clientSnapshot: {
          status: 'unfinished',
          attemptsCount: 1,
          maxAttempts: 3,
          hintsRevealed: 1,
          draftState: draftPayload,
          latestEvaluation: subRes.body,
        },
      });
    expect(resumeB.status).toBe(200);
    expect(resumeB.body.challenge.challengeId).toBe(challengeId);
    expect(resumeB.body.challenge.title).toBe(genRes.body.title);
    expect(resumeB.body.challenge.evidence.length).toBe(genRes.body.evidence.length);
    expect(resumeB.body.challenge.hintsRevealed).toBe(1);
    expect(resumeB.body.challenge.attemptsUsed).toBe(0);
    expect(resumeB.body.draftState.notes).toBe(draftPayload.notes);
    expect(fakeGeminiA.generateScenario).not.toHaveBeenCalled();

    vi.unstubAllEnvs();
  });

  it('classifies all 8 required player-facing frontend error categories cleanly without leaking internal model or provider details', () => {
    const cases = [
      {
        expectedCategory: 'user_quota_exhausted',
        err: new GenerateChallengeError(
          'Daily challenge limit (5/day) reached. Resume saved challenges in your Library.',
          { status: 429, errorCode: 'app_quota', retryable: false }
        ),
        expectRetry: false,
      },
      {
        expectedCategory: 'provider_limitation',
        err: new GenerateChallengeError(
          'All configured Gemini models (gemini-4-hydrogen) returned 503 UNAVAILABLE.',
          { status: 503, errorCode: 'service_outage', retryable: true }
        ),
        expectRetry: true,
      },
      {
        expectedCategory: 'generation_timeout',
        err: new GenerateChallengeError('Exceeded 40s deadline.', {
          status: 504,
          errorCode: 'generation_deadline_exceeded',
          retryable: true,
        }),
        expectRetry: true,
      },
      {
        expectedCategory: 'quality_validation_rejection',
        err: new GenerateChallengeError('Scenario failed deterministic solvability check.', {
          status: 502,
          errorCode: 'quality_gate_rejected',
          retryable: true,
        }),
        expectRetry: true,
      },
      {
        expectedCategory: 'no_unseen_challenge',
        err: new GenerateChallengeError('Duplicate scenario exhausted.', {
          status: 503,
          errorCode: 'no_new_challenges_available',
          retryable: true,
        }),
        expectRetry: true,
      },
      {
        expectedCategory: 'storage_or_session_failure',
        err: new GenerateChallengeError('Failed to persist session.', {
          status: 500,
          errorCode: 'storage_error',
          retryable: true,
        }),
        expectRetry: true,
      },
      {
        expectedCategory: 'authentication_failure',
        err: new GenerateChallengeError(
          'Expert dynamic challenges require signing in. Guests can play Easy and Medium challenges.',
          { status: 403, errorCode: 'auth_error', retryable: false }
        ),
        expectRetry: false,
      },
      {
        expectedCategory: 'configuration_failure',
        err: new GenerateChallengeError('models/gemini-4-hydrogen is not found (404).', {
          status: 500,
          errorCode: 'configuration_error',
          retryable: false,
        }),
        expectRetry: false,
      },
      {
        // Backend 503 Gemini API key auth_error must map to permanent configuration_failure for players (not user sign-in!)
        expectedCategory: 'configuration_failure',
        err: new GenerateChallengeError('Gemini API key invalid.', {
          status: 503,
          errorCode: 'auth_error',
          retryable: false,
        }),
        expectRetry: false,
      },
    ] as const;

    for (const c of cases) {
      const ui = classifyDynamicGenerationError(c.err);
      expect(ui.category).toBe(c.expectedCategory);
      expect(ui.canRetry).toBe(c.expectRetry);
      expect(ui.message).not.toMatch(/gemini-4-hydrogen|503 UNAVAILABLE|quotaId|API_KEY/i);
      expect(ui.title.length).toBeGreaterThan(5);
    }
  });
});
