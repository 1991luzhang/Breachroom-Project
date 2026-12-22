import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { createGeminiGateway, type GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-p2-test-'));
}

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'valid-user-1') {
      return { uid: 'user-1', email: 'u1@example.com', emailVerified: true, name: 'Operator One' };
    }
    if (token === 'valid-user-2') {
      return { uid: 'user-2', email: 'u2@example.com', emailVerified: true, name: 'Operator Two' };
    }
    if (token === 'valid-user-3') {
      return { uid: 'user-3', email: 'u3@example.com', emailVerified: true, name: 'Operator Three' };
    }
    if (token === 'unverified-admin') {
      return { uid: 'admin-unverified', email: 'admin@breachroom.dev', emailVerified: false, name: 'Unverified' };
    }
    if (token === 'verified-admin') {
      return { uid: 'admin-1', email: 'admin@breachroom.dev', emailVerified: true, name: 'Admin Operator' };
    }
    throw new Error('Invalid Firebase ID token');
  };
}

function makeFakeGemini(options: {
  failGenerateTimes?: number;
  tokensPerGenerate?: number;
} = {}): GeminiGateway & { generateCalls: number } {
  let generateCalls = 0;
  let remainingGenerateFailures = options.failGenerateTimes ?? 0;

  return {
    get generateCalls() {
      return generateCalls;
    },
    async generateScenario({ domain }) {
      generateCalls += 1;
      if (remainingGenerateFailures > 0) {
        remainingGenerateFailures -= 1;
        const err = new Error('Transient generation failure') as Error & { status: number };
        err.status = 502;
        throw err;
      }
      return {
        title: `Phase2 Incident-${generateCalls}`,
        domain: domain || 'Identity & JWT',
        briefing: 'Telemetry flagged anomalous token usage across edge nodes.',
        objective: 'Identify the root cause and remediation.',
        evidence: [
          { id: 'ev-1', label: 'Auth Log', category: 'Log', content: 'POST /oauth/token status=200' },
          { id: 'ev-2', label: 'JWT Claims', category: 'JSON', content: '{"sub":"ci","scope":"admin"}' },
        ],
        hints: ['Hint 1', 'Hint 2', 'Hint 3'],
        expectedAnswer: 'Revoke leaked refresh token and enforce scoped credentials.',
        evaluationCriteria: ['Identify leaked refresh token', 'Recommend key rotation'],
        explanation: 'Private explanation.',
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
        tokensUsed: options.tokensPerGenerate ?? 200,
      };
    },
  };
}

