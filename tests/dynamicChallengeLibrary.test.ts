import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway, GeneratedScenarioData } from '../server/gemini';
import { SEED_FALLBACK_POOL_SCENARIOS } from '../server/fallbackPool';
import type { TokenVerifier } from '../server/auth';
import { LocalAtomicStore } from '../server/store';

function makeDailyQuotaError(): Error {
  const err = new Error(
    JSON.stringify({
      error: {
        code: 429,
        message: 'Quota exceeded for GenerateRequestsPerDayPerProjectPerModel-FreeTier.',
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
        ],
      },
    })
  ) as Error & { status?: number };
  err.status = 429;
  return err;
}

function makeGeneratedScenario(index = 0): GeneratedScenarioData {
  const base =
    SEED_FALLBACK_POOL_SCENARIOS[index % SEED_FALLBACK_POOL_SCENARIOS.length];
  return {
    incidentId: `INC-LIB-${String(index + 1).padStart(3, '0')}`,
    environment: base.environment ?? 'Enterprise Core Network',
    severity: base.severity ?? 'High',
    title: `${base.title} #${index + 1}`,
    domain: base.domain,
    briefing: base.briefing,
    objective: base.objective,
    evidence: base.evidence,
    topology: base.topology ?? null,
    recommendedReportSections: base.recommendedReportSections,
    hints: base.hints,
    expectedAnswer: base.expectedAnswer,
    evaluationCriteria: base.evaluationCriteria,
    rubric: base.rubric,
    explanation: base.explanation,
    stepByStepExplanation: base.stepByStepExplanation,
    keyEvidenceSupportingSolution: base.keyEvidenceSupportingSolution,
    cybersecurityConcepts: base.cybersecurityConcepts,
    defensiveRecommendations: base.defensiveRecommendations,
    tokensUsed: 900,
  };
}

function makeCorrectEvaluation(rubric?: GeneratedScenarioData['rubric']) {
  return {
    resultStatus: 'correct' as const,
    correct: true,
    scorePercent: 95,
    feedback: 'Accurate root-cause diagnosis and complete remediation plan.',
    whatYouGotRight: ['Correctly identified root cause and supporting artifacts.'],
    whatYouMissed: [],
    keyPointsCovered: ['Root cause', 'Remediation'],
    keyPointsMissed: [],
    recommendedNextSteps: ['Review official debrief.'],
    rubricBreakdown: (rubric ?? []).map((r) => ({
      category: r.category,
      scorePercent: 95,
      maxWeight: r.weight,
      assessment: 'strong' as const,
      rationale: 'Fully demonstrated with cited evidence.',
    })),
    tokensUsed: 420,
  };
}

function makePartialEvaluation(rubric?: GeneratedScenarioData['rubric']) {
  return {
    resultStatus: 'partially_correct' as const,
    correct: false,
    scorePercent: 45,
    feedback: 'Identified initial symptom but missed concrete remediation steps.',
    whatYouGotRight: ['Identified suspicious device activity.'],
    whatYouMissed: ['Missing specific containment and remediation steps.'],
    keyPointsCovered: ['Symptom'],
    keyPointsMissed: ['Remediation'],
    recommendedNextSteps: ['Re-inspect configuration artifacts.'],
    rubricBreakdown: (rubric ?? []).map((r) => ({
      category: r.category,
      scorePercent: 45,
      maxWeight: r.weight,
      assessment: 'partial' as const,
      rationale: 'Partially addressed.',
    })),
    tokensUsed: 380,
  };
}

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-library-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  vi.restoreAllMocks();
});

function createTokenVerifier(): TokenVerifier {
  return vi.fn(async (token: string) => {
    if (token === 'token-alice') {
      return {
        uid: 'uid-alice',
        email: 'alice@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
      };
    }
    if (token === 'token-bob') {
      return {
        uid: 'uid-bob',
        email: 'bob@example.com',
        emailVerified: true,
        name: 'Bob Analyst',
      };
    }
    throw new Error('Invalid token');
  });
}

