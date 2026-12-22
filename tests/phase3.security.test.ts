import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { CAMPAIGN_ROOM_SPECS } from '../server/campaignSpecs';
import { loadServerConfig, StartupConfigurationError, validateStartupConfig } from '../server/config';
import { createGeminiGateway, type GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  toRawSelectionTasks,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-p3-test-'));
}

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'valid-user-1') {
      return { uid: 'user-1', email: 'u1@example.com', emailVerified: true, name: 'Operator One' };
    }
    if (token === 'valid-user-2') {
      return { uid: 'user-2', email: 'u2@example.com', emailVerified: true, name: 'Operator Two' };
    }
    throw new Error('Invalid Firebase ID token');
  };
}

const VALID_ROOM_SOLUTIONS: Record<number, Record<string, unknown>> = {
  1: {
    verdicts: {
      'mail-1': 'phishing',
      'mail-2': 'safe',
      'mail-3': 'phishing',
      'mail-4': 'phishing',
    },
    isolatedDomain: 'rnicrosoft-sso.com',
  },
  2: {
    duplicatePassword: 'password',
    algorithm: 'argon2id',
    perUserSalt: true,
    argon2MemoryMiB: 64,
    argon2Iterations: 3,
    argon2Parallelism: 1,
  },
  3: {
    rules: [
      { id: 'r-https', action: 'ALLOW' },
      { id: 'r-ssh-vpn', action: 'ALLOW' },
      { id: 'r-any', action: 'DENY' },
      { id: 'r-smb', action: 'DENY' },
      { id: 'r-catchall', action: 'DENY' },
    ],
  },
  4: {
    flaggedFrameIds: [5, 6],
    overrideKey: 'GATE-7492',
  },
  5: {
    exploitPayload: "' OR '1'='1",
    selectedPatch: 'prepared',
    strictValidation: true,
  },
  6: {
    actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
    pinPrefix: '7c4a8d09',
  },
  7: {
    revokedIds: ['sess-2', 'sess-3'],
    jwtPolicy: 'strict_rs256_es256',
    validateClaims: true,
    mfaPolicy: 'fido2_webauthn',
    rotateCredentials: true,
  },
  8: {
    isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
    shadowCmd: 'vssadmin',
    preserveEvidence: true,
    validateBackups: true,
  },
  9: {
    blockLinkLocal: true,
    imdsVersion: 'v2',
    revokeCompromisedCreds: true,
    iamAction: 's3_get',
    iamResource: 'specific_bucket',
  },
  10: {
    selectedArtifact: 'auth-helper-2.4.1.tgz',
    hashPrefix: '9f8e7d',
    c2Domain: 'exfil-vault.badc2.net',
    sinkholeEnabled: true,
    rotatePipelineSecrets: true,
    rebuildAffectedDeployments: true,
  },
};

