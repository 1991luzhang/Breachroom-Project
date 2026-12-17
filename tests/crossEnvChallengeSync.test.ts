import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig, validateStartupConfig } from '../server/config';
import { SEED_FALLBACK_POOL_SCENARIOS } from '../server/fallbackPool';
import type { GeminiGateway, GeneratedScenarioData, TutorQuestionParams } from '../server/gemini';
import {
  InvalidSealedScenarioError,
  isSealedWithPrimaryKey,
  sealScenarioRecord,
  signCompletionProof,
  unsealScenarioRecord,
  verifyCompletionProof,
} from '../server/sealedScenario';
import { StructuredLogger } from '../server/logger';
import { LocalAtomicStore, type SavedScenarioRecord } from '../server/store';
import { OperationType } from '../src/utils/firebase';
import {
  estimateUtf8ByteLength,
  extractFirestoreErrorCode,
  extractSavedChallengeHydration,
  filterAndPaginateSavedSummaries,
  fitSavedChallengePayloadWithinLimit,
  FirestoreSyncError,
  MAX_DELETED_TOMBSTONE_IDS,
  MAX_SAFE_FIRESTORE_DOC_BYTES,
  toFirestoreSyncError,
} from '../src/utils/firestoreSync';
import { fetchMissingScenarioSeals } from '../src/utils/dynamicChallenges';
import type { SavedChallengeSummary } from '../src/types/game';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-cross-env-'));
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

function makeScenarioData(index = 0): GeneratedScenarioData {
  const base = SEED_FALLBACK_POOL_SCENARIOS[index % SEED_FALLBACK_POOL_SCENARIOS.length];
  return {
    incidentId: `INC-XENV-${String(index + 1).padStart(3, '0')}`,
    environment: base.environment ?? 'Enterprise Hybrid Network',
    severity: base.severity ?? 'High',
    title: `${base.title} [CrossEnv #${index + 1}]`,
    domain: base.domain,
    briefing: base.briefing,
    objective: base.objective,
    evidence: base.evidence,
    topology: base.topology ?? null,
    recommendedReportSections: base.recommendedReportSections,
    hints: ['HINT_ONE_SECRET', 'HINT_TWO_SECRET', 'HINT_THREE_SECRET'],
    expectedAnswer: 'TOP_SECRET_EXPECTED_ANSWER_FOR_CROSS_ENV_EVALUATION',
    evaluationCriteria: [
      'TOP_SECRET_CRITERION_ROOT_CAUSE',
      'TOP_SECRET_CRITERION_CONTAINMENT',
    ],
    rubric: base.rubric,
    explanation: 'TOP_SECRET_SOLUTION_EXPLANATION_FOR_DEBRIEF',
    stepByStepExplanation: ['Step 1: Inspect artifact', 'Step 2: Contain and remediate'],
    keyEvidenceSupportingSolution: ['Artifact 1 Line 2'],
    cybersecurityConcepts: ['Least Privilege', 'Incident Containment'],
    defensiveRecommendations: ['Rotate compromised keys and restrict egress.'],
    tokensUsed: 850,
  };
}

function makeScenarioRecord(uid = 'uid-alice', challengeId = '11111111-1111-4111-8111-111111111111'): SavedScenarioRecord {
  const data = makeScenarioData(0);
  return {
    challengeId,
    ownerUid: uid,
    incidentId: data.incidentId ?? 'INC-XENV-001',
    environment: data.environment ?? 'Enterprise Network',
    severity: data.severity ?? 'High',
    title: data.title,
    domain: data.domain,
    difficulty: 'Medium',
    briefing: data.briefing,
    objective: data.objective,
    evidence: data.evidence,
    topology: data.topology ?? null,
    recommendedReportSections: data.recommendedReportSections,
    hints: data.hints,
    expectedAnswer: data.expectedAnswer,
    evaluationCriteria: data.evaluationCriteria,
    rubric: data.rubric,
    explanation: data.explanation,
    stepByStepExplanation: data.stepByStepExplanation,
    keyEvidenceSupportingSolution: data.keyEvidenceSupportingSolution,
    cybersecurityConcepts: data.cybersecurityConcepts,
    defensiveRecommendations: data.defensiveRecommendations,
    maxScore: 1250,
    source: 'live_generated',
    version: 1,
    generatedAt: '2026-06-01T12:00:00.000Z',
  };
}

