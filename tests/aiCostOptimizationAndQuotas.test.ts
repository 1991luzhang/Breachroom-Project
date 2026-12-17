import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { getQuotaResetWindows, resolveEffectiveEntitlement } from '../server/entitlements';
import {
  buildTutorSystemPrompt,
  buildTutorUserParts,
  ConcurrencySemaphore,
  createGeminiGateway,
  selectRelevantTutorEvidence,
  TutorAbortedError,
  type GeminiGateway,
  type GeneratedScenarioData,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';

function makeAuthVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'free-user-token') {
      return { uid: 'uid-free-1', email: 'free@example.com', emailVerified: true, name: 'Free User' };
    }
    if (token === 'pro-user-token') {
      return { uid: 'uid-pro-1', email: 'pro@example.com', emailVerified: true, name: 'Pro User' };
    }
    if (token === 'dev-user-token') {
      return { uid: 'uid-dev-1', email: 'dev@breachroom.io', emailVerified: true, name: 'Dev User' };
    }
    throw new Error('Invalid token');
  };
}

function makeSampleScenario(title = 'BGP Hijack Over Edge Transit'): GeneratedScenarioData {
  return {
    incidentId: 'INC-QUOTA-01',
    environment: 'Production WAN Edge',
    severity: 'High',
    title,
    domain: 'Routing Security and BGP',
    briefing: 'Edge routers started advertising a more specific /24 prefix from an unauthorized AS.',
    objective: 'Identify the rogue prefix advertisement and specify RPKI/prefix-list containment.',
    evidence: [
      {
        id: 'ev-1',
        label: 'BGP Neighbor Table',
        category: 'CLI Output',
        formatHint: 'text',
        content: 'Neighbor 198.51.100.2 AS 65099 Established\nPrefix 203.0.113.0/24 ROA=Invalid',
      },
      {
        id: 'ev-2',
        label: 'Edge Syslog',
        category: 'Syslog',
        formatHint: 'syslog',
        content: '2026-12-15T10:00:01Z rtr-edge-1 %BGP-5-ADJCHANGE: neighbor 198.51.100.2 Up',
      },
    ],
    hints: [
      'Check the ROA validation state for announced /24 prefixes.',
      'Compare the origin AS against the authorized autonomous system.',
      'Apply inbound prefix-list filtering and RPKI ROV drop policy.',
    ],
    expectedAnswer: 'Drop invalid RPKI /24 route from AS 65099 on neighbor 198.51.100.2.',
    evaluationCriteria: [
      'Identifies rogue prefix 203.0.113.0/24 from AS 65099',
      'Recommends RPKI ROV invalid-route drop and inbound prefix filtering',
    ],
    explanation: 'Neighbor 198.51.100.2 leaked an unauthorized /24 with ROA=Invalid.',
    tokensUsed: 1200,
  };
}