describe('Phase 3 Production Hardening: Campaign Integrity, AI Budgets, Persistence & Safeguards', () => {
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
    store?: LocalAtomicStore;
  } = {}) {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 10,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
      rateLimitGenPerMin: 50,
      rateLimitEvalPerMin: 50,
      ...opts.configOverrides,
    });
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const store = opts.store ?? new LocalAtomicStore(config);
    const gemini = opts.gemini ?? {
      async generateScenario({ domain }) {
        return {
          title: 'Default Scenario',
          domain: domain || 'Identity & JWT',
          briefing: 'Briefing',
          objective: 'Objective',
          evidence: [
            { id: '1', label: 'A', category: 'Log', content: 'x' },
            { id: '2', label: 'B', category: 'Log', content: 'y' },
          ],
          hints: ['H1', 'H2', 'H3'],
          expectedAnswer: 'Answer',
          evaluationCriteria: ['C1', 'C2'],
          explanation: 'Explanation',
          tokensUsed: 100,
        };
      },
      async evaluateSubmission() {
        return {
          correct: true,
          scorePercent: 90,
          feedback: 'Good',
          keyPointsCovered: ['C1'],
          keyPointsMissed: [],
          tokensUsed: 80,
        };
      },
    };
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });
    return { app, config, store, metrics, logger, dataDir };
  }

  it('Priority 1.1: validates all 10 campaign rooms sequentially through server sessions and unlocks all achievements', async () => {
    const { app } = await buildTestApp();

    // Unauthenticated campaign session creation is rejected
    expect((await request(app).post('/api/campaign/rooms/1/session').send({})).status).toBe(401);

    // Unauthorized Room 2 progression before clearing Room 1 is blocked (403)
    expect(
      (
        await request(app)
          .post('/api/campaign/rooms/2/session')
          .set('Authorization', 'Bearer valid-user-1')
          .send({})
      ).status
    ).toBe(403);

    for (let roomId = 1; roomId <= 10; roomId++) {
      const sess = await request(app)
        .post(`/api/campaign/rooms/${roomId}/session`)
        .set('Authorization', 'Bearer valid-user-1')
        .send({});
      expect(sess.status).toBe(200);
      expect(sess.body.sessionId).toBeTruthy();

      // Reject forged/incorrect solution with 422
      const badComplete = await request(app)
        .post(`/api/campaign/rooms/${roomId}/complete`)
        .set('Authorization', 'Bearer valid-user-1')
        .send({
          sessionId: sess.body.sessionId,
          solution: { forged: true },
        });
      expect(badComplete.status).toBe(422);

      // Submit valid authoritative solution
      const okComplete = await request(app)
        .post(`/api/campaign/rooms/${roomId}/complete`)
        .set('Authorization', 'Bearer valid-user-1')
        .send({
          sessionId: sess.body.sessionId,
          solution: VALID_ROOM_SOLUTIONS[roomId],
          // Forged telemetry must be ignored
          elapsedSeconds: 9999,
          hintsUsed: 0,
          mistakes: 0,
          score: 999999,
        });
      expect(okComplete.status, `room ${roomId}: ${JSON.stringify(okComplete.body)}`).toBe(200);
      expect(okComplete.body.roomScore).toBeLessThan(999999);
      expect(okComplete.body.progress.completedRooms[String(roomId)].verified).toBe(true);
    }

    const prog = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer valid-user-1');
    expect(prog.status).toBe(200);
    expect(Object.keys(prog.body.progress.completedRooms)).toHaveLength(10);
    expect(prog.body.progress.unlockedAchievements).toContain('grand_escape');
    expect(prog.body.progress.unlockedAchievements).toContain('apt_hunter');
  });

  it('Priority 1.2: enforces server hints/mistakes tracking and blocks replay, cross-user session theft, and expired sessions', async () => {
    const { app, store, config } = await buildTestApp({
      configOverrides: { campaignSessionTtlMs: 60_000 },
    });

    const sess = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    const sessionId = sess.body.sessionId as string;

    // Cross-user hint/mistake/completion blocked (403)
    expect(
      (
        await request(app)
          .post(`/api/campaign/sessions/${sessionId}/hints`)
          .set('Authorization', 'Bearer valid-user-2')
          .send({})
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/campaign/rooms/1/complete')
          .set('Authorization', 'Bearer valid-user-2')
          .send({ sessionId, solution: VALID_ROOM_SOLUTIONS[1] })
      ).status
    ).toBe(403);

    // Reveal 2 hints and trigger 1 invalid solution (+1 mistake via 422, +1 mistake via endpoint)
    const h1 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/hints`)
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    expect(h1.status).toBe(200);
    expect(h1.body.hintsRevealed).toBe(1);

    const h2 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/hints`)
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    expect(h2.status).toBe(200);
    expect(h2.body.hintsRevealed).toBe(2);

    const m1 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/mistake`)
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    expect(m1.status).toBe(200);
    expect(m1.body.mistakes).toBe(1);

    const badSub = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ sessionId, solution: { verdicts: {}, isolatedDomain: 'wrong.com' } });
    expect(badSub.status).toBe(422);

    // Complete with valid solution while forging hintsUsed=0, mistakes=0, score=50000
    const comp = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-user-1')
      .send({
        sessionId,
        solution: VALID_ROOM_SOLUTIONS[1],
        hintsUsed: 0,
        mistakes: 0,
        score: 50000,
      });
    expect(comp.status).toBe(200);
    expect(comp.body.hintsUsed).toBe(2);
    expect(comp.body.mistakes).toBe(2);
    // 2 hints (-150) and 2 mistakes (-80) deducted from max Room 1 score (<= 1238 - 230 = 1008)
    expect(comp.body.roomScore).toBeLessThanOrEqual(1008);

    // Replay attack on already completed sessionId -> 409 Conflict, attempts untouched
    const replay = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ sessionId, solution: VALID_ROOM_SOLUTIONS[1] });
    expect(replay.status).toBe(409);

    const prog = await store.getUserProgress('user-1');
    expect(prog).not.toBeNull();
    expect(prog!.completedRooms[1].attempts).toBe(1);

    // Expired campaign session -> 410 Gone
    const expiredStarted = await store.startCampaignSession({
      uid: 'user-1',
      roomId: 1,
      sessionTtlMs: 50,
      nowMs: Date.now() - 10_000,
    });
    expect(expiredStarted.session?.sessionId).toBeTruthy();
    const expiredComplete = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-user-1')
      .send({
        sessionId: expiredStarted.session!.sessionId,
        solution: VALID_ROOM_SOLUTIONS[1],
      });
    expect(expiredComplete.status).toBe(410);
    expect(config.campaignSessionTtlMs).toBe(60_000);
  });

  it('Priority 1.3: keeps migrated local progress unverified (excluded from competitive leaderboard until solved via server)', async () => {
    const { app } = await buildTestApp();

    // Migrate local progress with impossibly high score for Room 1
    const mig = await request(app)
      .post('/api/account/migrate-progress')
      .set('Authorization', 'Bearer valid-user-1')
      .send({
        callsign: 'Migrated_Op',
        completedRooms: {
          1: {
            roomId: 1,
            bestScore: 99999,
            bestTimeSeconds: 5,
            hintsUsed: 0,
            attempts: 1,
            completedAt: new Date().toISOString(),
          },
        },
        readIntelIds: ['intel-01'],
      });
    expect(mig.status).toBe(200);
    expect(mig.body.progress.completedRooms['1'].verified).toBe(false);

    // Publishing leaderboard ignores unverified migrated rooms (0 verified rooms => not ranked / not published)
    const lbBefore = await request(app)
      .post('/api/leaderboard')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ callsign: 'Migrated_Op' });
    expect(lbBefore.status).toBe(200);
    expect(lbBefore.body.entries).toHaveLength(0);

    // Starting Room 2 without server-verified Room 1 is blocked (migrated Room 1 does not grant ranked progression)
    const room2Blocked = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    expect(room2Blocked.status).toBe(403);

    // Completing Room 1 with a server session replaces the unverified migrated entry cleanly
    const s1 = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    const c1 = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-user-1')
      .send({ sessionId: s1.body.sessionId, solution: VALID_ROOM_SOLUTIONS[1] });
    expect(c1.status).toBe(200);
    expect(c1.body.progress.completedRooms['1'].verified).toBe(true);
    expect(c1.body.progress.completedRooms['1'].bestScore).toBeLessThan(CAMPAIGN_ROOM_SPECS[1].basePoints + 500);

    const lbAfter = await request(app).get('/api/leaderboard');
    expect(lbAfter.body.entries).toHaveLength(1);
    expect(lbAfter.body.entries[0].roomsCleared).toBe(1);
    expect(lbAfter.body.entries[0].score).toBe(c1.body.progress.completedRooms['1'].bestScore);
  });

  it('Priority 2: enforces atomic per-attempt global AI budgets across internal retries, concurrency, timeouts, and malformed responses', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      aiReviewMode: 'off',
      globalGeminiDailyRequests: 2,
      globalGeminiMonthlyRequests: 10,
      globalGeminiDailyTokens: 2000,
      globalGeminiMonthlyTokens: 5000,
      geminiReserveTokensGenerate: 700,
      geminiFailureTokenFloor: 150,
      geminiTimeoutMs: 40,
      maxConcurrentGemini: 3,
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const budgetGuard = {
      async reserveAttempt(reserveTokens: number) {
        return store.reserveGlobalGeminiAttemptBudget(
          {
            dailyRequestLimit: config.globalGeminiDailyRequests,
            monthlyRequestLimit: config.globalGeminiMonthlyRequests,
            dailyTokenLimit: config.globalGeminiDailyTokens,
            monthlyTokenLimit: config.globalGeminiMonthlyTokens,
          },
          reserveTokens
        );
      },
      async reconcileAttempt(params: {
        reservedDailyTokens: number;
        reservedMonthlyTokens: number;
        chargedTokens: number;
      }) {
        await store.reconcileGlobalGeminiAttemptBudget(params);
      },
    };

    // A) Retry scenario: attempt 1 times out (no usageMetadata), attempt 2 returns malformed JSON
    let attemptCount = 0;
    const gw1 = createGeminiGateway(
      config,
      logger,
      metrics,
      async () => {
        attemptCount += 1;
        if (attemptCount === 1) {
          await new Promise((r) => setTimeout(r, 120));
          return { text: '{}' } as never;
        }
        return {
          text: '{invalid-json',
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60 },
        } as never;
      },
      budgetGuard
    );

    // runWithRetry uses maxRetries=1 => consumes BOTH allowed global request slots (1 + 1 = 2)!
    await expect(gw1.generateScenario({ difficulty: 'Easy', avoidTitles: [] })).rejects.toThrow();
    expect(attemptCount).toBe(2);
    expect(metrics.geminiTimeoutFailures).toBe(1);
    expect(metrics.geminiMalformedFailures).toBe(1);
    expect(metrics.geminiConservativeTokensCharged).toBeGreaterThanOrEqual(150 + 180);

    const usageAfter = await store.getGlobalGeminiUsage();
    expect(usageAfter.dailyRequests).toBe(2);
    expect(usageAfter.dailyTokens).toBeGreaterThanOrEqual(330);

    // 3rd call must be blocked immediately before invoking SDK because both global slots were consumed
    let thirdInvoked = false;
    const gwBlocked = createGeminiGateway(
      config,
      logger,
      metrics,
      async () => {
        thirdInvoked = true;
        return { text: '{}' } as never;
      },
      budgetGuard
    );
    await expect(gwBlocked.generateScenario({ difficulty: 'Easy', avoidTitles: [] })).rejects.toThrow(
      /Application-wide daily AI request ceiling/
    );
    expect(thirdInvoked).toBe(false);

    // B) Concurrent atomic token reservation prevents overshoot under Promise.all
    const dataDir2 = createTempDir();
    tempDirs.push(dataDir2);
    const cfg2 = loadServerConfig({
      dataDir: dataDir2,
      aiReviewMode: 'off',
      globalGeminiDailyRequests: 50,
      globalGeminiDailyTokens: 1000, // Reserve 700 => only 1 concurrent call fits inside 1000
      globalGeminiMonthlyTokens: 5000,
      geminiReserveTokensGenerate: 700,
      maxConcurrentGemini: 4,
    });
    const store2 = new LocalAtomicStore(cfg2);
    const guard2 = {
      reserveAttempt: (reserveTokens: number) =>
        store2.reserveGlobalGeminiAttemptBudget(
          {
            dailyRequestLimit: cfg2.globalGeminiDailyRequests,
            monthlyRequestLimit: cfg2.globalGeminiMonthlyRequests,
            dailyTokenLimit: cfg2.globalGeminiDailyTokens,
            monthlyTokenLimit: cfg2.globalGeminiMonthlyTokens,
          },
          reserveTokens
        ),
      reconcileAttempt: (p: { reservedDailyTokens: number; reservedMonthlyTokens: number; chargedTokens: number }) =>
        store2.reconcileGlobalGeminiAttemptBudget(p),
    };
    const gwConcurrent = createGeminiGateway(
      cfg2,
      new StructuredLogger(true),
      new MetricsRegistry(),
      async () => {
        await new Promise((r) => setTimeout(r, 30));
        return {
          text: JSON.stringify({
            title: 'Conc Incident',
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
            explanation: 'Exp',
            selectionTasks: toRawSelectionTasks(
              SAMPLE_DYNAMIC_SELECTION_FIELDS,
              SAMPLE_DYNAMIC_SELECTION_RULES
            ),
          }),
          usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 250 },
        } as never;
      },
      guard2
    );

    const concurrentResults = await Promise.allSettled([
      gwConcurrent.generateScenario({ difficulty: 'Easy', avoidTitles: [] }),
      gwConcurrent.generateScenario({ difficulty: 'Easy', avoidTitles: [] }),
      gwConcurrent.generateScenario({ difficulty: 'Easy', avoidTitles: [] }),
    ]);
    const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled');
    const rejected = concurrentResults.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(2);
    expect((await store2.getGlobalGeminiUsage()).dailyTokens).toBe(500);
  });

  it('Priority 3.1: cleans up expired sessions, rate limits, and obsolete quotas while preserving __global_gemini__ and active records', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({ dataDir, quotaRetentionDays: 30 });
    const store = new LocalAtomicStore(config);
    const now = Date.now();

    // Seed expired and active dynamic & campaign sessions
    await store.createDynamicSession({
      sessionId: '33333333-3333-4333-8333-333333333333',
      ownerType: 'guest',
      ownerId: 'g1',
      createdAt: now - 100_000,
      expiresAt: now - 5_000,
      difficulty: 'Easy',
      domain: 'Identity & JWT',
      title: 'Expired Dyn',
      briefing: 'b',
      objective: 'o',
      evidence: [],
      hints: ['1', '2', '3'],
      hintsRevealed: 0,
      expectedAnswer: 'a',
      evaluationCriteria: ['c1', 'c2'],
      explanation: 'e',
      maxScore: 1000,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });
    await store.createDynamicSession({
      sessionId: '44444444-4444-4444-8444-444444444444',
      ownerType: 'guest',
      ownerId: 'g1',
      createdAt: now,
      expiresAt: now + 60_000,
      difficulty: 'Easy',
      domain: 'Identity & JWT',
      title: 'Active Dyn',
      briefing: 'b',
      objective: 'o',
      evidence: [],
      hints: ['1', '2', '3'],
      hintsRevealed: 0,
      expectedAnswer: 'a',
      evaluationCriteria: ['c1', 'c2'],
      explanation: 'e',
      maxScore: 1000,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });

    const activeCampaign = await store.startCampaignSession({
      uid: 'user-1',
      roomId: 1,
      sessionTtlMs: 60_000,
      nowMs: now,
    });
    const expiredCampaign = await store.startCampaignSession({
      uid: 'user-1',
      roomId: 1,
      sessionTtlMs: 1000,
      nowMs: now - 100_000,
    });

    // Consume rate limits & global/user quotas
    await store.consumeRateLimit('expired-bucket', 5, 30);
    await new Promise((r) => setTimeout(r, 80));
    await store.consumeRateLimit('active-bucket', 5, 60_000);

    await store.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 100,
        monthlyRequestLimit: 100,
        dailyTokenLimit: 10000,
        monthlyTokenLimit: 10000,
      },
      10
    );
    await store.checkAndConsumeGenerationQuota('guest:old', 5, 20, 5);

    // First clean up expired sessions & rate limits
    const summary1 = await store.cleanupExpiredRecords({ nowMs: Date.now() });
    expect(summary1.deletedDynamicSessions).toBe(1);
    expect(summary1.deletedCampaignSessions).toBe(1);
    expect(summary1.deletedRateLimits).toBe(1);
    expect(summary1.deletedUsageQuotas).toBe(0);

    // Manually age guest:old quota past retentionDays in JSON array store and verify cleanup preserves __global_gemini__
    const quotasFile = path.join(dataDir, 'usage-quotas.json');
    const rawQuotas = JSON.parse(fs.readFileSync(quotasFile, 'utf-8')) as Array<{
      subjectKey: string;
      expiresAt?: number;
      updatedAt: string;
    }>;
    const guestOld = rawQuotas.find((q) => q.subjectKey === 'guest:old');
    const globalQuota = rawQuotas.find((q) => q.subjectKey === '__global_gemini__');
    expect(guestOld).toBeDefined();
    expect(globalQuota).toBeDefined();
    guestOld!.expiresAt = now - 1_000;
    guestOld!.updatedAt = new Date(now - 45 * 86_400_000).toISOString();
    globalQuota!.updatedAt = new Date(now - 45 * 86_400_000).toISOString();
    fs.writeFileSync(quotasFile, JSON.stringify(rawQuotas, null, 2));

    const reloadedStore = new LocalAtomicStore(config);
    const summary2 = await reloadedStore.cleanupExpiredRecords({ nowMs: Date.now() });
    expect(summary2.deletedUsageQuotas).toBe(1);

    // Verify expired vs active dynamic/campaign sessions via store APIs
    expect(await store.revealDynamicHint('33333333-3333-4333-8333-333333333333', 'guest', 'g1')).toEqual({
      status: 'not_found',
    });
    expect((await store.revealDynamicHint('44444444-4444-4444-8444-444444444444', 'guest', 'g1')).status).toBe('ok');

    expect(await store.revealCampaignHint(expiredCampaign.session!.sessionId, 'user-1')).toEqual({
      status: 'not_found',
    });
    expect((await store.revealCampaignHint(activeCampaign.session!.sessionId, 'user-1')).status).toBe('ok');

    const remainingQuotas = JSON.parse(fs.readFileSync(quotasFile, 'utf-8')) as Array<{ subjectKey: string }>;
    expect(remainingQuotas.find((q) => q.subjectKey === 'guest:old')).toBeUndefined();
    expect(remainingQuotas.find((q) => q.subjectKey === '__global_gemini__')).toBeDefined();
  });

  it('Priority 3.2: blocks multi-instance production startup with local persistence while allowing dev and verified Firestore Admin', () => {
    const devMulti = loadServerConfig({
      nodeEnv: 'development',
      multiInstance: true,
      firestoreAdminEnabled: false,
    });
    expect(() => validateStartupConfig(devMulti)).not.toThrow();

    const prodCloudRunLocal = loadServerConfig({
      nodeEnv: 'production',
      multiInstance: true,
      firestoreAdminEnabled: false,
      allowLocalPersistenceInProduction: false,
    });
    expect(() => validateStartupConfig(prodCloudRunLocal)).toThrow(StartupConfigurationError);

    const prodExplicitOverride = loadServerConfig({
      nodeEnv: 'production',
      multiInstance: true,
      firestoreAdminEnabled: false,
      allowLocalPersistenceInProduction: true,
    });
    expect(() => validateStartupConfig(prodExplicitOverride)).not.toThrow();

    const prodFirestoreAdmin = loadServerConfig({
      nodeEnv: 'production',
      multiInstance: true,
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-prod',
    });
    expect(() => validateStartupConfig(prodFirestoreAdmin)).not.toThrow();

    const cloudRunSingleInstance = loadServerConfig({
      nodeEnv: 'production',
      multiInstance: false,
      firestoreAdminEnabled: false,
      allowLocalPersistenceInProduction: false,
    });
    const cloudRunValidation = validateStartupConfig(cloudRunSingleInstance, {
      NODE_ENV: 'production',
      K_SERVICE: 'breachroom',
    });
    expect(cloudRunValidation.warnings.length).toBeGreaterThan(0);
    expect(cloudRunValidation.warnings[0]).toContain('Cloud Run');
  });

  it('Priority 3.3: handles database failure cleanly on campaign session endpoints without leaking stack traces', async () => {
    const { app, store } = await buildTestApp();
    vi.spyOn(store, 'startCampaignSession').mockRejectedValueOnce(new Error('DB connection reset: internal-dsn-secret'));

    const res = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-user-1')
      .send({});
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Internal server error.' });
    expect(JSON.stringify(res.body)).not.toContain('internal-dsn-secret');
  });
});