describe('Sealed Scenario Cryptography & Completion Proof Security', () => {
  it('seals and unseals scenario records bound to owner UID and challengeId, rejecting cross-account or tampered tokens', () => {
    const config = { isProduction: false, geminiApiKey: 'shared-cross-env-seal-key' };
    const record = makeScenarioRecord('uid-alice', '22222222-2222-4222-8222-222222222222');
    const token = sealScenarioRecord(record, config);

    expect(token.startsWith('brs1.')).toBe(true);
    expect(token).not.toContain(record.expectedAnswer);
    expect(token).not.toContain(record.explanation);

    const unsealed = unsealScenarioRecord(token, 'uid-alice', record.challengeId, config);
    expect(unsealed.expectedAnswer).toBe(record.expectedAnswer);
    expect(unsealed.hints).toEqual(record.hints);
    expect(unsealed.evaluationCriteria).toEqual(record.evaluationCriteria);

    // Reject different owner UID
    expect(() =>
      unsealScenarioRecord(token, 'uid-bob', record.challengeId, config)
    ).toThrowError(InvalidSealedScenarioError);

    // Reject different challengeId
    expect(() =>
      unsealScenarioRecord(token, 'uid-alice', '33333333-3333-4333-8333-333333333333', config)
    ).toThrowError(InvalidSealedScenarioError);

    // Reject tampered ciphertext/tag
    const parts = token.split('.');
    const replacementSuffix = parts[3].endsWith('AA') ? 'BB' : 'AA';
    const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3].slice(0, -2)}${replacementSuffix}`;
    expect(() =>
      unsealScenarioRecord(tampered, 'uid-alice', record.challengeId, config)
    ).toThrowError(InvalidSealedScenarioError);
  });

  it('fails closed in production if no scenario sealing secret or Gemini key is configured', () => {
    const prevSecret = process.env.SCENARIO_SEAL_SECRET;
    delete process.env.SCENARIO_SEAL_SECRET;
    try {
      const record = makeScenarioRecord();
      expect(() =>
        sealScenarioRecord(record, { isProduction: true, geminiApiKey: '' })
      ).toThrowError(/secret is not configured in production/i);
    } finally {
      if (prevSecret !== undefined) {
        process.env.SCENARIO_SEAL_SECRET = prevSecret;
      }
    }
  });

  it('verifies HMAC completionProof bound strictly to UID and challengeId', () => {
    const config = { isProduction: false, geminiApiKey: 'shared-cross-env-seal-key' };
    const challengeId = '44444444-4444-4444-8444-444444444444';
    const proof = signCompletionProof('uid-alice', challengeId, config);

    expect(verifyCompletionProof(proof, 'uid-alice', challengeId, config)).toBe(true);
    expect(verifyCompletionProof(proof, 'uid-bob', challengeId, config)).toBe(false);
    expect(
      verifyCompletionProof(proof, 'uid-alice', '55555555-5555-4555-8555-555555555555', config)
    ).toBe(false);
    expect(verifyCompletionProof(`${proof.slice(0, -1)}X`, 'uid-alice', challengeId, config)).toBe(
      false
    );
  });
});

describe('Two-Container Cross-Environment Rehydration & Security (Preview <-> Published)', () => {
  it('generates in Container A, syncs metadata + sealedScenario, and seamlessly resumes, submits, reviews, replays, and uses Ask Gemini in empty Container B with 0 AI scenario regenerations', async () => {
    const dirA = createTempDir();
    const dirB = createTempDir();
    const scenario = makeScenarioData(1);

    const generateSpyA = vi.fn(async () => scenario);
    const evaluateSpyA = vi.fn(async () => ({
      resultStatus: 'partially_correct' as const,
      correct: false,
      scorePercent: 55,
      feedback: 'Good initial indicator check, add containment steps.',
      whatYouGotRight: ['Spotted anomalous event.'],
      whatYouMissed: ['Missing containment actions.'],
      keyPointsCovered: ['Anomalous event'],
      keyPointsMissed: ['Containment'],
      recommendedNextSteps: ['Draft containment steps'],
      rubricBreakdown: (scenario.rubric ?? []).map((r) => ({
        category: r.category,
        scorePercent: 55,
        maxWeight: r.weight,
        assessment: 'partial' as const,
        rationale: 'Partially demonstrated.',
      })),
      tokensUsed: 200,
    }));

    const configA = loadServerConfig({
      dataDir: dirA,
      geminiApiKey: 'shared-project-key-123',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 25,
      quotaFreeMonthly: 100,
    });
    const { app: appA } = await createApp({
      config: configA,
      store: new LocalAtomicStore(configA),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: generateSpyA,
        evaluateSubmission: evaluateSpyA,
      },
      enableFrontendMiddleware: false,
    });

    // 1. Generate in Preview Container A
    const genRes = await request(appA)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });

    expect(genRes.status).toBe(200);
    expect(typeof genRes.body.sealedScenario).toBe('string');
    expect(genRes.body.sealedScenario.startsWith('brs1.')).toBe(true);
    expect(genRes.body.expectedAnswer).toBeUndefined();
    expect(genRes.body.explanation).toBeUndefined();

    const { sessionId, challengeId, sealedScenario } = genRes.body;

    // 2. Reveal 1 hint, save draft, and submit 1 partial attempt in Container A
    const hintRes = await request(appA)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.revealedHints).toEqual(['HINT_ONE_SECRET']);

    const submitPartial = await request(appA)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Partial finding from preview container' });
    expect(submitPartial.status).toBe(200);
    expect(submitPartial.body.canRetry).toBe(true);

    // Backfill endpoint test on Container A
    const sealMissingRes = await request(appA)
      .post('/api/dynamic-challenges/library/seal-missing')
      .set('Authorization', 'Bearer token-alice')
      .send({ challengeIds: [challengeId] });
    expect(sealMissingRes.status).toBe(200);
    expect(sealMissingRes.body.sealedById[challengeId]).toMatch(/^brs1\./);
    expect(sealMissingRes.body.completionProofsById[challengeId]).toBeUndefined();

    // Cross-account check on Container A seal-missing
    const bobSealMissing = await request(appA)
      .post('/api/dynamic-challenges/library/seal-missing')
      .set('Authorization', 'Bearer token-bob')
      .send({ challengeIds: [challengeId] });
    expect(bobSealMissing.status).toBe(200);
    expect(bobSealMissing.body.sealedById).toEqual({});
    expect(bobSealMissing.body.completionProofsById).toEqual({});

    // 3. Spin up completely separate Published Container B with EMPTY storage and forbid scenario generation
    const generateSpyB = vi.fn(async () => {
      throw new Error('Container B MUST NOT regenerate scenarios for saved Firestore challenges!');
    });
    const evaluateSpyB = vi.fn(async () => ({
      resultStatus: 'correct' as const,
      correct: true,
      scorePercent: 94,
      feedback: 'Exact root cause and full containment verified.',
      whatYouGotRight: ['Root cause', 'Containment'],
      whatYouMissed: [],
      keyPointsCovered: ['Root cause', 'Containment'],
      keyPointsMissed: [],
      recommendedNextSteps: ['Review solution'],
      rubricBreakdown: (scenario.rubric ?? []).map((r) => ({
        category: r.category,
        scorePercent: 94,
        maxWeight: r.weight,
        assessment: 'strong' as const,
        rationale: 'Fully demonstrated.',
      })),
      tokensUsed: 250,
    }));
    const capturedTutorParams: TutorQuestionParams[] = [];

    const configB = loadServerConfig({
      dataDir: dirB,
      geminiApiKey: 'shared-project-key-123',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 25,
      quotaFreeMonthly: 100,
    });
    const { app: appB } = await createApp({
      config: configB,
      store: new LocalAtomicStore(configB),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: generateSpyB,
        evaluateSubmission: evaluateSpyB,
        askTutorStream: async (params, onDelta) => {
          capturedTutorParams.push(params);
          const reply =
            params.mode === 'post_completion'
              ? 'Post-completion debrief verified.'
              : 'Investigate the artifact carefully.';
          onDelta?.(reply);
          return {
            reply,
            model: 'gemini-test',
            tokensUsed: 30,
            promptTokens: 20,
            candidateTokens: 10,
          };
        },
      },
      enableFrontendMiddleware: false,
    });

    // Security Check A: Bob cannot rehydrate Alice's sealedScenario in Container B
    const bobResume = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-bob')
      .send({ sealedScenario });
    expect(bobResume.status).toBe(403);

    // Security Check B: Client cannot spoof completion/solutionUnlocked on POST /review without valid HMAC completionProof
    const spoofedReview = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        completionProof: 'forged-proof-signature',
        clientSnapshot: {
          status: 'completed',
          solved: true,
          solutionUnlocked: true,
        },
      });
    expect(spoofedReview.status).toBe(409);

    // Rehydrate cleanly as Alice in empty Container B using Firestore metadata snapshot
    const clientSnapshot = {
      status: 'unfinished' as const,
      solved: false,
      gaveUp: false,
      solutionUnlocked: false,
      bestScore: 550,
      bestScorePercent: 55,
      attemptsCount: 1,
      maxAttempts: 3,
      hintsRevealed: 1,
      lastSubmittedAnswer: 'Partial finding from preview container',
      draftState: {
        answer: 'WIP analysis carried over via Firestore',
        answerFormat: 'freeform' as const,
        notes: 'Check port 443 egress spikes',
        bookmarkedEvidenceIds: [scenario.evidence[0].id],
        markedLines: { [scenario.evidence[0].id]: [1] },
        updatedAt: '2026-06-01T12:05:00.000Z',
      },
    };

    const resumeB = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        clientSnapshot,
      });

    expect(resumeB.status).toBe(200);
    expect(generateSpyB).not.toHaveBeenCalled();
    expect(resumeB.body.challenge.title).toBe(scenario.title);
    expect(resumeB.body.challenge.hintsRevealed).toBe(1);
    expect(resumeB.body.challenge.revealedHints).toEqual(['HINT_ONE_SECRET']);
    expect(resumeB.body.challenge.attemptsUsed).toBe(0);
    expect(resumeB.body.challenge.expectedAnswer).toBeUndefined();
    expect(resumeB.body.draftState.notes).toBe('Check port 443 egress spikes');

    // Ask Gemini in Container B while unfinished -> must stay active_learning and never leak solution
    const tutorActiveRes = await request(appB)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeType: 'dynamic',
        challengeId,
        sessionId: `review-${challengeId}`, // non-UUID review prefix must be safely handled
        question: 'What log pattern should I examine next?',
        sealedScenario,
      });
    expect(tutorActiveRes.status).toBe(200);
    expect(capturedTutorParams[0].mode).toBe('active_learning');

    // Finish solving on Container B -> returns signed completionProof & unlocks solutionBreakdown
    const finalSubmitB = await request(appB)
      .post(`/api/dynamic-challenges/${resumeB.body.challenge.sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Complete root cause and containment remediation' });

    expect(finalSubmitB.status).toBe(200);
    expect(finalSubmitB.body.correct).toBe(true);
    expect(finalSubmitB.body.completed).toBe(true);
    expect(typeof finalSubmitB.body.completionProof).toBe('string');
    expect(finalSubmitB.body.solutionBreakdown.correctSolution).toBe(scenario.expectedAnswer);

    const validCompletionProof = finalSubmitB.body.completionProof as string;

    // Spin up a THIRD empty Container C to verify completed challenge review + replay + post_completion tutor via completionProof
    const dirC = createTempDir();
    const configC = loadServerConfig({
      dataDir: dirC,
      geminiApiKey: 'shared-project-key-123',
      fallbackChallengePoolEnabled: false,
    });
    const { app: appC } = await createApp({
      config: configC,
      store: new LocalAtomicStore(configC),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: generateSpyB,
        evaluateSubmission: evaluateSpyB,
        askTutorStream: async (params, onDelta) => {
          capturedTutorParams.push(params);
          onDelta?.('Post-completion review insight.');
          return {
            reply: 'Post-completion review insight.',
            model: 'gemini-test',
            tokensUsed: 25,
            promptTokens: 15,
            candidateTokens: 10,
          };
        },
      },
      enableFrontendMiddleware: false,
    });

    const reviewC = await request(appC)
      .post(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        completionProof: validCompletionProof,
        clientSnapshot: {
          status: 'completed',
          solved: true,
          solutionUnlocked: true,
          bestScore: finalSubmitB.body.score,
          bestScorePercent: 94,
          attemptsCount: 2,
          hintsRevealed: 1,
        },
      });
    expect(reviewC.status).toBe(200);
    expect(reviewC.body.solutionBreakdown.correctSolution).toBe(scenario.expectedAnswer);
    expect(reviewC.body.completionProof).toBe(validCompletionProof);

    const tutorPostRes = await request(appC)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeType: 'dynamic',
        challengeId,
        question: 'Explain why this containment works.',
        sealedScenario,
        completionProof: validCompletionProof,
      });
    expect(tutorPostRes.status).toBe(200);
    expect(capturedTutorParams[capturedTutorParams.length - 1].mode).toBe('post_completion');

    const replayC = await request(appC)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-alice')
      .send({
        sealedScenario,
        completionProof: validCompletionProof,
      });
    expect(replayC.status).toBe(200);
    expect(replayC.body.challenge.isReplay).toBe(true);
    expect(replayC.body.challenge.unrankedPractice).toBe(true);
    expect(generateSpyB).not.toHaveBeenCalled();
  });

  it('warns on startup when SCENARIO_SEAL_SECRET is unset with managed keys, upgrades legacy unfinished seals via /seal-missing, and logs sealed rejection diagnostics without secrets', async () => {
    const devWithoutSealSecret = loadServerConfig({
      nodeEnv: 'development',
      geminiApiKey: '__AI_MANAGED_DEV_KEY_PLACEHOLDER',
      scenarioSealSecret: '',
    });
    const devWarn = validateStartupConfig(devWithoutSealSecret, {});
    expect(devWarn.warnings.some((w) => w.includes('SCENARIO_SEAL_SECRET'))).toBe(true);

    const prodWithSealSecret = loadServerConfig({
      nodeEnv: 'production',
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-prod',
      geminiApiKey: '__AI_MANAGED_PROD_KEY_PLACEHOLDER',
      scenarioSealSecret: 'shared-preview-prod-seal-secret-123',
    });
    expect(validateStartupConfig(prodWithSealSecret, {}).warnings).toEqual([]);

    // Generate an unfinished challenge in Container A while SCENARIO_SEAL_SECRET is still unset (legacy env-scoped seal)
    const dirA = createTempDir();
    const dirB = createTempDir();
    const scenario = makeScenarioData(3);
    const sharedScenarioSealSecret = 'shared-preview-prod-seal-secret-xyz';

    const configLegacyA = loadServerConfig({
      dataDir: dirA,
      geminiApiKey: '__AI_DEV_CONTAINER_SCOPED_KEY',
      scenarioSealSecret: '',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
    });
    const storeLegacyA = new LocalAtomicStore(configLegacyA);
    const { app: appLegacyA } = await createApp({
      config: configLegacyA,
      store: storeLegacyA,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: async () => scenario,
        evaluateSubmission: async () => ({
          correct: false,
          scorePercent: 25,
          feedback: 'Needs work.',
          keyPointsCovered: [],
          keyPointsMissed: ['Root cause'],
          tokensUsed: 50,
        }),
      },
      enableFrontendMiddleware: false,
    });

    const genRes = await request(appLegacyA)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { challengeId, sealedScenario: legacySeal } = genRes.body as {
      challengeId: string;
      sealedScenario: string;
    };

    // In Container B (Published) with DIFFERENT Gemini key and shared SCENARIO_SEAL_SECRET, the legacy seal fails with 403 and emits structured warning
    const loggerB = new StructuredLogger(true);
    const warnLogs: Array<Record<string, unknown>> = [];
    vi.spyOn(loggerB, 'warn').mockImplementation((event, fields) => {
      warnLogs.push({ event, ...(fields ?? {}) });
    });
    const configB = loadServerConfig({
      dataDir: dirB,
      nodeEnv: 'production',
      allowLocalPersistenceInProduction: true,
      geminiApiKey: '__AI_PUBLISHED_CONTAINER_SCOPED_KEY',
      scenarioSealSecret: sharedScenarioSealSecret,
      fallbackChallengePoolEnabled: false,
    });
    const { app: appB } = await createApp({
      config: configB,
      store: new LocalAtomicStore(configB),
      logger: loggerB,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: async () => {
          throw new Error('Must not regenerate');
        },
        evaluateSubmission: async () => ({
          correct: true,
          scorePercent: 100,
          feedback: 'OK',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 10,
        }),
      },
      enableFrontendMiddleware: false,
    });

    const rejectedRes = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({ sealedScenario: legacySeal });
    expect(rejectedRes.status).toBe(403);
    expect(rejectedRes.body.errorCode).toBe('sealed_scenario_auth_failed');

    const rejectLog = warnLogs.find((l) => l.event === 'dynamic_sealed_scenario_rejected');
    expect(rejectLog).toBeDefined();
    expect(rejectLog?.challengeId).toBe(challengeId);
    expect(rejectLog?.errorCode).toBe('sealed_scenario_auth_failed');
    expect(rejectLog?.hasScenarioSealSecret).toBe(true);
    expect(rejectLog?.usingManagedGeminiKey).toBe(true);
    expect(JSON.stringify(rejectLog)).not.toContain(sharedScenarioSealSecret);
    expect(JSON.stringify(rejectLog)).not.toContain('__AI_PUBLISHED');

    // Now Preview Container A is restarted with the shared SCENARIO_SEAL_SECRET configured
    const configUpgradedA = loadServerConfig({
      dataDir: dirA,
      geminiApiKey: '__AI_DEV_CONTAINER_SCOPED_KEY',
      scenarioSealSecret: sharedScenarioSealSecret,
      fallbackChallengePoolEnabled: false,
    });
    const { app: appUpgradedA } = await createApp({
      config: configUpgradedA,
      store: new LocalAtomicStore(configUpgradedA),
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: async () => scenario,
        evaluateSubmission: async () => ({
          correct: false,
          scorePercent: 25,
          feedback: 'Needs work.',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 50,
        }),
      },
      enableFrontendMiddleware: false,
    });

    // /seal-missing detects that legacySeal is not encrypted with the primary SCENARIO_SEAL_SECRET and returns an upgraded seal
    const upgradeRes = await request(appUpgradedA)
      .post('/api/dynamic-challenges/library/seal-missing')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeIds: [challengeId],
        existingSealsById: { [challengeId]: legacySeal },
      });
    expect(upgradeRes.status).toBe(200);
    const upgradedSeal = upgradeRes.body.sealedById[challengeId] as string;
    expect(upgradedSeal).toMatch(/^brs1\./);
    expect(upgradedSeal).not.toBe(legacySeal);
    expect(isSealedWithPrimaryKey(upgradedSeal, 'uid-alice', challengeId, configUpgradedA)).toBe(true);

    // Calling /seal-missing again with the upgraded seal returns no replacement (avoids redundant Firestore writes)
    const noopRes = await request(appUpgradedA)
      .post('/api/dynamic-challenges/library/seal-missing')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeIds: [challengeId],
        existingSealsById: { [challengeId]: upgradedSeal },
      });
    expect(noopRes.status).toBe(200);
    expect(noopRes.body.sealedById).toEqual({});

    // Empty Published Container B can now resume the saved challenge seamlessly with the upgraded seal
    const resumedB = await request(appB)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({ sealedScenario: upgradedSeal });
    expect(resumedB.status).toBe(200);
    expect(resumedB.body.challenge.challengeId).toBe(challengeId);
    expect(resumedB.body.challenge.title).toBe(scenario.title);
  });
});