describe('AI Cost Optimization, Quotas, Tier Limits, Grading Priority & Restart Persistence', () => {
  const tempDirs: string[] = [];
  const createTempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-cost-opt-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('1. Enforces exact subscription-tier defaults (Guest 1/5 & 3/15, Free 3/30 & 10/100, Pro 20/300 & 100/1000, Developer unlimited) and difficulty access', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      developerEmails: ['dev@breachroom.io'],
      geminiApiKey: 'test-key',
    });

    // Verify exact default config values
    expect(config.quotaGuestDaily).toBe(1);
    expect(config.quotaGuestMonthly).toBe(5);
    expect(config.quotaFreeDaily).toBe(3);
    expect(config.quotaFreeMonthly).toBe(30);
    expect(config.quotaProDaily).toBe(20);
    expect(config.quotaProMonthly).toBe(300);
    expect(config.quotaTutorGuestDaily).toBe(3);
    expect(config.quotaTutorGuestMonthly).toBe(15);
    expect(config.quotaTutorFreeDaily).toBe(10);
    expect(config.quotaTutorFreeMonthly).toBe(100);
    expect(config.quotaTutorProDaily).toBe(100);
    expect(config.quotaTutorProMonthly).toBe(1000);
    expect(config.geminiModelTutor).toBe('gemini-3.5-flash-lite');
    expect(config.geminiFallbackModelsTutor[0]).toBe('gemini-3.1-flash-lite');
    expect(config.globalGeminiDailyRequests).toBe(500);
    expect(config.globalGeminiMonthlyRequests).toBe(10_000);
    expect(config.globalGeminiDailyTokens).toBe(1_000_000);
    expect(config.globalGeminiMonthlyTokens).toBe(20_000_000);
    expect(config.maxConcurrentGemini).toBe(5);

    fs.writeFileSync(
      path.join(dataDir, 'entitlements.json'),
      JSON.stringify([
        {
          uid: 'uid-pro-1',
          tier: 'pro',
          status: 'active',
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          currentPeriodEnd: null,
          updatedAt: new Date().toISOString(),
        },
      ]),
      'utf-8'
    );
    const store = new LocalAtomicStore(config);

    const { app } = await createApp({
      config,
      store,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    // Guest
    const guestEnt = await request(app).get('/api/account/entitlements');
    expect(guestEnt.status).toBe(200);
    expect(guestEnt.body.tier).toBe('guest');
    expect(guestEnt.body.dailyLimit).toBe(1);
    expect(guestEnt.body.monthlyLimit).toBe(5);
    expect(guestEnt.body.tutorQuota.dailyLimit).toBe(3);
    expect(guestEnt.body.tutorQuota.monthlyLimit).toBe(15);
    expect(guestEnt.body.allowedDifficulties).toEqual(['Easy', 'Medium']);
    expect(guestEnt.body.dailyResetAt).toBeTruthy();
    expect(guestEnt.body.monthlyResetAt).toBeTruthy();
    expect(guestEnt.body.tutorQuota.dailyResetAt).toBeTruthy();
    expect(guestEnt.body.tutorQuota.monthlyResetAt).toBeTruthy();

    // Free
    const freeEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer free-user-token');
    expect(freeEnt.status).toBe(200);
    expect(freeEnt.body.tier).toBe('free');
    expect(freeEnt.body.dailyLimit).toBe(3);
    expect(freeEnt.body.monthlyLimit).toBe(30);
    expect(freeEnt.body.tutorQuota.dailyLimit).toBe(10);
    expect(freeEnt.body.tutorQuota.monthlyLimit).toBe(100);
    expect(freeEnt.body.allowedDifficulties).toEqual(['Easy', 'Medium', 'Hard', 'Expert']);

    // Pro
    const proEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer pro-user-token');
    expect(proEnt.status).toBe(200);
    expect(proEnt.body.tier).toBe('pro');
    expect(proEnt.body.dailyLimit).toBe(20);
    expect(proEnt.body.monthlyLimit).toBe(300);
    expect(proEnt.body.tutorQuota.dailyLimit).toBe(100);
    expect(proEnt.body.tutorQuota.monthlyLimit).toBe(1000);
    expect(proEnt.body.allowedDifficulties).toEqual(['Easy', 'Medium', 'Hard', 'Expert']);

    // Developer
    const devEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer dev-user-token');
    expect(devEnt.status).toBe(200);
    expect(devEnt.body.tier).toBe('developer');
    expect(devEnt.body.unlimitedQuota).toBe(true);
    expect(devEnt.body.dailyLimit).toBeNull();
    expect(devEnt.body.monthlyLimit).toBeNull();
    expect(devEnt.body.tutorQuota.unlimited).toBe(true);
    expect(devEnt.body.allowedDifficulties).toEqual(['Easy', 'Medium', 'Hard', 'Expert']);
  });

  it('2 & 4. Enforces independent guest monthly quota (1/day, 5/month) across UTC day resets and resets cleanly on UTC month rollover', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({ dataDir });
    const store = new LocalAtomicStore(config);
    const guestSubject = 'anon:guest-monthly-check';

    // Days 1..5 of January 2027: 1 generation per day succeeds (reaches 5/5 monthly)
    for (let day = 1; day <= 5; day++) {
      const nowMs = Date.UTC(2027, 0, day, 12, 0, 0);
      const res = await store.reserveGenerationQuota(guestSubject, 1, 5, { nowMs });
      expect(res.allowed).toBe(true);
      await store.commitGenerationQuota(guestSubject, res.reservationId!, nowMs);

      // Second attempt on the same day is blocked by DAILY limit
      const sameDay = await store.reserveGenerationQuota(guestSubject, 1, 5, { nowMs: nowMs + 60_000 });
      expect(sameDay.allowed).toBe(false);
      expect(sameDay.quotaScope).toBe('daily');
    }

    // Day 6 of January 2027: daily counter reset to 0, but MONTHLY cap (5/5) blocks it!
    const day6Ms = Date.UTC(2027, 0, 6, 0, 1, 0);
    const usageDay6 = await store.getUsageQuota(guestSubject, day6Ms);
    expect(usageDay6.dailyCount).toBe(0);
    expect(usageDay6.monthlyCount).toBe(5);

    const day6Reserve = await store.reserveGenerationQuota(guestSubject, 1, 5, { nowMs: day6Ms });
    expect(day6Reserve.allowed).toBe(false);
    expect(day6Reserve.quotaScope).toBe('monthly');

    // February 1st 2027 00:00:01 UTC: BOTH daily and monthly reset cleanly
    const feb1Ms = Date.UTC(2027, 1, 1, 0, 0, 1);
    const usageFeb1 = await store.getUsageQuota(guestSubject, feb1Ms);
    expect(usageFeb1.dailyCount).toBe(0);
    expect(usageFeb1.monthlyCount).toBe(0);
    const feb1Reserve = await store.reserveGenerationQuota(guestSubject, 1, 5, { nowMs: feb1Ms });
    expect(feb1Reserve.allowed).toBe(true);
    await store.releaseGenerationQuota(guestSubject, feb1Reserve.reservationId!, { nowMs: feb1Ms });

    // Verify reset window helper timestamps
    const windows = getQuotaResetWindows(Date.UTC(2027, 0, 15, 14, 30, 0));
    expect(windows.dailyResetAt).toBe('2027-01-16T00:00:00.000Z');
    expect(windows.monthlyResetAt).toBe('2027-02-01T00:00:00.000Z');

    // Verify independent guest tutor monthly limit (3/day, 15/month -> NOT 3*30=90)
    const guestEnt = resolveEffectiveEntitlement(null, null, config, null);
    expect(guestEnt.tutorDailyLimit).toBe(3);
    expect(guestEnt.tutorMonthlyLimit).toBe(15);
  });

  it('3 & 15. Transitions cleanly from exhausted Guest to Free account, and replay/review/resume consume 0 generation quota', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({ dataDir, fallbackChallengePoolEnabled: false });
    const store = new LocalAtomicStore(config);
    let genCount = 0;
    const mockGemini: GeminiGateway = {
      async generateScenario() {
        genCount += 1;
        return makeSampleScenario(`Unique Scenario #${genCount}`);
      },
      async evaluateSubmission() {
        return {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 100,
          feedback: 'Well done.',
          keyPointsCovered: ['All points'],
          keyPointsMissed: [],
          tokensUsed: 150,
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: mockGemini,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    // Guest generates 1st challenge (hits 1/1 daily limit)
    const g1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(g1.status).toBe(200);
    expect(g1.body.quotaRemainingDaily).toBe(0);
    expect(g1.body.quotaRemainingMonthly).toBe(4);

    // Guest 2nd attempt blocked by daily limit with reset timestamps
    const g2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(g2.status).toBe(429);
    expect(g2.body.quotaScope).toBe('daily');
    expect(g2.body.dailyResetAt).toBeTruthy();

    // Guest signs into Free account -> immediately allowed (distinct subjectKey, Hard unlocked, 3/day)
    const freeGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer free-user-token')
      .send({ difficulty: 'Hard', forceFresh: true });
    expect(freeGen.status).toBe(200);
    expect(freeGen.body.quotaRemainingDaily).toBe(2);
    expect(freeGen.body.quotaRemainingMonthly).toBe(29);
    const savedChallengeId = freeGen.body.challengeId;
    expect(savedChallengeId).toBeTruthy();

    // Opening library, resuming, replaying, and reviewing saved challenge consume 0 quota
    const libRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer free-user-token');
    expect(libRes.status).toBe(200);

    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${savedChallengeId}/resume`)
      .set('Authorization', 'Bearer free-user-token')
      .send({});
    expect(resumeRes.status).toBe(200);

    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${savedChallengeId}/replay`)
      .set('Authorization', 'Bearer free-user-token')
      .send({});
    expect(replayRes.status).toBe(200);

    const activeSessionId =
      replayRes.body.session?.sessionId ?? replayRes.body.sessionId ?? freeGen.body.sessionId;
    // Completing via evaluation also consumes 0 personal generation quota, then /review unlocks (200)
    const evalRes = await request(app)
      .post(`/api/dynamic-challenges/${activeSessionId}/submit`)
      .set('Authorization', 'Bearer free-user-token')
      .send({
        answer: 'Drop invalid RPKI /24 route from AS 65099 on neighbor 198.51.100.2.',
      });
    expect(evalRes.status).toBe(200);

    const reviewRes = await request(app)
      .get(`/api/dynamic-challenges/library/${savedChallengeId}/review`)
      .set('Authorization', 'Bearer free-user-token');
    expect(reviewRes.status).toBe(200);

    const entAfter = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer free-user-token');
    expect(entAfter.body.dailyUsed).toBe(1);
    expect(entAfter.body.monthlyUsed).toBe(1);
  });

  it('5, 8 & 12. Enforces shared Ask Gemini quota across Academy & Dynamic, refunds technical failures, and deduplicates idempotent retries', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      quotaTutorGuestDaily: 3,
      quotaTutorGuestMonthly: 15,
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    let shouldFailTutor = false;
    let tutorCalls = 0;

    const mockGemini: GeminiGateway = {
      async generateScenario() {
        return makeSampleScenario('Dynamic Shared Quota Lab');
      },
      async evaluateSubmission() {
        return {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 100,
          feedback: 'Correct.',
          keyPointsCovered: ['Done'],
          keyPointsMissed: [],
          tokensUsed: 100,
        };
      },
      async askTutorStream(_params, onDelta) {
        tutorCalls += 1;
        if (shouldFailTutor) {
          throw new Error('503 UNAVAILABLE upstream transient failure');
        }
        const reply =
          'Review [ev-1:L1] carefully to verify how the routing validation state is enforced across peers.';
        onDelta?.(reply);
        return {
          reply,
          tokensUsed: 180,
          promptTokens: 120,
          candidateTokens: 60,
          model: 'gemini-3.5-flash-lite',
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: mockGemini,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics,
      enableFrontendMiddleware: false,
    });

    // Generate 1 Dynamic session first
    const dynGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(dynGen.status).toBe(200);
    const dynSessionId = dynGen.body.sessionId;

    // 1. Technical failure before usable output refunds personal tutor quota (dailyUsed stays 0)
    shouldFailTutor = true;
    const failedAsk = await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'Explain stateful packet inspection.',
      history: [],
      stream: false,
    });
    expect(failedAsk.status).toBe(502);
    expect(metrics.snapshot().quotaAccounting.refunds.tutor).toBe(1);

    const entAfterFail = await request(app).get('/api/account/entitlements');
    expect(entAfterFail.body.tutorQuota.dailyUsed).toBe(0);
    shouldFailTutor = false;

    // 2. Ask #1 in Academy with X-Idempotency-Key -> succeeds (dailyUsed = 1)
    const ask1 = await request(app)
      .post('/api/tutor/chat')
      .set('X-Idempotency-Key', 'idem-tutor-shared-1')
      .send({
        challengeType: 'academy',
        challengeId: 'fw-01',
        question: 'Explain firewall rule ordering.',
        history: [],
        stream: false,
      });
    expect(ask1.status).toBe(200);
    expect(ask1.body.tutorQuota.dailyUsed).toBe(1);

    // Duplicate retry with same X-Idempotency-Key -> replayed, 0 extra tutor call, 0 extra quota!
    const callsBeforeReplay = tutorCalls;
    const ask1Replay = await request(app)
      .post('/api/tutor/chat')
      .set('X-Idempotency-Key', 'idem-tutor-shared-1')
      .send({
        challengeType: 'academy',
        challengeId: 'fw-01',
        question: 'Explain firewall rule ordering.',
        history: [],
        stream: false,
      });
    expect(ask1Replay.status).toBe(200);
    expect(ask1Replay.headers['x-idempotent-replay']).toBe('true');
    expect(tutorCalls).toBe(callsBeforeReplay);
    expect((await request(app).get('/api/account/entitlements')).body.tutorQuota.dailyUsed).toBe(1);

    // 3. Ask #2 in Academy (dailyUsed = 2)
    const ask2 = await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'What does an implicit deny do?',
      history: [],
      stream: false,
    });
    expect(ask2.status).toBe(200);
    expect(ask2.body.tutorQuota.dailyUsed).toBe(2);

    // 4. Ask #3 in Dynamic Mode -> shares the same counter (dailyUsed = 3/3)
    const ask3 = await request(app).post('/api/tutor/chat').send({
      challengeType: 'dynamic',
      sessionId: dynSessionId,
      question: 'How does RPKI ROA validation work?',
      history: [],
      stream: false,
    });
    expect(ask3.status).toBe(200);
    expect(ask3.body.tutorQuota.dailyUsed).toBe(3);

    // 5. Ask #4 in Academy -> blocked by shared daily limit (3/3)
    const ask4 = await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'One more question?',
      history: [],
      stream: false,
    });
    expect(ask4.status).toBe(429);
    expect(ask4.body.errorCode).toBe('tutor_quota_exceeded');
    expect(ask4.body.quotaScope).toBe('daily');
    expect(ask4.body.dailyResetAt).toBeTruthy();
  });

  it('6 & 7. Validated pool delivery charges 1 personal allowance with 0 Gemini generation tokens, while failed live gen refunds personal quota', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      fallbackChallengePoolEnabled: true,
      quotaFreeDaily: 3,
      quotaFreeMonthly: 30,
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    let liveGenCalls = 0;

    const mockGemini: GeminiGateway = {
      async generateScenario() {
        liveGenCalls += 1;
        throw new Error('503 UNAVAILABLE');
      },
      async evaluateSubmission() {
        return {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 100,
          feedback: 'Ok',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 50,
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: mockGemini,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics,
      enableFrontendMiddleware: false,
    });

    // 1. Validated pool delivery -> 1 personal allowance, 0 live Gemini API calls/tokens
    const poolRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer free-user-token')
      .send({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        preferValidatedPool: true,
      });
    expect(poolRes.status).toBe(200);
    expect(poolRes.body.servedFromValidatedPool).toBe(true);
    expect(liveGenCalls).toBe(0);
    expect(poolRes.body.quotaRemainingDaily).toBe(2);
    expect((await store.getGlobalGeminiUsage()).dailyRequests).toBe(0);
    expect((await store.getGlobalGeminiUsage()).dailyTokens).toBe(0);

    // 2. Failed live generation (forceFresh=true) -> personal quota refunded cleanly
    const failedLive = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer free-user-token')
      .send({
        difficulty: 'Easy',
        domain: 'Routing Security and BGP',
        forceFresh: true,
      });
    expect(failedLive.status).toBe(502);
    expect(metrics.snapshot().quotaAccounting.refunds.generation).toBe(1);
    const ent = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer free-user-token');
    expect(ent.body.dailyUsed).toBe(1);
    expect(ent.body.monthlyUsed).toBe(1);
  });

  it('9. Partial streaming consistency: abort before 40 usable chars refunds quota, abort after >= 40 usable chars keeps quota committed (prevents bypass abuse)', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({ dataDir, quotaTutorGuestDaily: 3 });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    let mode: 'early_abort' | 'late_abort' = 'early_abort';

    const mockGemini: GeminiGateway = {
      async generateScenario() {
        return makeSampleScenario();
      },
      async evaluateSubmission() {
        return {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 100,
          feedback: 'Ok',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 50,
        };
      },
      async askTutorStream(_params, onDelta) {
        if (mode === 'early_abort') {
          onDelta?.('Checking...'); // < 40 usable non-whitespace chars
          throw new TutorAbortedError();
        }
        onDelta?.(
          'First verify the ACL hit counters and inspect whether a broader permit rule shadows the specific deny rule below it.'
        ); // > 40 usable non-whitespace chars
        throw new TutorAbortedError();
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: mockGemini,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics,
      enableFrontendMiddleware: false,
    });

    // Early abort (< 40 usable chars) -> refunded!
    mode = 'early_abort';
    await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'Help me read ACLs.',
      history: [],
      stream: true,
    });
    expect(metrics.snapshot().quotaAccounting.refunds.tutor).toBe(1);
    expect((await request(app).get('/api/account/entitlements')).body.tutorQuota.dailyUsed).toBe(0);

    // Late abort (>= 40 usable chars already delivered) -> stays committed (prevents cancel-abuse)!
    mode = 'late_abort';
    await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'Explain ACL shadowing.',
      history: [],
      stream: true,
    });
    expect(metrics.snapshot().quotaAccounting.refunds.tutor).toBe(1);
    expect((await request(app).get('/api/account/entitlements')).body.tutorQuota.dailyUsed).toBe(1);
    // Provider usage was never refunded (both attempts counted in global usage)
    expect((await store.getGlobalGeminiUsage()).dailyRequests).toBe(2);
  });

  it('10. Model fallback accounting: 1 user tutor question with primary failure + fallback success charges 1 personal quota and records 2 provider requests & 1 failover in /api/metrics', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModelTutor: 'gemini-3.5-flash-lite',
      geminiFallbackModelsTutor: ['gemini-3.1-flash-lite'],
      geminiTimeoutMs: 500,
      metricsToken: 'operator-secret-token-1234',
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);

    const modelsCalled: string[] = [];
    const streamMock = vi.fn(async (params: { model: string }) => {
      modelsCalled.push(params.model);
      if (params.model === 'gemini-3.5-flash-lite') {
        const err = new Error('503 UNAVAILABLE') as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      return (async function* () {
        yield {
          text: 'Inspect the firewall rule order from top to bottom because first-match wins.',
          usageMetadata: { promptTokenCount: 220, candidatesTokenCount: 80 },
        };
      })();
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

    const gateway = createGeminiGateway(config, logger, metrics, undefined, budgetGuard, {
      generateContentStreamOverride: streamMock as unknown as NonNullable<
        Parameters<typeof createGeminiGateway>[5]
      >['generateContentStreamOverride'],
    });

    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });

    const res = await request(app).post('/api/tutor/chat').send({
      challengeType: 'academy',
      challengeId: 'fw-01',
      question: 'Why does rule order matter?',
      history: [],
      stream: false,
    });
    expect(res.status).toBe(200);
    expect(res.body.model).toBe('gemini-3.1-flash-lite');
    expect(modelsCalled).toEqual(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);

    // Personal quota = 1 (NOT 2!)
    const ent = await request(app).get('/api/account/entitlements');
    expect(ent.body.tutorQuota.dailyUsed).toBe(1);
    expect(ent.body.tutorQuota.monthlyUsed).toBe(1);

    // Operator /api/metrics reflects 2 provider requests, 1 failover, stage breakdown, avg tokens
    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'operator-secret-token-1234');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.metrics.gemini.modelFallbackCount).toBe(1);
    expect(metricsRes.body.metrics.gemini.avgTokensPerTutorResponse).toBe(300);
    expect(metricsRes.body.metrics.gemini.stages.tutoring.requests).toBe(2);
    expect(metricsRes.body.metrics.gemini.stages.tutoring.successes).toBe(1);
    expect(metricsRes.body.metrics.gemini.stages.tutoring.fallbacks).toBe(1);
    expect(metricsRes.body.aiCostSummary.configuredModels.tutor).toBe('gemini-3.5-flash-lite');
    expect(metricsRes.body.globalGeminiUsage.dailyRequests).toBe(2);
  });

  it('11. Concurrency & budget headroom prioritize active Dynamic grading over optional Ask Gemini tutor requests', async () => {
    // Part A: Semaphore reserves 1 slot for high-priority grading when maxConcurrent = 2
    const sem = new ConcurrencySemaphore(2);
    const events: string[] = [];

    await sem.acquire({ priority: 'normal', reserveSlotsForHighPriority: 1 });
    events.push('tutor-1-acquired');
    expect(sem.activeCount).toBe(1);

    // 2nd tutor must wait because 1 slot is reserved for high-priority evaluate
    const tutor2Promise = sem
      .acquire({ priority: 'normal', reserveSlotsForHighPriority: 1 })
      .then(() => events.push('tutor-2-acquired'));

    // High-priority evaluate acquires the reserved slot immediately!
    await sem.acquire({ priority: 'high' });
    events.push('evaluate-acquired');
    expect(sem.activeCount).toBe(2);

    sem.release(); // release evaluate -> active = 1 (still capped for tutor-2)
    await Promise.resolve();
    expect(events).toEqual(['tutor-1-acquired', 'evaluate-acquired']);

    sem.release(); // release tutor-1 -> active = 0 -> wakes tutor-2
    await tutor2Promise;
    expect(events).toEqual(['tutor-1-acquired', 'evaluate-acquired', 'tutor-2-acquired']);
    sem.release();

    // Part B: Budget headroom protects active grading when near global daily request ceiling
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      globalGeminiDailyRequests: 5,
      globalGeminiMonthlyRequests: 100,
      globalGeminiDailyTokens: 100_000,
      globalGeminiMonthlyTokens: 1_000_000,
      geminiReserveTokensEvaluate: 1500,
      geminiReserveTokensTutor: 900,
    });
    const store = new LocalAtomicStore(config);

    // Consume 4 of 5 global daily requests (leaving 1 request reserved for grading headroom)
    for (let i = 0; i < 4; i++) {
      const r = await store.reserveGlobalGeminiAttemptBudget(
        {
          dailyRequestLimit: 5,
          monthlyRequestLimit: 100,
          dailyTokenLimit: 100_000,
          monthlyTokenLimit: 1_000_000,
        },
        500
      );
      expect(r.allowed).toBe(true);
    }

    // Tutor with headroom=1 is blocked cleanly while active grading (headroom=0) succeeds!
    const tutorCheck = await store.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 5,
        monthlyRequestLimit: 100,
        dailyTokenLimit: 100_000,
        monthlyTokenLimit: 1_000_000,
      },
      900,
      { reserveRequestHeadroom: 1, reserveTokenHeadroom: 1500 }
    );
    expect(tutorCheck.allowed).toBe(false);

    const evalCheck = await store.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 5,
        monthlyRequestLimit: 100,
        dailyTokenLimit: 100_000,
        monthlyTokenLimit: 1_000_000,
      },
      1500
    );
    expect(evalCheck.allowed).toBe(true);
  });

  it('13 & 14. Global AI budget exhaustion returns clean app_quota error while Campaign & Academy gameplay stay 100% playable', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({
      dataDir,
      globalGeminiDailyRequests: 1,
      globalGeminiMonthlyRequests: 1,
      globalGeminiDailyTokens: 1000,
      globalGeminiMonthlyTokens: 1000,
      quotaGuestDaily: 0,
      quotaTutorGuestDaily: 0,
      fallbackChallengePoolEnabled: false,
      metricsToken: 'ops-token-global-budget',
    });
    const store = new LocalAtomicStore(config);
    const metrics = new MetricsRegistry();

    // Exhaust global budget completely
    await store.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 1,
        monthlyRequestLimit: 1,
        dailyTokenLimit: 1000,
        monthlyTokenLimit: 1000,
      },
      1000
    );

    const mockGemini: GeminiGateway = {
      async generateScenario() {
        return makeSampleScenario();
      },
      async evaluateSubmission() {
        return {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 100,
          feedback: 'Ok',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 100,
        };
      },
      async askTutorStream() {
        return {
          reply: 'Should not be called when global budget exhausted.',
          tokensUsed: 100,
          promptTokens: 50,
          candidateTokens: 50,
          model: 'gemini-3.5-flash-lite',
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: mockGemini,
      tokenVerifier: makeAuthVerifier(),
      logger: new StructuredLogger(true),
      metrics,
      enableFrontendMiddleware: false,
    });

    // Even a Free user with personal tutor quota gets clean 429 app_quota when global budget is exhausted
    const tutorBlocked = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer free-user-token')
      .send({
        challengeType: 'academy',
        challengeId: 'fw-01',
        question: 'Explain stateful ACLs.',
        history: [],
        stream: false,
      });
    expect(tutorBlocked.status).toBe(429);
    expect(tutorBlocked.body.errorCode).toBe('app_quota');
    expect(tutorBlocked.body.quotaScope).toBe('global_budget');
    expect(tutorBlocked.body.error).toContain('Campaign Mode, Training Academy');
    // Must not expose raw internal token numbers
    expect(tutorBlocked.body.error).not.toMatch(/1000|tokens/i);

    // Verify metrics distinguish appBudgetRejections from providerQuotaFailures
    const ops = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'ops-token-global-budget');
    expect(ops.body.metrics.gemini.appBudgetRejections).toBeGreaterThanOrEqual(1);
    expect(ops.body.metrics.gemini.providerQuotaFailures.total).toBe(0);

    // Training Academy remains 100% playable even when BOTH personal & global AI quotas are exhausted!
    const academyCatalog = await request(app).get('/api/academy/catalog');
    expect(academyCatalog.status).toBe(200);
    expect(academyCatalog.body.challenges.length).toBeGreaterThan(0);

    const academyChallenge = await request(app).get('/api/academy/challenges/fw-01');
    expect(academyChallenge.status).toBe(200);

    const academyHint = await request(app)
      .post('/api/academy/challenges/fw-01/hints')
      .send({ hintIndex: 0 });
    expect(academyHint.status).toBe(200);

    const academySolution = await request(app)
      .post('/api/academy/challenges/fw-01/reveal-solution')
      .send({});
    expect(academySolution.status).toBe(200);
  });

  it('16. Preserves daily/monthly generation, tutor, and global Gemini counters across backend restarts without resetting', async () => {
    const dataDir = createTempDir();
    const config = loadServerConfig({ dataDir });

    const storeBeforeRestart = new LocalAtomicStore(config);
    const genRes = await storeBeforeRestart.reserveGenerationQuota('uid:persist-user', 3, 30);
    await storeBeforeRestart.commitGenerationQuota('uid:persist-user', genRes.reservationId!);
    const tutorRes = await storeBeforeRestart.reserveTutorQuota('uid:persist-user', 10, 100);
    await storeBeforeRestart.commitTutorQuota('uid:persist-user', tutorRes.reservationId!);
    const globalRes = await storeBeforeRestart.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 500,
        monthlyRequestLimit: 10_000,
        dailyTokenLimit: 1_000_000,
        monthlyTokenLimit: 20_000_000,
      },
      1200
    );
    await storeBeforeRestart.reconcileGlobalGeminiAttemptBudget({
      reservedDailyTokens: globalRes.reservedDailyTokens,
      reservedMonthlyTokens: globalRes.reservedMonthlyTokens,
      chargedTokens: 850,
    });

    // Simulate backend restart by instantiating a brand-new LocalAtomicStore against the same dataDir
    const storeAfterRestart = new LocalAtomicStore(config);
    const genQuota = await storeAfterRestart.getUsageQuota('uid:persist-user');
    const tutorQuota = await storeAfterRestart.getTutorUsageQuota('uid:persist-user');
    const globalUsage = await storeAfterRestart.getGlobalGeminiUsage();

    expect(genQuota.dailyCount).toBe(1);
    expect(genQuota.monthlyCount).toBe(1);
    expect(tutorQuota.dailyCount).toBe(1);
    expect(tutorQuota.monthlyCount).toBe(1);
    expect(globalUsage.dailyRequests).toBe(1);
    expect(globalUsage.monthlyRequests).toBe(1);
    expect(globalUsage.dailyTokens).toBe(850);
    expect(globalUsage.monthlyTokens).toBe(850);
  });

  it('17. Deterministic Ask Gemini evidence selection & context pruning trims large multi-artifact prompts while preserving focused lines and anti-spoiler boundaries', () => {
    const evidence = Array.from({ length: 8 }, (_, idx) => ({
      id: `ev-${idx + 1}`,
      label: idx === 5 ? 'Firewall ACL Policy' : `Auxiliary Telemetry ${idx + 1}`,
      category: idx === 5 ? 'Firewall' : 'Logs',
      content: Array.from(
        { length: 60 },
        (_, line) =>
          `entry=${line + 1} host=srv-${idx + 1} msg="routine status heartbeat payload ${'x'.repeat(40)}"`
      ).join('\n'),
    }));

    const params = {
      challengeType: 'dynamic' as const,
      challengeTitle: 'Shadowed Deny Rule Investigation',
      domain: 'Firewall and ACL Security',
      difficulty: 'Hard' as const,
      mode: 'active_learning' as const,
      briefing: 'Traffic to TCP/443 on 10.20.30.40 is bypassing the intended deny rule.',
      objective: 'Find the shadowing ACL entry and explain remediation.',
      evidence,
      revealedHints: ['Inspect rule ordering carefully.'],
      selectedEvidence: {
        artifactId: 'ev-6',
        label: 'Firewall ACL Policy',
        lineNumber: 35,
        excerpt: 'entry=35 host=srv-6',
      },
      history: Array.from({ length: 12 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        text: `Turn ${i + 1}: ${'A'.repeat(900)}`,
      })),
      question: 'Why does line 35 in ev-6 matter for Firewall ACL Policy?',
    };

    const selected = selectRelevantTutorEvidence(params);
    expect(selected.selectedArtifactIds[0]).toBe('ev-6');
    expect(selected.selectedArtifactIds.length).toBeLessThanOrEqual(2);
    expect(selected.focusedArtifactIncluded).toBe(true);
    expect(selected.renderedArtifacts).toContain('L35:');
    expect(selected.artifactIndex).toContain('8. ev-8');

    const sysPrompt = buildTutorSystemPrompt(params);
    expect(sysPrompt).toContain("You are Breachroom's general-purpose AI Assistant.");
    expect(sysPrompt).toContain('Do not claim access to information that has not been provided.');

    const parts = buildTutorUserParts(params);
    const serialized = sysPrompt + JSON.stringify(parts);
    // Pruned payload should stay compact (< 9,000 chars even with 8 huge artifacts + 12 long turns)
    expect(serialized.length).toBeLessThan(9_000);
    // History is compacted by both maxTurns (6) and maxTotalChars (2800): 2 context turns + <=6 history + 1 question
    expect(parts.length).toBeGreaterThanOrEqual(5);
    expect(parts.length).toBeLessThanOrEqual(9);
  });
});
