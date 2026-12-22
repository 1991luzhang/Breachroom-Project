import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { SEED_FALLBACK_POOL_SCENARIOS } from '../server/fallbackPool';
import type { GeminiGateway, GeneratedScenarioData } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
import {
  InvalidSealedScenarioError,
  sanitizeRehydrationSnapshot,
  sealScenarioRecord,
  signCompletionProof,
  unsealScenarioRecord,
  verifyCompletionProof,
} from '../server/sealedScenario';
import { LocalAtomicStore, type SavedScenarioRecord } from '../server/store';
import {
  DynamicChallengeApiError,
  isRecoverableDynamicSessionError,
  isValidDynamicSessionId,
} from '../src/utils/dynamicChallenges';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

const tempDirs: string[] = [];
const originalSealSecret = process.env.SCENARIO_SEAL_SECRET;
const originalPrevSealSecrets = process.env.SCENARIO_SEAL_PREVIOUS_SECRETS;

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-session-recovery-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  if (originalSealSecret === undefined) {
    delete process.env.SCENARIO_SEAL_SECRET;
  } else {
    process.env.SCENARIO_SEAL_SECRET = originalSealSecret;
  }
  if (originalPrevSealSecrets === undefined) {
    delete process.env.SCENARIO_SEAL_PREVIOUS_SECRETS;
  } else {
    process.env.SCENARIO_SEAL_PREVIOUS_SECRETS = originalPrevSealSecrets;
  }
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

function makeScenarioData(index = 0): GeneratedScenarioData {
  const base = SEED_FALLBACK_POOL_SCENARIOS[index % SEED_FALLBACK_POOL_SCENARIOS.length];
  return {
    incidentId: `INC-REC-${String(index + 1).padStart(3, '0')}`,
    environment: base.environment ?? 'Enterprise Hybrid Network',
    severity: base.severity ?? 'High',
    title: `${base.title} [Recovery #${index + 1}]`,
    domain: base.domain,
    briefing: base.briefing,
    objective: base.objective,
    evidence: base.evidence,
    topology: base.topology ?? null,
    recommendedReportSections: base.recommendedReportSections,
    hints: ['HINT_ONE_RECOVERY', 'HINT_TWO_RECOVERY', 'HINT_THREE_RECOVERY'],
    expectedAnswer: 'TOP_SECRET_EXPECTED_ANSWER_RECOVERY',
    evaluationCriteria: [
      'Identify the compromised credential vector',
      'Contain unauthorized lateral movement',
    ],
    rubric: base.rubric,
    explanation: 'TOP_SECRET_SOLUTION_EXPLANATION_RECOVERY',
    stepByStepExplanation: ['Step 1: Inspect artifact', 'Step 2: Contain and remediate'],
    keyEvidenceSupportingSolution: ['Artifact 1 Line 2'],
    cybersecurityConcepts: ['Least Privilege', 'Incident Containment'],
    defensiveRecommendations: ['Rotate compromised credentials and tighten IAM policy.'],
    investigationFields: base.investigationFields,
    gradingRules: base.gradingRules,
    tokensUsed: 750,
  };
}

function correctAnswersFor(scenario: GeneratedScenarioData): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const rule of scenario.gradingRules ?? []) {
    out[rule.fieldId] = Array.isArray(rule.canonicalAnswer)
      ? [...rule.canonicalAnswer]
      : rule.canonicalAnswer;
  }
  return out;
}

async function buildContainer(options: {
  geminiApiKey?: string;
  dynamicSessionTtlMs?: number;
} = {}) {
  const dir = createTempDir();
  const config = loadServerConfig({
    isProduction: false,
    dataDir: dir,
    geminiApiKey: options.geminiApiKey ?? 'test-key-stable-across-deploys',
    firestoreAdminEnabled: false,
    dynamicSessionTtlMs: options.dynamicSessionTtlMs ?? 1_800_000,
    validatedPoolInstantServe: false,
    fallbackChallengePoolEnabled: false,
  });
  const store = new LocalAtomicStore(config);
  const scenario = makeScenarioData(0);
  const generateScenario = vi.fn(async () => scenario);
  const gemini: GeminiGateway = {
    generateScenario,
    askTutorStream: vi.fn(async (_params, onChunk) => {
      const reply = 'Inspect artifact 1 carefully.';
      onChunk?.(reply);
      return {
        reply,
        tokensUsed: 120,
        promptTokens: 80,
        candidateTokens: 40,
        model: 'gemini-2.5-flash',
      };
    }),
  };
  const logger = new StructuredLogger(false);
  const { app } = await createApp({
    config,
    store,
    gemini,
    tokenVerifier: wrapTokenVerifierWithTestEligibility(createTokenVerifier(), store),
    logger,
    enableFrontendMiddleware: false,
  });
  return { app, store, config, gemini, generateScenario, scenario };
}