describe('Firestore Sync Client Utilities & Spark Quota Efficiency', () => {
  it('filters, sorts, and paginates saved challenge summaries purely in-memory (0 Firestore reads)', () => {
    const now = Date.now();
    const summaries: SavedChallengeSummary[] = [
      {
        challengeId: 'c1',
        incidentId: 'INC-001',
        title: 'BGP Hijack Route Leak',
        domain: 'Routing Security',
        difficulty: 'Hard',
        severity: 'Critical',
        environment: 'Core ISP',
        maxScore: 1500,
        source: 'live_generated',
        version: 1,
        generatedAt: new Date(now - 2 * 86_400_000).toISOString(),
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 1350,
        bestScorePercent: 90,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: true,
        lastPlayedAt: new Date(now - 1 * 86_400_000).toISOString(),
        completedAt: new Date(now - 1 * 86_400_000).toISOString(),
        hasDraft: false,
      },
      {
        challengeId: 'c2',
        incidentId: 'INC-002',
        title: 'Kerberoasting Active Directory',
        domain: 'Identity & Access',
        difficulty: 'Medium',
        severity: 'High',
        environment: 'Corp AD',
        maxScore: 1250,
        source: 'live_generated',
        version: 1,
        generatedAt: new Date(now - 45 * 86_400_000).toISOString(),
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 0,
        bestScorePercent: 0,
        attemptsCount: 0,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 1,
        favorite: false,
        lastPlayedAt: new Date(now - 45 * 86_400_000).toISOString(),
        completedAt: null,
        hasDraft: true,
      },
    ];

    const favCompleted = filterAndPaginateSavedSummaries(summaries, {
      favoriteOnly: true,
      status: 'completed',
      dateRange: '7d',
      q: 'BGP',
    });
    expect(favCompleted.summary).toEqual({
      total: 2,
      unfinished: 1,
      completed: 1,
      favorites: 1,
      limit: 100,
    });
    expect(favCompleted.items.map((i) => i.challengeId)).toEqual(['c1']);

    const thirtyDaysOnly = filterAndPaginateSavedSummaries(summaries, { dateRange: '30d' });
    expect(thirtyDaysOnly.totalFiltered).toBe(1);
    expect(thirtyDaysOnly.items[0].challengeId).toBe('c1');
  });

  it('bounds Firestore challenge documents safely under MAX_SAFE_FIRESTORE_DOC_BYTES while preserving sealedScenario', () => {
    const hugeAttemptHistory = Array.from({ length: 12 }, (_, idx) => ({
      attemptId: `att-${idx}`,
      challengeId: 'ch-size-test',
      sessionId: `sess-${idx}`,
      runMode: 'primary' as const,
      attemptNumber: (idx % 3) + 1,
      submittedAnswer: 'A'.repeat(20_000),
      evaluation: {
        sessionId: `sess-${idx}`,
        correct: false,
        score: 200,
        pointsAwarded: 0,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'B'.repeat(60_000),
        keyPointsCovered: [],
        keyPointsMissed: [],
        alreadySubmitted: true,
      },
      createdAt: '2026-06-01T00:00:00.000Z',
    }));

    const oversizedDoc = {
      uid: 'uid-alice',
      challengeId: 'ch-size-test',
      sealedScenario: 'brs1.valid.tag.payload',
      evidence: [
        {
          id: 'ev-big',
          label: 'Large Log',
          category: 'Syslog',
          content: 'L'.repeat(120_000),
        },
      ],
      attemptHistory: hugeAttemptHistory,
    };

    expect(estimateUtf8ByteLength(oversizedDoc)).toBeGreaterThan(MAX_SAFE_FIRESTORE_DOC_BYTES);
    const compacted = fitSavedChallengePayloadWithinLimit(oversizedDoc);
    expect(estimateUtf8ByteLength(compacted)).toBeLessThanOrEqual(MAX_SAFE_FIRESTORE_DOC_BYTES);
    expect(compacted.sealedScenario).toBe('brs1.valid.tag.payload');
  });

  it('extracts cross-environment hydration snapshots and gates solutionBreakdown behind unlocked completion', () => {
    const locked = extractSavedChallengeHydration(
      {
        uid: 'uid-alice',
        challengeId: 'ch-hyd-1',
        title: 'Supply Chain Compromise',
        domain: 'Supply Chain Security',
        difficulty: 'Medium',
        severity: 'High',
        status: 'unfinished',
        solved: false,
        solutionUnlocked: false,
        sealedScenario: 'brs1.abc.def.ghi',
        solutionBreakdown: { correctSolution: 'SHOULD_NOT_APPEAR_WHILE_UNFINISHED' },
      },
      'ch-hyd-1'
    );
    expect(locked.sealedScenario).toBe('brs1.abc.def.ghi');
    expect(locked.reviewResponse.solutionBreakdown).toBeNull();
    expect(locked.clientSnapshot.status).toBe('unfinished');

    const unlocked = extractSavedChallengeHydration(
      {
        uid: 'uid-alice',
        challengeId: 'ch-hyd-1',
        title: 'Supply Chain Compromise',
        domain: 'Supply Chain Security',
        difficulty: 'Medium',
        severity: 'High',
        status: 'completed',
        solved: true,
        solutionUnlocked: true,
        sealedScenario: 'brs1.abc.def.ghi',
        completionProof: 'hmac-proof-123',
        solutionBreakdown: { correctSolution: 'VERIFIED_SOLUTION' },
      },
      'ch-hyd-1'
    );
    expect(unlocked.completionProof).toBe('hmac-proof-123');
    expect(unlocked.reviewResponse.solutionBreakdown?.correctSolution).toBe('VERIFIED_SOLUTION');
  });

  it('never silently swallows Firestore errors and maps permission/offline/quota failures cleanly to retryable FirestoreSyncError', () => {
    const permErr = toFirestoreSyncError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      OperationType.LIST,
      'users/uid-alice/savedChallenges'
    );
    expect(permErr).toBeInstanceOf(FirestoreSyncError);
    expect(permErr.code).toBe('permission-denied');
    expect(permErr.retryable).toBe(true);
    expect(permErr.message).toMatch(/sign-in session expired|permission/i);
    expect(permErr.message).toContain('Challenge Library');

    const quotaErr = toFirestoreSyncError(
      { code: 'resource-exhausted', message: 'Quota exceeded.' },
      OperationType.WRITE,
      'users/uid-alice/savedChallenges/c1'
    );
    expect(quotaErr.code).toBe('resource-exhausted');
    expect(quotaErr.retryable).toBe(true);
    expect(extractFirestoreErrorCode(quotaErr)).toBe('resource-exhausted');

    expect(MAX_DELETED_TOMBSTONE_IDS).toBe(250);
  });
});