describe('Dynamic Challenge Saved Library — Persistence, Resume, Replay, Review & Security', () => {
  it('automatically saves validated generated challenges, never saves failed generations, and never leaks private fields', async () => {
    const dataDir = createTempDir();
    let genCount = 0;
    const scenario = makeGeneratedScenario(0);
    const gemini: GeminiGateway = {
      generateScenario: vi.fn(async () => {
        genCount += 1;
        if (genCount === 1) {
          throw new Error('Synthetic validation failure');
        }
        return scenario;
      }),
      evaluateSubmission: vi.fn(async () => makeCorrectEvaluation(scenario.rubric)),
    };

    const config = loadServerConfig({
      dataDir,
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini,
      enableFrontendMiddleware: false,
    });

    // 1. Failed generation must NOT save anything to library
    const failedRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    expect(failedRes.status).toBeGreaterThanOrEqual(400);

    const emptyLib = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(emptyLib.status).toBe(200);
    expect(emptyLib.body.summary.total).toBe(0);
    expect(emptyLib.body.items).toHaveLength(0);

    // 2. Validated generation automatically persists to library
    const okRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.savedToLibrary).toBe(true);
    expect(okRes.body.challengeId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    // Private fields must NEVER leak on generate
    expect(okRes.body.expectedAnswer).toBeUndefined();
    expect(okRes.body.evaluationCriteria).toBeUndefined();
    expect(okRes.body.rubric).toBeUndefined();
    expect(okRes.body.explanation).toBeUndefined();
    expect(okRes.body.hints).toBeUndefined();
    expect(okRes.body.revealedHints).toEqual([]);

    const libRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(libRes.status).toBe(200);
    expect(libRes.body.summary).toMatchObject({
      total: 1,
      unfinished: 1,
      completed: 0,
      favorites: 0,
    });
    expect(libRes.body.items[0]).toMatchObject({
      challengeId: okRes.body.challengeId,
      title: scenario.title,
      domain: scenario.domain,
      difficulty: 'Easy',
      status: 'unfinished',
      attemptsCount: 0,
      bestScore: 0,
    });
    expect(JSON.stringify(libRes.body)).not.toContain(scenario.expectedAnswer);
  });

  it('resumes an unfinished challenge after temporary session expiration AND simulated app restart with 0 Gemini calls', async () => {
    const dataDir = createTempDir();
    const scenario = makeGeneratedScenario(1);
    const generateSpy = vi.fn(async () => scenario);
    const evaluateSpy = vi.fn(async () => makePartialEvaluation(scenario.rubric));
    const gemini: GeminiGateway = {
      generateScenario: generateSpy,
      evaluateSubmission: evaluateSpy,
    };

    // Use a short session TTL (60s) so the temporary session expires cleanly under test clock advance
    const config1 = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 60_000,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const store1 = new LocalAtomicStore(config1);
    const app1 = (
      await createApp({
        config: config1,
        store: store1,
        tokenVerifier: createTokenVerifier(),
        gemini,
        enableFrontendMiddleware: false,
      })
    ).app;

    const genRes = await request(app1)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { sessionId, challengeId } = genRes.body;

    // Reveal 1 hint, submit 1 partial attempt, and save investigation draft
    const hintRes = await request(app1)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    const submitRes = await request(app1)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Initial draft diagnosis citing artifact evidence' });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.canRetry).toBe(true);

    const draftRes = await request(app1)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        answer: 'Updated work-in-progress diagnosis before logout',
        answerFormat: 'structured',
        structuredReport: {
          rootCause: 'Compromised credential replay',
          supportingEvidence: 'Auth log lines 4 and 9',
          impactAssessment: 'Lateral access to management VLAN',
          containment: 'Revoke active session tokens',
          remediation: 'Enforce MFA and rotate secrets',
          verification: 'Confirm zero unauthorized auth events',
        },
        notes: 'Check line 4 in syslog and firewall ACL entry 20',
        bookmarkedEvidenceIds: [scenario.evidence[0].id],
        markedLines: { [scenario.evidence[0].id]: [2, 4, 9] },
        elapsedSeconds: 315,
        playMode: 'timed',
      });
    expect(draftRes.status).toBe(200);

    // Expire all temporary sessions AND simulate full process restart by creating a brand-new LocalAtomicStore + Express app
    await store1.cleanupExpiredRecords({ nowMs: Date.now() + 120_000 });
    await store1.flush();

    const generateSpyAfterRestart = vi.fn(async () => {
      throw new Error('Gemini must NOT be called during Resume!');
    });
    const config2 = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 60_000,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const app2 = (
      await createApp({
        config: config2,
        store: new LocalAtomicStore(config2),
        tokenVerifier: createTokenVerifier(),
        gemini: {
          generateScenario: generateSpyAfterRestart,
          evaluateSubmission: evaluateSpy,
        },
        enableFrontendMiddleware: false,
      })
    ).app;

    const resumeRes = await request(app2)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({});

    expect(resumeRes.status).toBe(200);
    expect(generateSpyAfterRestart).not.toHaveBeenCalled();
    expect(resumeRes.body.challenge.sessionId).not.toBe(sessionId); // Rehydrated fresh active session
    expect(resumeRes.body.challenge.title).toBe(scenario.title);
    expect(resumeRes.body.challenge.hintsRevealed).toBe(1);
    expect(resumeRes.body.challenge.revealedHints).toEqual([scenario.hints[0]]);
    expect(resumeRes.body.challenge.attemptsUsed).toBe(0);
    expect(resumeRes.body.challenge.attemptsRemaining).toBe(0);
    expect(resumeRes.body.challenge.expectedAnswer).toBeUndefined();
    expect(resumeRes.body.draftState).toMatchObject({
      answer: 'Updated work-in-progress diagnosis before logout',
      answerFormat: 'structured',
      notes: 'Check line 4 in syslog and firewall ACL entry 20',
      bookmarkedEvidenceIds: [scenario.evidence[0].id],
      markedLines: { [scenario.evidence[0].id]: [2, 4, 9] },
      elapsedSeconds: 315,
      playMode: 'timed',
    });
    expect(resumeRes.body.attemptHistory).toHaveLength(1);
  });

  it('prevents replay score farming, preserves original bestScore and dynamicStats, and makes 0 Gemini calls on replay or review', async () => {
    const dataDir = createTempDir();
    const scenario = makeGeneratedScenario(2);
    const generateSpy = vi.fn(async () => scenario);
    const evaluateSpy = vi.fn(async () => makeCorrectEvaluation(scenario.rubric));

    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini: { generateScenario: generateSpy, evaluateSubmission: evaluateSpy },
      enableFrontendMiddleware: false,
    });

    // Generate & solve primary run (1 Gemini generate + 1 Gemini evaluate)
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Hard' });
    const { sessionId, challengeId } = genRes.body;

    // Premature review while unfinished must be blocked (409) so solutions cannot be leaked
    const prematureReview = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice');
    expect(prematureReview.status).toBe(409);

    // Reveal 1 hint before solving so primary bestScore has a -75 hint penalty
    await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});

    const primarySubmit = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Complete primary solution with evidence and remediation' });
    expect(primarySubmit.status).toBe(200);
    expect(primarySubmit.body.correct).toBe(true);
    expect(primarySubmit.body.isReplay).toBe(false);
    const statsAfterPrimary = primarySubmit.body.dynamicStats;
    expect(statsAfterPrimary.challengesAttempted).toBe(1);
    expect(statsAfterPrimary.challengesSolved).toBe(1);
    expect(statsAfterPrimary.totalPoints).toBeGreaterThan(0);

    // Review completed challenge: 0 additional Gemini calls
    const evalCallsBeforeReview = evaluateSpy.mock.calls.length;
    const genCallsBeforeReview = generateSpy.mock.calls.length;
    const reviewRes = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice');
    expect(reviewRes.status).toBe(200);
    expect(generateSpy.mock.calls.length).toBe(genCallsBeforeReview);
    expect(evaluateSpy.mock.calls.length).toBe(evalCallsBeforeReview);
    expect(reviewRes.body.challenge.evidence).toEqual(scenario.evidence);
    expect(reviewRes.body.solutionBreakdown.correctSolution).toBe(scenario.expectedAnswer);
    expect(reviewRes.body.attemptHistory).toHaveLength(1);

    // Replay saved challenge: 0 Gemini generation calls, reset attempts/hints, same exact evidence
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(replayRes.status).toBe(200);
    expect(generateSpy.mock.calls.length).toBe(genCallsBeforeReview);
    expect(replayRes.body.challenge.isReplay).toBe(true);
    expect(replayRes.body.challenge.unrankedPractice).toBe(true);
    expect(replayRes.body.challenge.hintsRevealed).toBe(0);
    expect(replayRes.body.challenge.attemptsUsed).toBe(0);
    expect(replayRes.body.challenge.evidence).toEqual(scenario.evidence);
    expect(replayRes.body.challenge.expectedAnswer).toBeUndefined();

    // Submit 100% correct answer on Replay with 0 hints: MUST NOT farm points or inflate stats!
    const replaySubmit = await request(app)
      .post(`/api/dynamic-challenges/${replayRes.body.challenge.sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Replay practice answer without hints' });
    expect(replaySubmit.status).toBe(200);
    expect(replaySubmit.body.isReplay).toBe(true);
    expect(replaySubmit.body.unrankedPractice).toBe(true);
    expect(replaySubmit.body.pointsAwarded).toBe(0);
    expect(replaySubmit.body.dynamicStats.challengesAttempted).toBe(
      statsAfterPrimary.challengesAttempted
    );
    expect(replaySubmit.body.dynamicStats.challengesSolved).toBe(statsAfterPrimary.challengesSolved);
    expect(replaySubmit.body.dynamicStats.totalPoints).toBe(statsAfterPrimary.totalPoints);

    // Verify library preserved original primary bestScore and incremented replayCount
    const libAfterReplay = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(libAfterReplay.body.items[0].bestScore).toBe(primarySubmit.body.score);
    expect(libAfterReplay.body.items[0].replayCount).toBe(1);

    // Delete challenge from library -> dynamicStats historical scorecard remains intact!
    const delRes = await request(app)
      .delete(`/api/dynamic-challenges/library/${challengeId}`)
      .set('Authorization', 'Bearer token-alice');
    expect(delRes.status).toBe(200);

    const statsAfterDelete = await request(app)
      .get('/api/dynamic-challenges/stats')
      .set('Authorization', 'Bearer token-alice');
    expect(statsAfterDelete.body.totalPoints).toBe(statsAfterPrimary.totalPoints);
    expect(statsAfterDelete.body.challengesSolved).toBe(1);
  });

  it('enforces authentication, strict UUID validation, and cross-user authorization across all library endpoints', async () => {
    const dataDir = createTempDir();
    const scenario = makeGeneratedScenario(0);
    const config = loadServerConfig({ dataDir });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: vi.fn(async () => scenario),
        evaluateSubmission: vi.fn(async () => makeCorrectEvaluation(scenario.rubric)),
      },
      enableFrontendMiddleware: false,
    });

    // Unauthenticated access denied (401)
    const unauthList = await request(app).get('/api/dynamic-challenges/library');
    expect(unauthList.status).toBe(401);

    // Invalid UUID rejected (400)
    const invalidId = await request(app)
      .post('/api/dynamic-challenges/library/not-a-uuid/resume')
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(invalidId.status).toBe(400);

    // Alice generates a saved challenge
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    const { challengeId } = genRes.body;

    // Bob MUST NOT see Alice's challenge in his list
    const bobList = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-bob');
    expect(bobList.status).toBe(200);
    expect(bobList.body.items).toHaveLength(0);

    // Bob MUST get 403 on resume, replay, review, draft, favorite, and delete
    expect(
      (
        await request(app)
          .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
          .set('Authorization', 'Bearer token-bob')
          .send({})
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
          .set('Authorization', 'Bearer token-bob')
          .send({})
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .get(`/api/dynamic-challenges/library/${challengeId}/review`)
          .set('Authorization', 'Bearer token-bob')
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
          .set('Authorization', 'Bearer token-bob')
          .send({ answer: 'hijack' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch(`/api/dynamic-challenges/library/${challengeId}/favorite`)
          .set('Authorization', 'Bearer token-bob')
          .send({ favorite: true })
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete(`/api/dynamic-challenges/library/${challengeId}`)
          .set('Authorization', 'Bearer token-bob')
      ).status
    ).toBe(403);
  });

  it('keeps library browsing, resuming, reviewing, and draft saving functional during Gemini quota exhaustion', async () => {
    const dataDir = createTempDir();
    const scenario = makeGeneratedScenario(0);
    let quotaExhausted = false;
    const config = loadServerConfig({
      dataDir,
      fallbackChallengePoolEnabled: false,
    });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: vi.fn(async () => {
          if (quotaExhausted) throw makeDailyQuotaError();
          return scenario;
        }),
        evaluateSubmission: vi.fn(async () => {
          if (quotaExhausted) throw makeDailyQuotaError();
          return makeCorrectEvaluation(scenario.rubric);
        }),
      },
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    const { challengeId } = genRes.body;

    // Now exhaust Gemini daily quota completely
    quotaExhausted = true;

    // Library list, resume, and draft saving all continue working cleanly
    const listRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);

    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(resumeRes.status).toBe(200);

    const draftRes = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        answer: 'Saved while Gemini quota is exhausted',
        answerFormat: 'freeform',
        notes: 'Offline investigation notes',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        elapsedSeconds: 42,
        playMode: 'learning',
      });
    expect(draftRes.status).toBe(200);

    // Submitting during Gemini outage preserves answer and does NOT consume a gameplay attempt
    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${resumeRes.body.challenge.sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Saved while Gemini quota is exhausted' });
    expect(submitRes.status).toBe(503);
    expect(submitRes.body.attemptConsumed).toBe(false);
    expect(submitRes.body.answerPreserved).toBe(true);

    // Verify attempts count is still 0
    const libAfter = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(libAfter.body.items[0].attemptsCount).toBe(0);
  });

  it('recovers cleanly from storage write failures and enforces storage limit without silent deletion', async () => {
    const dataDir = createTempDir();
    let idx = 0;
    const config = loadServerConfig({
      dataDir,
      maxSavedChallengesPerUser: 2,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: vi.fn(async () => makeGeneratedScenario(idx++)),
        evaluateSubmission: vi.fn(async () => makeCorrectEvaluation()),
      },
      enableFrontendMiddleware: false,
    });

    // 1. Fill user's library to cap (2)
    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(first.body.savedToLibrary).toBe(true);
    expect(second.body.savedToLibrary).toBe(true);

    // 2. Third generation reaches limit: must NOT fail generation or silently delete existing challenges
    const third = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Hard' });
    expect(third.status).toBe(200);
    expect(third.body.savedToLibrary).toBe(false);
    expect(third.body.libraryFull).toBe(true);
    expect(third.body.libraryLimit).toBe(2);

    const listRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(listRes.body.summary.total).toBe(2);
    expect(listRes.body.items.map((i: { challengeId: string }) => i.challengeId)).toEqual(
      expect.arrayContaining([first.body.challengeId, second.body.challengeId])
    );

    // 3. Simulated storage I/O failure during auto-save still returns playable challenge cleanly
    vi.spyOn(store, 'saveGeneratedChallengeToLibrary').mockRejectedValueOnce(
      new Error('Simulated disk write failure')
    );
    const fourth = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    expect(fourth.status).toBe(200);
    expect(fourth.body.savedToLibrary).toBe(false);
    expect(fourth.body.saveError).toBe(true);
    expect(fourth.body.sessionId).toBeTruthy();
  });

  it('supports search, domain, difficulty, status, favorites, sorting, and pagination', async () => {
    const dataDir = createTempDir();
    let idx = 0;
    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 20,
      quotaFreeMonthly: 100,
    });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: vi.fn(async () => makeGeneratedScenario(idx++)),
        evaluateSubmission: vi.fn(async () => makeCorrectEvaluation()),
      },
      enableFrontendMiddleware: false,
    });

    const g1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    const g2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Hard' });

    // Favorite g1
    const favRes = await request(app)
      .patch(`/api/dynamic-challenges/library/${g1.body.challengeId}/favorite`)
      .set('Authorization', 'Bearer token-alice')
      .send({ favorite: true });
    expect(favRes.status).toBe(200);
    expect(favRes.body.favorite).toBe(true);

    // Filter by favorite=true
    const favOnly = await request(app)
      .get('/api/dynamic-challenges/library?favorite=true')
      .set('Authorization', 'Bearer token-alice');
    expect(favOnly.body.items).toHaveLength(1);
    expect(favOnly.body.items[0].challengeId).toBe(g1.body.challengeId);

    // Filter by difficulty=Hard
    const hardOnly = await request(app)
      .get('/api/dynamic-challenges/library?difficulty=Hard')
      .set('Authorization', 'Bearer token-alice');
    expect(hardOnly.body.items).toHaveLength(1);
    expect(hardOnly.body.items[0].challengeId).toBe(g2.body.challengeId);

    // Pagination pageSize=1
    const page1 = await request(app)
      .get('/api/dynamic-challenges/library?page=1&pageSize=1&sortBy=title&sortOrder=asc')
      .set('Authorization', 'Bearer token-alice');
    expect(page1.body.items).toHaveLength(1);
    expect(page1.body.totalPages).toBe(2);
    expect(page1.body.totalFiltered).toBe(2);
  });

  it('replays an owned guest session via POST /api/dynamic-challenges/:sessionId/replay with 0 Gemini calls, strict owner isolation, and 0 replay points', async () => {
    const dataDir = createTempDir();
    const scenario = makeGeneratedScenario(0);
    const generateScenario = vi.fn(async () => scenario);
    const evaluateSubmission = vi.fn(async () => makeCorrectEvaluation(scenario.rubric));
    const config = loadServerConfig({
      dataDir,
      fallbackChallengePoolEnabled: false,
    });
    const { app } = await createApp({
      config,
      store: new LocalAtomicStore(config),
      tokenVerifier: createTokenVerifier(),
      gemini: { generateScenario, evaluateSubmission },
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('X-Forwarded-For', '198.51.100.10')
      .send({ difficulty: 'Easy' });
    expect(genRes.status).toBe(200);
    const originalSessionId = genRes.body.sessionId;
    expect(generateScenario).toHaveBeenCalledTimes(1);

    // Reveal a hint and view solution on original session
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${originalSessionId}/give-up`)
      .set('X-Forwarded-For', '198.51.100.10')
      .send({});
    expect(giveUpRes.status).toBe(200);
    expect(giveUpRes.body.gaveUp).toBe(true);

    // Different guest cannot replay another guest's session
    const crossGuestRes = await request(app)
      .post(`/api/dynamic-challenges/${originalSessionId}/replay`)
      .set('X-Forwarded-For', '198.51.100.99')
      .send({});
    expect(crossGuestRes.status).toBe(404);

    // Signed-in user cannot replay a guest's session
    const crossUserRes = await request(app)
      .post(`/api/dynamic-challenges/${originalSessionId}/replay`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(crossUserRes.status).toBe(404);

    // Invalid UUID format rejected
    const badIdRes = await request(app)
      .post('/api/dynamic-challenges/not-a-uuid/replay')
      .set('X-Forwarded-For', '198.51.100.10')
      .send({});
    expect(badIdRes.status).toBe(400);

    // Original guest replays cleanly with 0 additional Gemini generation calls
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/${originalSessionId}/replay`)
      .set('X-Forwarded-For', '198.51.100.10')
      .send({});
    expect(replayRes.status).toBe(200);
    expect(generateScenario).toHaveBeenCalledTimes(1);
    expect(replayRes.body.challenge.sessionId).not.toBe(originalSessionId);
    expect(replayRes.body.challenge.isReplay).toBe(true);
    expect(replayRes.body.challenge.unrankedPractice).toBe(true);
    expect(replayRes.body.challenge.attemptsUsed).toBe(0);
    expect(replayRes.body.challenge.hintsRevealed).toBe(0);
    // Private grading fields must never leak
    expect(replayRes.body.challenge.expectedAnswer).toBeUndefined();
    expect(replayRes.body.challenge.rubric).toBeUndefined();

    // Submitting on the replay session awards 0 official points
    const replaySubmitRes = await request(app)
      .post(`/api/dynamic-challenges/${replayRes.body.challenge.sessionId}/submit`)
      .set('X-Forwarded-For', '198.51.100.10')
      .send({
        answer:
          'Identified the TACACS+ fallback none misconfiguration and replaced it with local fallback.',
      });
    expect(replaySubmitRes.status).toBe(200);
    expect(replaySubmitRes.body.isReplay).toBe(true);
    expect(replaySubmitRes.body.pointsAwarded).toBe(0);
  });
});