describe('Phase 2 Security & Reliability Hardening', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function buildTestApp(opts: {
    configOverrides?: Partial<ReturnType<typeof loadServerConfig>>;
    gemini?: GeminiGateway;
    logger?: StructuredLogger;
    store?: LocalAtomicStore;
  } = {}) {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 5,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
      rateLimitGenPerMin: 50,
      rateLimitEvalPerMin: 50,
      ...opts.configOverrides,
    });
    const logger = opts.logger ?? new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const store = opts.store ?? new LocalAtomicStore(config);
    const gemini = opts.gemini ?? makeFakeGemini();
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });
    return { app, config, store, gemini, metrics, logger, dataDir };
  }

  it('1. catches rejected promises from async Express 4 route handlers via centralized error handler', async () => {
    const { app, store } = await buildTestApp();
    vi.spyOn(store, 'getLeaderboard').mockRejectedValueOnce(new Error('Simulated DB failure: secret-stack-info'));
    vi.spyOn(store, 'getUserProgress').mockRejectedValueOnce(new Error('Simulated account DB outage'));

    const lbRes = await request(app).get('/api/leaderboard');
    expect(lbRes.status).toBe(500);
    expect(lbRes.body).toEqual({ error: 'Internal server error.' });
    expect(JSON.stringify(lbRes.body)).not.toContain('secret-stack-info');

    const acctRes = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer valid-user-1');
    expect(acctRes.status).toBe(500);
    expect(acctRes.body).toEqual({ error: 'Internal server error.' });
  });

  it('2. enforces application-wide Gemini request and token ceilings across users', async () => {
    // Request ceiling: 2 global daily requests across distinct users & endpoints
    const { app, store } = await buildTestApp({
      configOverrides: {
        globalGeminiDailyRequests: 2,
        globalGeminiMonthlyRequests: 10,
        globalGeminiDailyTokens: 10_000,
        globalGeminiMonthlyTokens: 10_000,
      },
    });

    const r1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(r1.status).toBe(200);

    const r2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-2')
      .send({ difficulty: 'Easy' });
    expect(r2.status).toBe(200);

    // 3rd request by a third user hits global daily request ceiling
    const r3 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-3')
      .send({ difficulty: 'Easy' });
    expect(r3.status).toBe(429);
    expect(r3.body.error).toContain('Application-wide daily AI request ceiling');

    // Deterministic submission evaluation consumes 0 Gemini calls and still works when global AI ceiling is reached
    const subOk = await request(app)
      .post(`/api/dynamic-challenges/${r1.body.sessionId}/submit`)
      .set('Authorization', 'Bearer valid-user-1')
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(subOk.status).toBe(200);
    expect(subOk.body.correct).toBe(true);

    // Personal quota for user-3 was NOT consumed when blocked by global ceiling
    const user3Quota = await store.getUsageQuota('user:user-3');
    expect(user3Quota.dailyCount).toBe(0);

    // Token ceiling test
    const tokenApp = await buildTestApp({
      gemini: makeFakeGemini({ tokensPerGenerate: 600 }),
      configOverrides: {
        globalGeminiDailyRequests: 20,
        globalGeminiDailyTokens: 500,
        globalGeminiMonthlyTokens: 5000,
      },
    });
    const t1 = await request(tokenApp.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(t1.status).toBe(200); // consumes 600 tokens, crossing 500 threshold

    const t2 = await request(tokenApp.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-2')
      .send({ difficulty: 'Easy' });
    expect(t2.status).toBe(429);
    expect(t2.body.error).toContain('daily AI token ceiling');
  });

  it('3. aborts timed-out Gemini requests and holds concurrency slots until upstream settles', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      aiReviewMode: 'off',
      geminiTimeoutMs: 50,
      maxConcurrentGemini: 1,
    });
    tempDirs.push(config.dataDir);
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const capturedSignals: AbortSignal[] = [];
    let activeExecutions = 0;
    let maxObservedConcurrency = 0;
    let firstUpstreamSettled = false;
    let secondStartedBeforeFirstSettled = false;

    let callIndex = 0;
    const gateway = createGeminiGateway(config, logger, metrics, async (params) => {
      callIndex += 1;
      const myCall = callIndex;
      activeExecutions += 1;
      maxObservedConcurrency = Math.max(maxObservedConcurrency, activeExecutions);
      const signal = params.config?.abortSignal;
      if (signal) capturedSignals.push(signal);

      if (myCall === 1) {
        // Ignore abortSignal intentionally to simulate an upstream SDK call staying open past timeout
        await new Promise((resolve) => setTimeout(resolve, 180));
        firstUpstreamSettled = true;
        activeExecutions -= 1;
        throw new Error('Upstream hung');
      }

      if (myCall === 2 && !firstUpstreamSettled) {
        secondStartedBeforeFirstSettled = true;
      }

      await new Promise((resolve) => setTimeout(resolve, 10));
      activeExecutions -= 1;
      return {
        text: JSON.stringify({
          title: 'Recovered Scenario',
          domain: 'Identity & JWT',
          briefing: 'Briefing',
          objective: 'Objective',
          evidence: [
            { id: '1', label: 'A', category: 'Log', content: '2026-12-10T09:00:00Z event1\n2026-12-10T09:00:01Z event2' },
            { id: '2', label: 'B', category: 'Log', content: '2026-12-10T09:00:02Z event3\n2026-12-10T09:00:03Z event4' },
          ],
          hints: ['H1', 'H2', 'H3'],
          expectedAnswer: 'Answer',
          evaluationCriteria: ['C1', 'C2'],
          rubric: [
            { category: 'Root Cause', weight: 50, criteria: 'Identify issue', evidenceRefs: ['1'] },
            { category: 'Remediation', weight: 50, criteria: 'Specify safe fix', evidenceRefs: ['2'] },
          ],
          explanation: 'Explanation',
          selectionTasks: SAMPLE_DYNAMIC_SELECTION_FIELDS.map((field) => {
            const rule = SAMPLE_DYNAMIC_SELECTION_RULES.find((r) => r.fieldId === field.id)!;
            const correctSet = new Set(
              Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]
            );
            return {
              id: field.id,
              label: field.label,
              prompt: field.prompt,
              type: field.type,
              weight: field.weight,
              required: true,
              critical: true,
              missedGuidance: rule.missedGuidance,
              options: field.options.map((opt) => ({
                id: opt.id,
                label: opt.label,
                isCorrect: correctSet.has(opt.id),
                explanation: rule.optionExplanations[opt.id],
              })),
            };
          }),
        }),
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 },
      } as never;
    });

    // Fire Request 1 (attempt 1 times out at 50ms while upstream stays open until 180ms, then retries at +350ms)
    const p1 = gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });

    // Wait past the 50ms timeout, while Request 1's upstream call is STILL running (< 180ms)
    await new Promise((resolve) => setTimeout(resolve, 75));
    expect(capturedSignals[0]?.aborted).toBe(true);

    // Fire Request 2 while Request 1's upstream promise is still unsettled: must wait for slot release!
    const p2 = gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.title).toBe('Recovered Scenario');
    expect(r2.title).toBe('Recovered Scenario');
    expect(secondStartedBeforeFirstSettled).toBe(false);
    expect(maxObservedConcurrency).toBe(1);
  });

  it('4. refunds legitimate generation failures while enforcing daily failure & global ceilings', async () => {
    const gemini = makeFakeGemini({ failGenerateTimes: 2 });
    const { app } = await buildTestApp({
      gemini,
      configOverrides: {
        quotaFreeDaily: 2,
        maxDailyFailedGenerations: 2,
        globalGeminiDailyRequests: 5,
      },
    });

    // Failure #1 -> 502, user dailyCount refunded, dailyFailedCount = 1, global requests = 1
    const f1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(f1.status).toBe(502);

    // Failure #2 -> 502, user dailyCount refunded, dailyFailedCount = 2, global requests = 2
    const f2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(f2.status).toBe(502);

    // 3rd attempt blocked by maxDailyFailedGenerations=2 even though dailyCount was refunded to 0
    const blockedByFailures = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(blockedByFailures.status).toBe(429);
    expect(blockedByFailures.body.error).toContain('failed challenge generation attempts');

    // A different user verifies legitimate failure refund works when under failure cap:
    const geminiRecover = makeFakeGemini({ failGenerateTimes: 1 });
    const recoverApp = await buildTestApp({
      gemini: geminiRecover,
      configOverrides: {
        quotaFreeDaily: 1,
        maxDailyFailedGenerations: 3,
      },
    });
    const errRes = await request(recoverApp.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(errRes.status).toBe(502);

    const okRes = await request(recoverApp.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ difficulty: 'Easy' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.quotaRemainingDaily).toBe(0);
  });

  it('5. recovers stale grading locks safely using expiration timestamps and verifies lock ownership', async () => {
    const { store, config } = await buildTestApp({
      configOverrides: { maxGradingRetries: 2, gradingLockTtlMs: 1000 },
    });

    const sessionId = '11111111-1111-4111-8111-111111111111';
    const now = Date.now();
    await store.createDynamicSession({
      sessionId,
      ownerType: 'user',
      ownerId: 'user-1',
      createdAt: now,
      expiresAt: now + 60_000,
      difficulty: 'Easy',
      domain: 'Identity & JWT',
      title: 'Lock Test',
      briefing: 'Briefing',
      objective: 'Objective',
      evidence: [
        { id: '1', label: 'A', category: 'Log', content: 'x' },
        { id: '2', label: 'B', category: 'Log', content: 'y' },
      ],
      hints: ['H1', 'H2', 'H3'],
      hintsRevealed: 0,
      expectedAnswer: 'Ans',
      evaluationCriteria: ['Crit1', 'Crit2'],
      explanation: 'Exp',
      maxScore: 1000,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });

    // Lock 1 acquired at t=now (expires at now+1000)
    const lock1 = await store.beginSessionGrading(sessionId, 'user', 'user-1', config.maxGradingRetries, 1000, now);
    expect(lock1.status).toBe('acquired');
    expect(lock1.lockId).toBeTruthy();

    // Fresh lock blocks concurrent caller before expiry
    const blocked = await store.beginSessionGrading(sessionId, 'user', 'user-1', config.maxGradingRetries, 1000, now + 500);
    expect(blocked.status).toBe('in_progress');

    // Once expired (now + 1500), stale lock recovers cleanly with a NEW lockId & retryCount incremented
    const lock2 = await store.beginSessionGrading(sessionId, 'user', 'user-1', config.maxGradingRetries, 1000, now + 1500);
    expect(lock2.status).toBe('acquired');
    expect(lock2.lockId).not.toBe(lock1.lockId);
    expect(lock2.session?.retryCount).toBe(1);

    // Wrong owner or obsolete lockId cannot fail or complete the recovered session
    const staleFail = await store.failSessionGrading(sessionId, 'user', 'user-1', lock1.lockId!);
    expect(staleFail).toBe(false);

    const wrongOwnerComplete = await store.completeSessionGrading(sessionId, 'user', 'user-2', lock2.lockId!, {
      sessionId,
      correct: true,
      score: 1000,
      pointsAwarded: 1000,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Foraged',
      keyPointsCovered: [],
      keyPointsMissed: [],
      alreadySubmitted: false,
    });
    expect(wrongOwnerComplete).toBe(false);

    const staleComplete = await store.completeSessionGrading(sessionId, 'user', 'user-1', lock1.lockId!, {
      sessionId,
      correct: true,
      score: 100,
      pointsAwarded: 100,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Stale completion',
      keyPointsCovered: [],
      keyPointsMissed: [],
      alreadySubmitted: false,
    });
    expect(staleComplete).toBe(false);

    // Valid active lockId succeeds
    const validComplete = await store.completeSessionGrading(sessionId, 'user', 'user-1', lock2.lockId!, {
      sessionId,
      correct: true,
      score: 950,
      pointsAwarded: 950,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Valid completion',
      keyPointsCovered: ['C1'],
      keyPointsMissed: [],
      alreadySubmitted: false,
    });
    expect(validComplete).toBe(true);
  });

  it('6. separates public health readiness from protected operational metrics and checks real DB readiness', async () => {
    const { app, dataDir } = await buildTestApp({
      configOverrides: {
        metricsToken: 'ops-secret-token-123',
        adminEmails: ['admin@breachroom.dev'],
      },
    });

    // Public health check is minimal and reveals no metrics or topology
    const healthOk = await request(app).get('/api/health');
    expect(healthOk.status).toBe(200);
    expect(healthOk.body).toEqual({ ok: true, status: 'ready' });
    expect(healthOk.body.metrics).toBeUndefined();
    expect(healthOk.body.databaseMode).toBeUndefined();

    // Protected metrics denies anonymous & non-admin users, allows token & verified admin
    expect((await request(app).get('/api/metrics')).status).toBe(401);
    expect(
      (await request(app).get('/api/metrics').set('Authorization', 'Bearer valid-user-1')).status
    ).toBe(403);
    expect(
      (await request(app).get('/api/metrics').set('Authorization', 'Bearer unverified-admin')).status
    ).toBe(403);

    const metricsViaToken = await request(app)
      .get('/api/metrics')
      .set('X-Metrics-Token', 'ops-secret-token-123');
    expect(metricsViaToken.status).toBe(200);
    expect(metricsViaToken.body.ok).toBe(true);
    expect(metricsViaToken.body.metrics).toBeDefined();
    expect(metricsViaToken.body.globalGeminiUsage).toBeDefined();

    const metricsViaAdmin = await request(app)
      .get('/api/metrics')
      .set('Authorization', 'Bearer verified-admin');
    expect(metricsViaAdmin.status).toBe(200);

    // Real DB readiness probe fails cleanly (503) when storage becomes unavailable
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.writeFileSync(dataDir, 'not-a-directory', 'utf-8');
    const healthDown = await request(app).get('/api/health');
    expect(healthDown.status).toBe(503);
    expect(healthDown.body).toEqual({ ok: false, status: 'unavailable' });
  });

  it('7. enforces allowed browser origins without breaking AI Studio preview and without treating CORS as auth', async () => {
    const { app } = await buildTestApp({
      configOverrides: {
        allowedOrigins: ['https://breachroom.example.com'],
      },
    });

    // Allowed explicit origin
    const allowedOriginRes = await request(app)
      .get('/api/leaderboard')
      .set('Origin', 'https://breachroom.example.com');
    expect(allowedOriginRes.status).toBe(200);
    expect(allowedOriginRes.headers['access-control-allow-origin']).toBe('https://breachroom.example.com');
    expect(allowedOriginRes.headers['vary']).toContain('Origin');

    // Same-origin AI Studio preview via forwarded proxy headers works automatically
    const previewRes = await request(app)
      .get('/api/leaderboard')
      .set('X-Forwarded-Proto', 'https')
      .set('X-Forwarded-Host', 'ais-dev-preview.us-east1.run.app')
      .set('Origin', 'https://ais-dev-preview.us-east1.run.app');
    expect(previewRes.status).toBe(200);
    expect(previewRes.headers['access-control-allow-origin']).toBe('https://ais-dev-preview.us-east1.run.app');

    // Disallowed foreign origin rejected (including OPTIONS preflight)
    const evilGet = await request(app)
      .get('/api/leaderboard')
      .set('Origin', 'https://evil-attacker.example');
    expect(evilGet.status).toBe(403);
    expect(evilGet.headers['access-control-allow-origin']).toBeUndefined();

    const evilOptions = await request(app)
      .options('/api/dynamic-challenges/generate')
      .set('Origin', 'https://evil-attacker.example');
    expect(evilOptions.status).toBe(403);

    // Allowed origin still requires auth on protected endpoints (CORS != auth)
    const corsDoesNotAuth = await request(app)
      .get('/api/account/progress')
      .set('Origin', 'https://breachroom.example.com');
    expect(corsDoesNotAuth.status).toBe(401);
  });

  it('8. scrubs PII (emails, uids, tokens) from server HTTP and error logs', async () => {
    const logs: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => logs.push(String(msg)));
    vi.spyOn(console, 'warn').mockImplementation((msg) => logs.push(String(msg)));
    vi.spyOn(console, 'error').mockImplementation((msg) => logs.push(String(msg)));

    const logger = new StructuredLogger(false);
    const { app } = await buildTestApp({ logger });

    await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer valid-user-1');

    await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer eyJhbGciOiJIUzI1NiJ9.secretpayload.signature');

    logger.error('test_pii_scrub', {
      email: 'alice@example.com',
      uid: 'secret-uid-999',
      note: 'User bob@example.org sent token eyJhbGciOiJSUzI1NiJ9.abcdefghijkl.signature',
    });

    const combined = logs.join('\n');
    expect(combined).not.toContain('u1@example.com');
    expect(combined).not.toContain('user-1');
    expect(combined).not.toContain('alice@example.com');
    expect(combined).not.toContain('secret-uid-999');
    expect(combined).not.toContain('bob@example.org');
    expect(combined).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(combined).not.toContain('eyJhbGciOiJSUzI1NiJ9');
    expect(combined).toContain('"authenticated":true');
    expect(combined).toContain('[REDACTED_EMAIL]');
    expect(combined).toContain('[REDACTED_TOKEN]');
  });
});