describe('Dynamic Challenge Library session recovery across restarts, deployments, and malformed session IDs', () => {
  it('returns structured invalid_session_id (400), session_not_found (404), and session_expired (410) consistently across submit, hints, and give-up without marking unrelated 400s recoverable', async () => {
    const { app, store } = await buildContainer();

    // 1. Malformed / synthetic session IDs -> HTTP 400 with structured errorCode
    for (const badId of ['fs-11111111-1111-4111-8111-111111111111', 'review-abc', 'sync-xyz', 'not-a-uuid']) {
      const submitRes = await request(app)
        .post(`/api/dynamic-challenges/${badId}/submit`)
        .set('Authorization', 'Bearer token-alice')
        .send({ answer: 'Root cause analysis findings' });
      expect(submitRes.status).toBe(400);
      expect(submitRes.body.errorCode).toBe('invalid_session_id');
      expect(submitRes.body.recoverableSession).toBe(true);
      expect(submitRes.body.attemptConsumed).toBe(false);
      expect(submitRes.body.answerPreserved).toBe(true);

      const hintRes = await request(app)
        .post(`/api/dynamic-challenges/${badId}/hints`)
        .set('Authorization', 'Bearer token-alice')
        .send({});
      expect(hintRes.status).toBe(400);
      expect(hintRes.body.errorCode).toBe('invalid_session_id');
      expect(hintRes.body.recoverableSession).toBe(true);
      expect(hintRes.body.attemptConsumed).toBe(false);

      const giveUpRes = await request(app)
        .post(`/api/dynamic-challenges/${badId}/give-up`)
        .set('Authorization', 'Bearer token-alice')
        .send({});
      expect(giveUpRes.status).toBe(400);
      expect(giveUpRes.body.errorCode).toBe('invalid_session_id');
      expect(giveUpRes.body.recoverableSession).toBe(true);
      expect(giveUpRes.body.attemptConsumed).toBe(false);
    }

    // 2. Nonexistent UUID session ID -> HTTP 404 with session_not_found
    const missingUuid = '22222222-2222-4222-8222-222222222222';
    const submit404 = await request(app)
      .post(`/api/dynamic-challenges/${missingUuid}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'My findings' });
    expect(submit404.status).toBe(404);
    expect(submit404.body.errorCode).toBe('session_not_found');
    expect(submit404.body.recoverableSession).toBe(true);
    expect(submit404.body.attemptConsumed).toBe(false);
    expect(submit404.body.answerPreserved).toBe(true);

    const hint404 = await request(app)
      .post(`/api/dynamic-challenges/${missingUuid}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hint404.status).toBe(404);
    expect(hint404.body.errorCode).toBe('session_not_found');
    expect(hint404.body.recoverableSession).toBe(true);

    const giveUp404 = await request(app)
      .post(`/api/dynamic-challenges/${missingUuid}/give-up`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(giveUp404.status).toBe(404);
    expect(giveUp404.body.errorCode).toBe('session_not_found');
    expect(giveUp404.body.recoverableSession).toBe(true);

    // 3. Unrelated HTTP 400 (empty answer on a valid UUID) MUST NOT be flagged as recoverable
    const validUuid = '33333333-3333-4333-8333-333333333333';
    const emptyAnswerRes = await request(app)
      .post(`/api/dynamic-challenges/${validUuid}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: '   ' });
    expect(emptyAnswerRes.status).toBe(400);
    expect(emptyAnswerRes.body.errorCode).toBeUndefined();
    expect(emptyAnswerRes.body.recoverableSession).toBeUndefined();

    // Verify client classifier agrees strictly
    expect(
      isRecoverableDynamicSessionError(
        new DynamicChallengeApiError('Invalid challenge session ID format.', {
          status: 400,
          errorCode: 'invalid_session_id',
          recoverableSession: true,
        })
      )
    ).toBe(true);
    expect(
      isRecoverableDynamicSessionError(
        new DynamicChallengeApiError('Answer cannot be empty.', {
          status: 400,
        })
      )
    ).toBe(false);
    expect(
      isRecoverableDynamicSessionError(
        new DynamicChallengeApiError('Not found', { status: 404, errorCode: 'session_not_found' })
      )
    ).toBe(true);
    expect(
      isRecoverableDynamicSessionError(
        new DynamicChallengeApiError('Expired', { status: 410, errorCode: 'session_expired' })
      )
    ).toBe(true);
    expect(
      isRecoverableDynamicSessionError(
        new DynamicChallengeApiError('Forbidden', { status: 403 })
      )
    ).toBe(false);

    // 4. Expired session -> HTTP 410 with session_expired across all 3 endpoints
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const liveSessionId = genRes.body.sessionId as string;
    expect(isValidDynamicSessionId(liveSessionId)).toBe(true);
    expect(isValidDynamicSessionId(`fs-${genRes.body.challengeId}`)).toBe(false);

    // Force session expiration directly in store (re-seed before each endpoint check since store cleans up expired records on read)
    const internalSession = await store.getDynamicSessionById(liveSessionId, 'user', 'uid-alice');
    expect(internalSession).toBeTruthy();
    const expiredCopy = { ...internalSession!, expiresAt: Date.now() - 10_000 };

    await store.createDynamicSession(expiredCopy);
    const expiredSubmit = await request(app)
      .post(`/api/dynamic-challenges/${liveSessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Findings after expiry' });
    expect(expiredSubmit.status).toBe(410);
    expect(expiredSubmit.body.errorCode).toBe('session_expired');
    expect(expiredSubmit.body.recoverableSession).toBe(true);

    await store.createDynamicSession(expiredCopy);
    const expiredHint = await request(app)
      .post(`/api/dynamic-challenges/${liveSessionId}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(expiredHint.status).toBe(410);
    expect(expiredHint.body.errorCode).toBe('session_expired');
    expect(expiredHint.body.recoverableSession).toBe(true);

    await store.createDynamicSession(expiredCopy);
    const expiredGiveUp = await request(app)
      .post(`/api/dynamic-challenges/${liveSessionId}/give-up`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(expiredGiveUp.status).toBe(410);
    expect(expiredGiveUp.body.errorCode).toBe('session_expired');
    expect(expiredGiveUp.body.recoverableSession).toBe(true);
  });

  it('survives repeated backend restarts/deployments: generate & save -> reveal hint -> restart -> reopen -> submit -> restart again -> review without regenerating or consuming generation quota', async () => {
    // Container A: Generate and save challenge, reveal 1 hint
    const containerA = await buildContainer();
    const genRes = await request(containerA.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { challengeId, sessionId: sessionA, sealedScenario, title, evidence, topology } = genRes.body;
    expect(challengeId).toBeTruthy();
    expect(isValidDynamicSessionId(sessionA)).toBe(true);
    expect(typeof sealedScenario).toBe('string');

    const hint1 = await request(containerA.app)
      .post(`/api/dynamic-challenges/${sessionA}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hint1.status).toBe(200);
    expect(hint1.body.hintsRevealed).toBe(1);
    expect(hint1.body.revealedHints).toEqual(['HINT_ONE_RECOVERY']);

    // Simulate backend restart / fresh redeployment (Container B has empty local store)
    const containerB = await buildContainer();
    const entitlementBeforeB = await request(containerB.app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer token-alice');
    expect(entitlementBeforeB.status).toBe(200);
    const dailyUsedBefore = entitlementBeforeB.body.dailyUsed;

    // Attempting to submit to old sessionA returns 404 session_not_found
    const staleSubmit = await request(containerB.app)
      .post(`/api/dynamic-challenges/${sessionA}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'My complete incident analysis' });
    expect(staleSubmit.status).toBe(404);
    expect(staleSubmit.body.errorCode).toBe('session_not_found');

    // Reopen saved challenge via /resume with sealedScenario + clientSnapshot
    const resumeB = await request(containerB.app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        clientSnapshot: {
          status: 'unfinished',
          hintsRevealed: 1,
          attemptsCount: 0,
          maxAttempts: 3,
          draftState: {
            answer: 'Draft answer preserved across restart',
            answerFormat: 'selection',
            notes: 'Analyst notes preserved',
            bookmarkedEvidenceIds: [evidence[0].id],
            markedLines: { [evidence[0].id]: [1, 2] },
          },
        },
      });
    expect(resumeB.status).toBe(200);
    const sessionB = resumeB.body.challenge.sessionId as string;
    expect(isValidDynamicSessionId(sessionB)).toBe(true);
    expect(sessionB).not.toBe(sessionA);
    expect(resumeB.body.challenge.challengeId).toBe(challengeId);
    expect(resumeB.body.challenge.title).toBe(title);
    expect(resumeB.body.challenge.evidence).toEqual(evidence);
    expect(resumeB.body.challenge.topology).toEqual(topology);
    expect(resumeB.body.challenge.hintsRevealed).toBe(1);
    expect(resumeB.body.challenge.revealedHints).toEqual(['HINT_ONE_RECOVERY']);
    expect(resumeB.body.draftState.notes).toBe('Analyst notes preserved');
    expect(containerB.generateScenario).not.toHaveBeenCalled();

    // Verify recovery consumed 0 generation quota
    const entitlementAfterB = await request(containerB.app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer token-alice');
    expect(entitlementAfterB.body.dailyUsed).toBe(dailyUsedBefore);

    // Submit answer on fresh sessionB with idempotency key
    const idemKey = 'idem-submit-after-restart-001';
    const completeSpy = vi.spyOn(containerB.store, 'completeSessionGrading');
    const submitB = await request(containerB.app)
      .post(`/api/dynamic-challenges/${sessionB}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', idemKey)
      .send({ answers: correctAnswersFor(containerB.scenario) });
    expect(submitB.status).toBe(200);
    expect(submitB.body.correct).toBe(true);
    expect(submitB.body.hintsUsed).toBe(1);
    expect(submitB.body.hintPenalty).toBe(75);
    expect(submitB.body.attemptsUsed).toBe(0);
    expect(typeof submitB.body.completionProof).toBe('string');
    expect(submitB.body.solutionBreakdown).toBeTruthy();

    // Duplicate submission with same idempotency key returns cached response and does NOT re-evaluate
    const dupSubmitB = await request(containerB.app)
      .post(`/api/dynamic-challenges/${sessionB}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', idemKey)
      .send({ answers: correctAnswersFor(containerB.scenario) });
    expect(dupSubmitB.status).toBe(200);
    expect(dupSubmitB.body.score).toBe(submitB.body.score);
    expect(completeSpy).toHaveBeenCalledTimes(1);

    // Container C: Second redeployment — completed challenge remains reviewable & replayable
    const containerC = await buildContainer();
    const reviewC = await request(containerC.app)
      .post(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario: resumeB.body.challenge.sealedScenario,
        completionProof: submitB.body.completionProof,
        clientSnapshot: {
          status: 'completed',
          solved: true,
          solutionUnlocked: true,
          bestScore: submitB.body.score,
          bestScorePercent: submitB.body.scorePercent,
          attemptsCount: 1,
          hintsRevealed: 1,
          latestEvaluation: submitB.body,
        },
      });
    expect(reviewC.status).toBe(200);
    expect(reviewC.body.solutionBreakdown).toBeTruthy();
    expect(reviewC.body.entry.status).toBe('completed');
    expect(containerC.generateScenario).not.toHaveBeenCalled();
  });

  it('coalesces concurrent /resume calls and prevents duplicate grading on concurrent submissions', async () => {
    const { app, store, scenario } = await buildContainer();

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    const { challengeId } = genRes.body;

    // Trigger two concurrent /resume calls on a fresh container that only knows about the challenge via sealedScenario
    const container2 = await buildContainer();
    const [r1, r2] = await Promise.all([
      request(container2.app)
        .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
        .set('Authorization', 'Bearer token-alice')
        .send({ sealedScenario: genRes.body.sealedScenario }),
      request(container2.app)
        .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
        .set('Authorization', 'Bearer token-alice')
        .send({ sealedScenario: genRes.body.sealedScenario }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(isValidDynamicSessionId(r1.body.challenge.sessionId)).toBe(true);
    expect(r1.body.challenge.sessionId).toBe(r2.body.challenge.sessionId);

    // Concurrent submissions on the same session: second request must receive 409 (in progress) instead of double-grading
    let releaseCommit!: () => void;
    const commitGate = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const origComplete = store.completeSessionGrading.bind(store);
    vi.spyOn(store, 'completeSessionGrading').mockImplementationOnce(async (...args) => {
      await commitGate;
      return origComplete(...args);
    });

    const sessionId = genRes.body.sessionId as string;
    const partialField = scenario.investigationFields![0];
    const partialRule = scenario.gradingRules![0];
    const partialAnswers = {
      [partialField.id]: Array.isArray(partialRule.canonicalAnswer)
        ? [...partialRule.canonicalAnswer]
        : partialRule.canonicalAnswer,
    };
    const req1Promise = request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', 'idem-concurrent-a')
      .send({ answers: partialAnswers })
      .then((res) => res);
    // Give req1 a brief tick to acquire grading lock
    await new Promise((r) => setTimeout(r, 40));
    const res2 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .set('X-Idempotency-Key', 'idem-concurrent-b')
      .send({ answers: correctAnswersFor(scenario) });

    releaseCommit();
    const res1 = await req1Promise;

    expect(res1.status).toBe(200);
    expect(res1.body.attemptsUsed).toBe(0);
    expect(res2.status).toBe(409);
  });

  it('supports sealed scenario key rotation, legacy saved challenge schemas, and preserves strict account isolation', async () => {
    const challengeId = '44444444-4444-4444-8444-444444444444';
    const baseData = makeScenarioData(0);

    // 1. Legacy scenario record missing optional fields & sealed under legacy GEMINI_API_KEY before SCENARIO_SEAL_SECRET was introduced
    delete process.env.SCENARIO_SEAL_SECRET;
    delete process.env.SCENARIO_SEAL_PREVIOUS_SECRETS;
    const legacyRecord = {
      challengeId,
      ownerUid: 'uid-alice',
      title: baseData.title,
      domain: baseData.domain,
      difficulty: 'Medium',
      briefing: baseData.briefing,
      objective: baseData.objective,
      evidence: baseData.evidence,
      hints: ['Legacy Hint 1', 'Legacy Hint 2'], // legacy 2-hint schema
      expectedAnswer: baseData.expectedAnswer,
      evaluationCriteria: baseData.evaluationCriteria,
      investigationFields: baseData.investigationFields,
      gradingRules: baseData.gradingRules,
      // Intentionally omit incidentId, environment, severity, maxScore, source, version, generatedAt, explanation
    } as unknown as SavedScenarioRecord;

    const sealedWithApiKey = sealScenarioRecord(legacyRecord, {
      isProduction: true,
      geminiApiKey: 'legacy-gemini-api-key-v1',
    });
    const proofWithApiKey = signCompletionProof('uid-alice', challengeId, {
      isProduction: true,
      geminiApiKey: 'legacy-gemini-api-key-v1',
    });

    // Pure non-selection sealed payloads are rejected after legacy purge
    const sealedNonSelection = sealScenarioRecord(
      {
        challengeId: '44444444-4444-4444-8444-444444444445',
        ownerUid: 'uid-alice',
        incidentId: 'INC-LEG-NOSEL',
        environment: 'Branch',
        severity: 'Medium',
        title: 'Pure Legacy Non-Selection',
        domain: baseData.domain,
        difficulty: 'Medium',
        briefing: baseData.briefing,
        objective: baseData.objective,
        evidence: baseData.evidence,
        hints: ['H1', 'H2', 'H3'],
        expectedAnswer: baseData.expectedAnswer,
        evaluationCriteria: baseData.evaluationCriteria,
        explanation: 'Legacy explanation',
        maxScore: 1000,
        source: 'live_generated',
        version: 1,
        generatedAt: '2026-06-01T00:00:00.000Z',
      } as SavedScenarioRecord,
      {
        isProduction: true,
        geminiApiKey: 'legacy-gemini-api-key-v1',
      }
    );
    expect(() =>
      unsealScenarioRecord(sealedNonSelection, 'uid-alice', '44444444-4444-4444-8444-444444444445', {
        isProduction: true,
        geminiApiKey: 'legacy-gemini-api-key-v1',
      })
    ).toThrow(/InvalidSealedScenarioError|schema validation/i);

    // Later deployment introduces SCENARIO_SEAL_SECRET while keeping GEMINI_API_KEY
    process.env.SCENARIO_SEAL_SECRET = 'new-dedicated-seal-secret-v2';
    const unsealedLegacy = unsealScenarioRecord(sealedWithApiKey, 'uid-alice', challengeId, {
      isProduction: true,
      geminiApiKey: 'legacy-gemini-api-key-v1',
    });
    expect(unsealedLegacy.challengeId).toBe(challengeId);
    expect(unsealedLegacy.ownerUid).toBe('uid-alice');
    expect(unsealedLegacy.maxScore).toBe(800);
    expect(unsealedLegacy.source).toBe('live_generated');
    expect(unsealedLegacy.severity).toBe('Medium');
    expect(unsealedLegacy.hints.length).toBe(3);
    expect(unsealedLegacy.hints[0]).toBe('Legacy Hint 1');
    expect(
      verifyCompletionProof(proofWithApiKey, 'uid-alice', challengeId, {
        isProduction: true,
        geminiApiKey: 'legacy-gemini-api-key-v1',
      })
    ).toBe(true);

    // Later deployment rotates SCENARIO_SEAL_SECRET again using SCENARIO_SEAL_PREVIOUS_SECRETS
    const sealedWithV2 = sealScenarioRecord(unsealedLegacy, {
      isProduction: true,
      geminiApiKey: 'different-gemini-api-key-v3',
    });
    process.env.SCENARIO_SEAL_SECRET = 'rotated-seal-secret-v3';
    process.env.SCENARIO_SEAL_PREVIOUS_SECRETS = 'new-dedicated-seal-secret-v2,older-key-v0';
    const unsealedAfterRotation = unsealScenarioRecord(sealedWithV2, 'uid-alice', challengeId, {
      isProduction: true,
      geminiApiKey: 'different-gemini-api-key-v3',
    });
    expect(unsealedAfterRotation.title).toBe(baseData.title);

    // 2. Legacy client snapshot aliases (attemptsUsed, revealedHints, rubricBreakdown preservation)
    const sanitized = sanitizeRehydrationSnapshot({
      rawSnapshot: {
        attemptsUsed: 1,
        revealedHints: ['Legacy Hint 1'],
        latestEvaluation: {
          resultStatus: 'partially_correct',
          correct: false,
          scorePercent: 60,
          score: 480,
          pointsAwarded: 480,
          attemptsUsed: 1,
          maxAttempts: 3,
          hintsUsed: 1,
          feedback: 'Good start.',
          whatYouGotRight: ['Found IOC'],
          whatYouMissed: ['Missed containment'],
          rubricBreakdown: [
            { category: 'Root Cause', weight: 40, scorePercent: 80, rationale: 'Solid evidence.' },
          ],
        },
      },
      scenario: unsealedAfterRotation,
      uid: 'uid-alice',
      defaultMaxAttempts: 3,
      maxAnswerChars: 6000,
      verifiedCompletion: false,
    });
    expect(sanitized.entry.attemptsCount).toBe(1);
    expect(sanitized.entry.hintsRevealed).toBe(1);
    expect(sanitized.entry.bestScore).toBe(480);
    expect(sanitized.entry.latestEvaluation?.alreadySubmitted).toBe(false);
    expect(sanitized.entry.latestEvaluation?.rubricBreakdown).toHaveLength(1);

    // 3. Account isolation: Bob CANNOT unseal or rehydrate Alice's sealedScenario
    expect(() =>
      unsealScenarioRecord(sealedWithV2, 'uid-bob', challengeId, {
        isProduction: true,
        geminiApiKey: 'different-gemini-api-key-v3',
      })
    ).toThrow(InvalidSealedScenarioError);

    const { app } = await buildContainer({ geminiApiKey: 'different-gemini-api-key-v3' });
    const crossAccountRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-bob')
      .send({ sealedScenario: sealedWithV2 });
    expect(crossAccountRes.status).toBe(403);
    expect(crossAccountRes.body.errorCode).toBe('sealed_scenario_auth_failed');

    // Unauthenticated caller cannot resume saved challenge
    const unauthRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .send({ sealedScenario: sealedWithV2 });
    expect(unauthRes.status).toBe(401);
  });

  it('allows /api/tutor/chat to ignore synthetic fs-/sync-/review- sessionIds and resolve via permanent challengeId', async () => {
    const { app } = await buildContainer();
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { challengeId } = genRes.body;

    const tutorRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeType: 'dynamic',
        sessionId: `fs-${challengeId}`,
        challengeId,
        question: 'Which artifact should I check first?',
      });
    expect(tutorRes.status).toBe(200);
    expect(tutorRes.text).toContain('Inspect artifact 1 carefully.');
  });
});