describe('Read-Only Library Sync Endpoint, Legacy Resilience & Diagnostic Logging', () => {
  it('enforces auth/ownership on GET /library/:id/sync, makes 0 sessions/writes/AI calls, protects rubrics/solutions, and handles malformed legacy records without 500', async () => {
    const dir = createTempDir();
    const scenario = makeScenarioData(2);
    const generateSpy = vi.fn(async () => scenario);
    const evaluateSpy = vi.fn(async () => ({
      resultStatus: 'partially_correct' as const,
      correct: false,
      scorePercent: 50,
      feedback: 'Good start.',
      whatYouGotRight: ['Spotted indicator.'],
      whatYouMissed: ['Need remediation.'],
      keyPointsCovered: ['Indicator'],
      keyPointsMissed: ['Remediation'],
      recommendedNextSteps: ['Add containment'],
      tokensUsed: 100,
    }));

    const config = loadServerConfig({
      dataDir: dir,
      geminiApiKey: 'sync-test-secret',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: generateSpy,
        evaluateSubmission: evaluateSpy,
      },
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { challengeId, sessionId } = genRes.body as { challengeId: string; sessionId: string };

    // Reveal 1 hint so hintsRevealed=1 while hints 2 & 3 stay hidden
    const hintRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(hintRes.status).toBe(200);

    // Corrupt draftState & attempts subtly on disk to mimic legacy/partial persisted data
    const savedEntriesPath = path.join(dir, 'user-saved-challenges.json');
    const savedEntries = JSON.parse(fs.readFileSync(savedEntriesPath, 'utf-8')) as Array<Record<string, unknown>>;
    savedEntries[0].draftState = { answerFormat: 'freeform', notes: 'Legacy draft without answer/bookmarks' };
    fs.writeFileSync(savedEntriesPath, JSON.stringify(savedEntries, null, 2), 'utf-8');

    const attemptsPath = path.join(dir, 'dynamic-attempts.json');
    if (fs.existsSync(attemptsPath)) {
      const atts = JSON.parse(fs.readFileSync(attemptsPath, 'utf-8')) as Array<Record<string, unknown>>;
      for (const a of atts) delete a.createdAt;
      fs.writeFileSync(attemptsPath, JSON.stringify(atts, null, 2), 'utf-8');
    }

    // Auth & ownership guards
    const guestSync = await request(app).get(`/api/dynamic-challenges/library/${challengeId}/sync`);
    expect(guestSync.status).toBe(401);

    const bobSync = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/sync`)
      .set('Authorization', 'Bearer token-bob');
    expect(bobSync.status).toBe(403);

    const missingSync = await request(app)
      .get('/api/dynamic-challenges/library/99999999-9999-4999-8999-999999999999/sync')
      .set('Authorization', 'Bearer token-alice');
    expect(missingSync.status).toBe(404);

    // Spy on mutating session methods and AI calls to verify /sync is strictly read-only
    const createSessionSpy = vi.spyOn(store, 'createDynamicSession');
    const linkSessionSpy = vi.spyOn(store, 'recordSavedChallengeSessionLink');
    generateSpy.mockClear();
    evaluateSpy.mockClear();

    const libRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(libRes.status).toBe(200);
    expect(libRes.body.items).toHaveLength(1);

    const syncRes = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/sync`)
      .set('Authorization', 'Bearer token-alice');
    expect(syncRes.status).toBe(200);
    expect(createSessionSpy).not.toHaveBeenCalled();
    expect(linkSessionSpy).not.toHaveBeenCalled();
    expect(generateSpy).not.toHaveBeenCalled();
    expect(evaluateSpy).not.toHaveBeenCalled();

    // Unrevealed solutions, private rubrics, and hints 2-3 must remain strictly protected
    expect(syncRes.body.challenge.expectedAnswer).toBeUndefined();
    expect(syncRes.body.challenge.evaluationCriteria).toBeUndefined();
    expect(syncRes.body.challenge.rubric).toBeUndefined();
    expect(syncRes.body.challenge.explanation).toBeUndefined();
    expect(syncRes.body.challenge.revealedHints).toEqual(['HINT_ONE_SECRET']);
    expect(syncRes.body.solutionBreakdown).toBeNull();
    expect(syncRes.body.completionProof).toBeUndefined();
    expect(syncRes.body.challenge.sealedScenario).toMatch(/^brs1\./);
  });

  it('logs structured diagnostic context with requestId and redacted tokens on HTTP 500 and returns sanitized error JSON', async () => {
    const dir = createTempDir();
    const config = loadServerConfig({
      dataDir: dir,
      geminiApiKey: 'super-secret-gemini-key-999',
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const errorLogs: Array<Record<string, unknown>> = [];
    vi.spyOn(logger, 'error').mockImplementation((event, fields) => {
      errorLogs.push({ event, ...(fields ?? {}) });
    });

    const { app } = await createApp({
      config,
      store,
      logger,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: async () => makeScenarioData(0),
        evaluateSubmission: async () => ({
          correct: false,
          scorePercent: 0,
          feedback: 'nope',
          keyPointsCovered: [],
          keyPointsMissed: [],
          tokensUsed: 1,
        }),
      },
      enableFrontendMiddleware: false,
    });

    vi.spyOn(store, 'listUserSavedChallenges').mockRejectedValueOnce(
      new Error('Simulated disk read failure with key AIzaSyFakeSecretToken1234567890')
    );

    const res = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice')
      .set('X-Request-Id', 'req-diag-500-test');

    expect(res.status).toBe(500);
    expect(res.headers['x-request-id']).toBe('req-diag-500-test');
    expect(res.body).toEqual({ error: 'Internal server error.' });

    const libErrLog = errorLogs.find((l) => l.event === 'dynamic_library_list_error');
    expect(libErrLog).toBeDefined();
    expect(libErrLog?.requestId).toBe('req-diag-500-test');
    expect(libErrLog?.databaseMode).toBe('local-atomic');
    expect(String(libErrLog?.message)).toContain('[REDACTED]');
    expect(String(libErrLog?.message)).not.toContain('AIzaSyFakeSecretToken');
  });

  it('chunks fetchMissingScenarioSeals across >25 challenge IDs cleanly without dropping items beyond index 25', async () => {
    const ids = Array.from({ length: 60 }, (_, idx) =>
      `00000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`
    );
    const existingSealsById: Record<string, string> = {};
    for (let i = 0; i < 12; i++) {
      existingSealsById[ids[i * 4]] = `brs1.mock.${i}.payload`;
    }

    const receivedBatches: Array<{
      challengeIds: string[];
      existingSealsById?: Record<string, string>;
    }> = [];

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        challengeIds: string[];
        existingSealsById?: Record<string, string>;
      };
      receivedBatches.push(body);
      const sealedById: Record<string, string> = {};
      for (const id of body.challengeIds) {
        sealedById[id] = `brs1.upgraded.${id.slice(-4)}`;
      }
      return new Response(
        JSON.stringify({ sealedById, completionProofsById: {} }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch;

    try {
      const result = await fetchMissingScenarioSeals(ids, 'token-alice', undefined, existingSealsById);
      expect(receivedBatches.length).toBeGreaterThanOrEqual(3);
      for (const batch of receivedBatches) {
        expect(batch.challengeIds.length).toBeLessThanOrEqual(25);
        expect(Object.keys(batch.existingSealsById ?? {}).length).toBeLessThanOrEqual(5);
      }
      expect(Object.keys(result.sealedById)).toHaveLength(60);
      expect(result.sealedById[ids[59]]).toBe('brs1.upgraded.0060');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('captures monotonic bestScorePercent across primary, view-solution, and replay submissions in backend store while keeping replays unranked', async () => {
    const dir = createTempDir();
    const scenario = makeScenarioData(10);
    const config = loadServerConfig({
      dataDir: dir,
      geminiApiKey: '',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
    });
    const store = new LocalAtomicStore(config);
    let evalScorePercent = 45;
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: createTokenVerifier(),
      gemini: {
        generateScenario: async () => scenario,
        evaluateSubmission: async () => ({
          resultStatus: (evalScorePercent >= 100 ? 'correct' : 'partially_correct') as 'correct' | 'partially_correct',
          correct: evalScorePercent >= 100,
          scorePercent: evalScorePercent,
          feedback: `Evaluated at ${evalScorePercent}%.`,
          whatYouGotRight: ['Evidence check'],
          whatYouMissed: evalScorePercent >= 100 ? [] : ['Remediation'],
          keyPointsCovered: ['Evidence check'],
          keyPointsMissed: evalScorePercent >= 100 ? [] : ['Remediation'],
          recommendedNextSteps: ['Review evidence'],
          rubricBreakdown: (scenario.rubric ?? []).map((r) => ({
            category: r.category,
            scorePercent: evalScorePercent,
            maxWeight: r.weight,
            assessment: (evalScorePercent >= 80 ? 'strong' : 'partial') as 'strong' | 'partial',
            rationale: 'Evaluated.',
          })),
          tokensUsed: 40,
        }),
      },
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium' });
    expect(genRes.status).toBe(200);
    const { challengeId, sessionId } = genRes.body as { challengeId: string; sessionId: string };

    // 1. Primary partial attempt (45%)
    evalScorePercent = 45;
    const sub1 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Partial finding' });
    expect(sub1.status).toBe(200);
    expect(sub1.body.scorePercent).toBe(45);

    // 2. View Solution (0%) -> completes challenge, preserves 45% best
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(giveUpRes.status).toBe(200);

    // 3. Replay -> high score (90%), unranked (pointsAwarded: 0)
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(replayRes.status).toBe(200);
    const replaySessionId = replayRes.body.challenge.sessionId as string;

    evalScorePercent = 90;
    const replayHigh = await request(app)
      .post(`/api/dynamic-challenges/${replaySessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Much better replay answer' });
    expect(replayHigh.status).toBe(200);
    expect(replayHigh.body.isReplay).toBe(true);
    expect(replayHigh.body.unrankedPractice).toBe(true);
    expect(replayHigh.body.pointsAwarded).toBe(0);
    expect(replayHigh.body.dynamicStats.totalPoints).toBe(sub1.body.pointsAwarded);

    // 4. Replay -> lower score (30%) retains 90% best
    evalScorePercent = 30;
    const replayLow = await request(app)
      .post(`/api/dynamic-challenges/${replaySessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answer: 'Weaker second replay answer' });
    expect(replayLow.status).toBe(200);
    expect(replayLow.body.pointsAwarded).toBe(0);

    const libRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-alice');
    expect(libRes.status).toBe(200);
    expect(libRes.body.items[0].challengeId).toBe(challengeId);
    expect(libRes.body.items[0].bestScorePercent).toBe(90);
    expect(libRes.body.items[0].gaveUp).toBe(true);

    const reviewRes = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer token-alice');
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.entry.bestScorePercent).toBe(90);
  });
});

