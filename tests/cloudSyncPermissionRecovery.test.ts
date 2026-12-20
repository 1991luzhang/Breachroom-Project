import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockAuthState,
  mockGetDoc,
  mockGetDocs,
  mockUpdateDoc,
  mockRunTransaction,
  mockWriteBatch,
  mockReload,
} = vi.hoisted(() => ({
  mockAuthState: { currentUser: null as User | null },
  mockGetDoc: vi.fn(),
  mockGetDocs: vi.fn(),
  mockUpdateDoc: vi.fn(),
  mockRunTransaction: vi.fn(),
  mockWriteBatch: vi.fn(),
  mockReload: vi.fn(async () => {}),
}));

vi.mock('firebase/auth', () => ({
  reload: mockReload,
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    query: vi.fn((ref: unknown) => ref),
    where: vi.fn(),
    limit: vi.fn(),
    orderBy: vi.fn(),
    getDoc: mockGetDoc,
    getDocs: mockGetDocs,
    updateDoc: mockUpdateDoc,
    runTransaction: mockRunTransaction,
    writeBatch: mockWriteBatch,
    serverTimestamp: vi.fn(() => ({ _methodName: 'serverTimestamp' })),
    deleteField: vi.fn(() => ({ _methodName: 'deleteField' })),
  };
});

vi.mock('../src/utils/firebase', () => ({
  auth: mockAuthState,
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  getFirebaseRuntimeIdentity: () => ({
    projectId: 'ringed-bus-f6t0w',
    firestoreDatabaseId: 'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
    authDomain: 'ringed-bus-f6t0w.firebaseapp.com',
  }),
  isFirestoreOfflineError: () => false,
  isFirestorePermissionError: (err: unknown) =>
    Boolean(
      err &&
        typeof err === 'object' &&
        (('code' in err && (err as { code?: unknown }).code === 'permission-denied') ||
          ('message' in err && /missing or insufficient permissions/i.test(String((err as { message?: unknown }).message))))
    ),
  handleFirestoreError: vi.fn((err: unknown, op: string, path: string | null) => {
    throw new Error(JSON.stringify({ error: String(err), operationType: op, path }));
  }),
}));

import {
  backfillSavedChallengeSealsInFirestore,
  extractSavedChallengeHydration,
  loadAllSavedChallengesWithTombstonesFromFirestore,
  runWithFreshAuthTokenRetry,
  saveChallengeToFirestore,
  toFirestoreSyncError,
  updateSavedChallengeDraftInFirestore,
  updateSavedChallengeHintsInFirestore,
} from '../src/utils/firestoreSync';
import { saveAcademyProgressToFirestore } from '../src/utils/academySync';
import { OperationType } from '../src/utils/firebase';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

function makeVerifiedUser(
  uid: string,
  options?: { emailVerified?: boolean; tokenEmailVerifiedClaim?: boolean }
): User {
  const emailVerified = options?.emailVerified ?? true;
  const claimVal = options?.tokenEmailVerifiedClaim ?? emailVerified;
  return {
    uid,
    email: `${uid}@example.com`,
    displayName: `Analyst ${uid}`,
    emailVerified,
    getIdToken: vi.fn(async () => `fresh-token-${uid}`),
    getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: claimVal } })),
  } as unknown as User;
}

describe('Cloud Sync Permission Diagnostics, Token Refresh & Schema Recovery', () => {
  beforeEach(() => {
    mockAuthState.currentUser = null;
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockUpdateDoc.mockReset();
    mockRunTransaction.mockReset();
    mockWriteBatch.mockReset();
    mockReload.mockClear();
  });

  it('produces accurate, actionable error messages instead of blaming email verification for verified accounts', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1. Verified user with verified token claim -> reports exact operation & resource, NOT "Ensure your email is verified"
    mockAuthState.currentUser = makeVerifiedUser('uid-verified-1', {
      emailVerified: true,
      tokenEmailVerifiedClaim: true,
    });
    const verifiedPermErr = toFirestoreSyncError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      OperationType.UPDATE,
      'users/uid-verified-1/savedChallenges/ch-1',
      { tokenEmailVerifiedClaim: true }
    );
    expect(verifiedPermErr.message).toMatch(/updating Challenge Library \(update\)/i);
    expect(verifiedPermErr.message).not.toMatch(/Ensure your email is verified/i);

    // 2. Verified user whose JWT claim is still stale (email_verified: false) -> explains token refresh
    const staleTokenErr = toFirestoreSyncError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      OperationType.LIST,
      'users/uid-verified-1/savedChallenges',
      { tokenEmailVerifiedClaim: false }
    );
    expect(staleTokenErr.message).toMatch(/verified email token has not refreshed yet/i);

    // 3. Unverified user -> specifically instructs email verification
    mockAuthState.currentUser = makeVerifiedUser('uid-unverified', { emailVerified: false });
    const unverifiedErr = toFirestoreSyncError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      OperationType.WRITE,
      'users/uid-unverified/academyProgress/aaa-01'
    );
    expect(unverifiedErr.message).toMatch(/Email verification is required/i);

    // 4. Signed-out user -> informs sign-in session expired
    mockAuthState.currentUser = null;
    const expiredErr = toFirestoreSyncError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      OperationType.GET,
      'users/uid-expired/private/encounterHistory'
    );
    expect(expiredErr.message).toMatch(/sign-in session expired/i);

    errSpy.mockRestore();
  });

  it('automatically force-refreshes the Firebase Auth ID token and retries once on permission-denied', async () => {
    const user = makeVerifiedUser('uid-refresh-1');
    mockAuthState.currentUser = user;

    let attempts = 0;
    const result = await runWithFreshAuthTokenRetry(user, async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
        err.code = 'permission-denied';
        throw err;
      }
      return 'synced-ok';
    });

    expect(result).toBe('synced-ok');
    expect(attempts).toBe(2);
    expect(mockReload).toHaveBeenCalledTimes(1);
    expect((user.getIdToken as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(true);
  });

  it('recovers gracefully in backfillSavedChallengeSealsInFirestore when a completed doc already has sealedScenario and only needs completionProof', async () => {
    const user = makeVerifiedUser('uid-backfill-1');
    mockAuthState.currentUser = user;

    const batchUpdates: Array<{ path: string; data: Record<string, unknown> }> = [];
    mockWriteBatch.mockReturnValue({
      update: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
        batchUpdates.push({ path: ref.path, data });
      }),
      commit: vi.fn(async () => {
        const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
        err.code = 'permission-denied';
        throw err;
      }),
    });

    // Existing Firestore doc ALREADY has sealedScenario, only missing completionProof
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        uid: user.uid,
        status: 'completed',
        sealedScenario: 'brs1.existing.ciphertext.tag',
        completionProof: null,
      }),
    });
    mockUpdateDoc.mockResolvedValueOnce(undefined);

    await backfillSavedChallengeSealsInFirestore(user, [
      {
        challengeId: 'ch-completed-1',
        sealedScenario: 'brs1.fresh-random-iv.ciphertext.tag',
        completionProof: 'hmac-proof-valid-123',
      },
    ]);

    expect(mockUpdateDoc).toHaveBeenCalledTimes(1);
    const [, updatePayload] = mockUpdateDoc.mock.calls[0] as [
      { path: string },
      Record<string, unknown>,
    ];
    expect(updatePayload.sealedScenario).toBeUndefined();
    expect(updatePayload.completionProof).toBe('hmac-proof-valid-123');
    expect(updatePayload.updatedAt).toBeDefined();
  });

  it('skips redundant no-op writes and never overwrites existing sealedScenario on completed challenges in saveChallengeToFirestore', async () => {
    const user = makeVerifiedUser('uid-completed-1');
    mockAuthState.currentUser = user;

    const txUpdate = vi.fn();
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      return await cb({
        get: vi.fn(async () => ({
          exists: () => true,
          data: () => ({
            uid: user.uid,
            challengeId: 'ch-done-1',
            status: 'completed',
            favorite: false,
            replayCount: 1,
            lastPlayedAt: '2026-12-14T10:00:00.000Z',
            sealedScenario: 'brs1.original.seal',
            completionProof: null,
          }),
        })),
        update: txUpdate,
        set: vi.fn(),
      });
    });

    await saveChallengeToFirestore(user, {
      challenge: {
        sessionId: 'sess-1',
        challengeId: 'ch-done-1',
        title: 'BGP Route Leak',
        domain: 'Routing Security and BGP',
        difficulty: 'Medium',
        briefing: 'Briefing',
        objective: 'Objective',
        evidence: [],
        hintsTotal: 3,
        hintsRevealed: 0,
        revealedHints: [],
        hintPenaltyPerHint: 75,
        expiresAt: '2026-12-15T00:00:00.000Z',
        maxScore: 1000,
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        sealedScenario: 'brs1.new-random-iv.seal',
      },
      summary: {
        challengeId: 'ch-done-1',
        incidentId: 'INC-1',
        title: 'BGP Route Leak',
        domain: 'Routing Security and BGP',
        difficulty: 'Medium',
        severity: 'High',
        environment: 'ISP Core',
        maxScore: 1000,
        source: 'live_generated',
        version: 1,
        generatedAt: '2026-12-14T09:00:00.000Z',
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 950,
        bestScorePercent: 95,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 1,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: '2026-12-14T10:00:00.000Z',
        completedAt: '2026-12-14T10:00:00.000Z',
        hasDraft: false,
      },
      completionProof: 'hmac-proof-xyz',
    });

    expect(txUpdate).toHaveBeenCalledTimes(1);
    const [, payload] = txUpdate.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(payload.sealedScenario).toBeUndefined();
    expect(payload.completionProof).toBe('hmac-proof-xyz');
  });

  it('still loads Challenge Library across verified accounts even if encounterHistory read fails transiently', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const accountA = makeVerifiedUser('uid-account-alpha');
    mockAuthState.currentUser = accountA;

    mockGetDocs.mockResolvedValueOnce({
      docs: [
        {
          id: 'ch-alpha-1',
          data: () => ({
            uid: accountA.uid,
            challengeId: 'ch-alpha-1',
            incidentId: 'INC-A1',
            title: 'TACACS+ Fallback Bypass',
            domain: 'AAA, TACACS+ and RADIUS',
            difficulty: 'Hard',
            severity: 'Critical',
            environment: 'Campus Core',
            maxScore: 1200,
            source: 'live_generated',
            status: 'completed',
            solved: true,
            gaveUp: false,
            solutionUnlocked: true,
            bestScore: 1100,
            bestScorePercent: 92,
            attemptsCount: 1,
            maxAttempts: 3,
            replayCount: 0,
            hintsRevealed: 0,
            favorite: true,
            hasDraft: false,
            generatedAt: '2026-12-14T08:00:00.000Z',
            lastPlayedAt: '2026-12-14T09:00:00.000Z',
            completedAt: '2026-12-14T09:00:00.000Z',
            briefing: 'Core switch allowed local login.',
            objective: 'Identify AAA failure.',
            investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
            sealedScenario: 'brs1.alpha',
            completionProof: 'proof-alpha',
          }),
        },
      ],
    });

    mockGetDoc.mockImplementation(async (ref: { path: string }) => {
      if (ref.path.endsWith('/private/deletedChallenges')) {
        return { exists: () => false };
      }
      if (ref.path.endsWith('/private/encounterHistory')) {
        const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
        err.code = 'permission-denied';
        throw err;
      }
      return { exists: () => false };
    });

    const loaded = await loadAllSavedChallengesWithTombstonesFromFirestore(accountA);
    expect(loaded).not.toBeNull();
    expect(loaded?.summaries).toHaveLength(1);
    expect(loaded?.summaries[0].challengeId).toBe('ch-alpha-1');
    expect(loaded?.hasSealedById['ch-alpha-1']).toBe(true);
    expect(loaded?.hasCompletionProofById['ch-alpha-1']).toBe(true);
    expect(loaded?.encounterHistory?.length).toBeGreaterThanOrEqual(1);

    // Account isolation: switching active auth user blocks stale accountA calls
    const accountB = makeVerifiedUser('uid-account-beta');
    mockAuthState.currentUser = accountB;
    const staleResult = await loadAllSavedChallengesWithTombstonesFromFirestore(accountA);
    expect(staleResult).toBeNull();

    errSpy.mockRestore();
  });

  it('preserves legacy academyProgress firstAttempt map verbatim and deletes legacy completionType on update', async () => {
    const user = makeVerifiedUser('uid-academy-legacy');
    mockAuthState.currentUser = user;

    const legacyFirstAttempt = {
      attemptNumber: 1,
      scorePercent: 85,
      passed: true,
      submittedAt: '2026-11-01T12:00:00.000Z',
      answers: { q1: 'tacacs' },
      // Notice: legacy record had NO practiceMode key!
    };

    const txUpdate = vi.fn();
    mockRunTransaction.mockImplementationOnce(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      return cb({
        get: vi.fn(async () => ({
          exists: () => true,
          data: () => ({
            uid: user.uid,
            challengeId: 'aaa-01',
            topicSlug: 'aaa-tacacs-radius',
            status: 'completed',
            completed: true,
            completionType: 'independent',
            solutionViewed: false,
            favorite: false,
            attemptsCount: 1,
            bestScorePercent: 85,
            firstAttempt: legacyFirstAttempt,
            bestAttempt: legacyFirstAttempt,
            latestAttempt: legacyFirstAttempt,
            revealedHintIndexes: [],
            revealedHints: [],
            draft: {
              answers: {},
              notes: '',
              bookmarkedEvidenceIds: [],
              markedLines: {},
              updatedAt: '2026-11-01T12:00:00.000Z',
            },
            lastPlayedAt: '2026-11-01T12:00:00.000Z',
            firstCompletedAt: '2026-11-01T12:00:00.000Z',
            updatedAt: '2026-11-01T12:00:00.000Z',
          }),
        })),
        update: txUpdate,
        set: vi.fn(),
      });
    });

    await saveAcademyProgressToFirestore(user, {
      uid: user.uid,
      challengeId: 'aaa-01',
      topicSlug: 'aaa-tacacs-radius',
      status: 'completed',
      completed: true,
      solutionViewed: true,
      favorite: true,
      attemptsCount: 1,
      bestScorePercent: 85,
      firstAttempt: {
        ...legacyFirstAttempt,
        practiceMode: false,
      },
      bestAttempt: {
        ...legacyFirstAttempt,
        practiceMode: false,
      },
      latestAttempt: {
        ...legacyFirstAttempt,
        practiceMode: false,
      },
      revealedHintIndexes: [],
      revealedHints: [],
      draft: {
        answers: {},
        notes: 'Reviewed explanation',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: '2026-12-14T10:00:00.000Z',
      },
      lastPlayedAt: '2026-12-14T10:00:00.000Z',
      firstCompletedAt: '2026-11-01T12:00:00.000Z',
      updatedAt: '2026-12-14T10:00:00.000Z',
    });

    expect(txUpdate).toHaveBeenCalledTimes(1);
    const [, updatePayload] = txUpdate.mock.calls[0] as [unknown, Record<string, unknown>];
    expect(updatePayload.firstAttempt).toEqual(legacyFirstAttempt);
    expect(updatePayload.firstCompletedAt).toBe('2026-11-01T12:00:00.000Z');
    expect(updatePayload.completionType).toEqual({ _methodName: 'deleteField' });
    expect(updatePayload.favorite).toBe(true);
  });

  it('treats late draft and hint updates on already-completed challenges as clean no-ops instead of throwing permission-denied', async () => {
    const user = makeVerifiedUser('uid-terminal-lock');
    mockAuthState.currentUser = user;

    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    mockRunTransaction.mockRejectedValueOnce(permErr).mockRejectedValueOnce(permErr);
    mockUpdateDoc.mockRejectedValue(permErr);
    mockGetDoc.mockResolvedValue({
      exists: () => true,
      data: () => ({
        uid: user.uid,
        challengeId: 'ch-finished-9',
        status: 'completed',
      }),
    });

    await expect(
      updateSavedChallengeDraftInFirestore(user, 'ch-finished-9', {
        answer: 'Late debounced draft',
        answerFormat: 'selection',
        selectedAnswers: {},
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
      })
    ).resolves.toMatchObject({ ok: false, status: 'no_op' });

    await expect(
      updateSavedChallengeHintsInFirestore(user, 'ch-finished-9', 1, ['Hint 1'])
    ).resolves.toMatchObject({ ok: false, status: 'no_op' });
  });

  it('surfaces a structured detailTag when backfillSavedChallengeSealsInFirestore encounters a schema permission denial', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const user = makeVerifiedUser('uid-backfill-diag');
    mockAuthState.currentUser = user;

    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    mockWriteBatch.mockReturnValue({
      update: vi.fn(),
      commit: vi.fn(async () => {
        throw permErr;
      }),
    });
    mockGetDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        uid: user.uid,
        challengeId: 'ch-legacy-bad',
        title: 'Legacy Doc',
        domain: 'Routing Security and BGP',
        difficulty: 'Medium',
        status: 'completed',
        solved: false,
        bestScore: 0,
        attemptsCount: 3,
        unexpectedLegacyField: 'foo',
      }),
    });
    mockUpdateDoc.mockRejectedValueOnce(permErr);

    await expect(
      backfillSavedChallengeSealsInFirestore(user, [
        { challengeId: 'ch-legacy-bad', completionProof: 'proof-123' },
      ])
    ).rejects.toThrow(/\(update:backfill:unknown_keys:unexpectedLegacyField\)/i);

    errSpy.mockRestore();
  });

  it('automatically retries without top-level completionProof while preserving completionProof inside latestEvaluation when top-level completionProof is denied', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const user = makeVerifiedUser('uid-proof-fallback');
    mockAuthState.currentUser = user;

    const permErr = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    const writtenPayloads: Record<string, unknown>[] = [];
    const existingDoc = {
      uid: user.uid,
      challengeId: 'ch-fallback-1',
      incidentId: 'INC-FB1',
      title: 'BGP Hijack',
      domain: 'Routing Security and BGP',
      difficulty: 'Easy',
      severity: 'High',
      environment: 'ISP Core',
      maxScore: 1000,
      source: 'live_generated',
      status: 'unfinished',
      solved: false,
      gaveUp: false,
      solutionUnlocked: false,
      bestScore: 0,
      bestScorePercent: 0,
      attemptsCount: 2,
      maxAttempts: 3,
      replayCount: 0,
      hintsRevealed: 0,
      favorite: false,
      hasDraft: true,
      generatedAt: '2026-12-14T10:00:00.000Z',
      lastPlayedAt: '2026-12-14T10:05:00.000Z',
      completedAt: null,
      briefing: 'Briefing',
      objective: 'Objective',
      sealedScenario: 'brs1.seal',
      createdAt: { toDate: () => new Date('2026-12-14T10:00:00.000Z') },
      updatedAt: { toDate: () => new Date('2026-12-14T10:05:00.000Z') },
    };

    mockRunTransaction.mockImplementation(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      return cb({
        get: vi.fn(async (ref: { path?: string }) => {
          if (ref?.path?.includes('encounterHistory')) {
            return { exists: () => false, data: () => undefined };
          }
          return {
            exists: () => true,
            data: () => existingDoc,
          };
        }),
        update: vi.fn((_ref: unknown, payload: Record<string, unknown>) => {
          writtenPayloads.push(payload);
          if ('completionProof' in payload) {
            throw permErr;
          }
        }),
        set: vi.fn(),
      });
    });

    await expect(
      saveChallengeToFirestore(user, {
        challenge: {
          sessionId: 'sess-fb1',
          challengeId: 'ch-fallback-1',
          title: 'BGP Hijack',
          domain: 'Routing Security and BGP',
          difficulty: 'Easy',
          briefing: 'Briefing',
          objective: 'Objective',
          evidence: [],
          hintsTotal: 3,
          hintsRevealed: 0,
          revealedHints: [],
          hintPenaltyPerHint: 75,
          expiresAt: '2026-12-15T00:00:00.000Z',
          maxScore: 1000,
          investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
          attemptsUsed: 3,
          maxAttempts: 3,
        },
        latestEvaluation: {
          sessionId: 'sess-fb1',
          alreadySubmitted: false,
          resultStatus: 'incorrect',
          correct: false,
          scorePercent: 0,
          score: 0,
          pointsAwarded: 0,
          maxScore: 1000,
          hintsUsed: 0,
          hintPenalty: 0,
          feedback: 'Review route filters.',
          whatYouGotRight: [],
          whatYouMissed: ['RPKI ROA validation'],
          keyPointsCovered: [],
          keyPointsMissed: ['RPKI ROA validation'],
          recommendedNextSteps: ['Enable RPKI'],
          attemptsUsed: 3,
          maxAttempts: 3,
          attemptsRemaining: 0,
          canRetry: false,
          completed: true,
          gaveUp: false,
          solutionBreakdown: {
            correctSolution: 'Apply RPKI ROA filtering.',
            incidentSummary: 'Route leak.',
            rootCause: 'Missing prefix list.',
            stepByStepExplanation: ['Step 1'],
            remediationSteps: ['Add prefix list'],
            keyTakeaways: ['Always filter BGP'],
            keyEvidence: ['bgp.log'],
            cybersecurityConcepts: ['BGP'],
            defensiveRecommendations: ['RPKI'],
          },
          completionProof: 'hmac-proof-fallback-xyz',
        },
        solutionBreakdown: {
          correctSolution: 'Apply RPKI ROA filtering.',
          incidentSummary: 'Route leak.',
          rootCause: 'Missing prefix list.',
          stepByStepExplanation: ['Step 1'],
          remediationSteps: ['Add prefix list'],
          keyTakeaways: ['Always filter BGP'],
          keyEvidence: ['bgp.log'],
          cybersecurityConcepts: ['BGP'],
          defensiveRecommendations: ['RPKI'],
        },
        completionProof: 'hmac-proof-fallback-xyz',
      })
    ).resolves.toMatchObject({ ok: true, status: 'written' });

    // First 2 savedChallenge tx attempts (initial + fresh-token retry) included top-level completionProof
    // and were rejected; 3rd omitted top-level completionProof while preserving it in latestEvaluation and succeeded.
    expect(writtenPayloads.length).toBe(3);
    const finalPayload = writtenPayloads[writtenPayloads.length - 1];
    expect(finalPayload.status).toBe('completed');
    expect(finalPayload.completionProof).toBeUndefined();
    expect((finalPayload.latestEvaluation as { completionProof?: string })?.completionProof).toBe(
      'hmac-proof-fallback-xyz'
    );

    const hydrated = extractSavedChallengeHydration(
      { ...existingDoc, ...finalPayload },
      'ch-fallback-1'
    );
    expect(hydrated.completionProof).toBe('hmac-proof-fallback-xyz');
    expect(hydrated.reviewResponse.completionProof).toBe('hmac-proof-fallback-xyz');

    warnSpy.mockRestore();
  });

  it('updates bestScore and bestScorePercent monotonically on already-completed challenges during replay without regressing or overwriting completion fields', async () => {
    const user = makeVerifiedUser('uid-replay-best');
    mockAuthState.currentUser = user;

    let storedDoc: Record<string, unknown> = {
      uid: user.uid,
      challengeId: 'ch-replay-best-1',
      incidentId: 'INC-RB1',
      title: 'Kubelet Exposure',
      domain: 'Kubernetes & Containers',
      difficulty: 'Medium',
      severity: 'High',
      environment: 'EKS Prod',
      maxScore: 1000,
      source: 'live_generated',
      status: 'completed',
      solved: false,
      gaveUp: true,
      solutionUnlocked: true,
      bestScore: 0,
      bestScorePercent: 0,
      attemptsCount: 0,
      maxAttempts: 3,
      replayCount: 1,
      hintsRevealed: 0,
      favorite: false,
      hasDraft: false,
      generatedAt: '2026-12-14T10:00:00.000Z',
      lastPlayedAt: '2026-12-14T10:05:00.000Z',
      completedAt: '2026-12-14T10:05:00.000Z',
      briefing: 'Briefing',
      objective: 'Objective',
      sealedScenario: 'brs1.original.seal',
      completionProof: 'proof-original',
    };

    const txUpdates: Record<string, unknown>[] = [];
    mockRunTransaction.mockImplementation(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      return cb({
        get: vi.fn(async () => ({
          exists: () => true,
          data: () => storedDoc,
        })),
        update: vi.fn((_ref: unknown, payload: Record<string, unknown>) => {
          txUpdates.push(payload);
          storedDoc = { ...storedDoc, ...payload };
        }),
        set: vi.fn(),
      });
    });

    const baseChallenge = {
      sessionId: 'replay-sess-rb1',
      challengeId: 'ch-replay-best-1',
      title: 'Kubelet Exposure',
      domain: 'Kubernetes & Containers',
      difficulty: 'Medium' as const,
      briefing: 'Briefing',
      objective: 'Objective',
      evidence: [],
      hintsTotal: 3,
      hintsRevealed: 0,
      revealedHints: [],
      hintPenaltyPerHint: 75,
      expiresAt: '2026-12-15T00:00:00.000Z',
      maxScore: 1000,
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      isReplay: true,
      unrankedPractice: true,
    };

    // 1. Replay scores 90% -> updates bestScorePercent while leaving ranked bestScore and terminal fields untouched
    await saveChallengeToFirestore(user, {
      challenge: baseChallenge,
      latestEvaluation: {
        sessionId: 'replay-sess-rb1',
        alreadySubmitted: false,
        resultStatus: 'partially_correct',
        correct: false,
        scorePercent: 90,
        score: 900,
        pointsAwarded: 0,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'Great replay.',
        keyPointsCovered: ['Anonymous auth'],
        keyPointsMissed: ['Webhook'],
        attemptsUsed: 0,
        maxAttempts: 3,
        attemptsRemaining: 0,
        canRetry: true,
        completed: false,
        gaveUp: false,
        isReplay: true,
        unrankedPractice: true,
      },
    });

    expect(txUpdates).toHaveLength(1);
    expect(txUpdates[0].bestScore).toBeUndefined();
    expect(txUpdates[0].bestScorePercent).toBe(90);
    expect(txUpdates[0].status).toBeUndefined();
    expect(txUpdates[0].solved).toBeUndefined();
    expect(txUpdates[0].gaveUp).toBeUndefined();
    expect(txUpdates[0].sealedScenario).toBeUndefined();
    expect(txUpdates[0].completionProof).toBeUndefined();

    // 2. Subsequent lower replay (40%) never lowers bestScorePercent
    await saveChallengeToFirestore(user, {
      challenge: baseChallenge,
      latestEvaluation: {
        sessionId: 'replay-sess-rb1',
        alreadySubmitted: false,
        resultStatus: 'incorrect',
        correct: false,
        scorePercent: 40,
        score: 400,
        pointsAwarded: 0,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'Lower replay.',
        keyPointsCovered: [],
        keyPointsMissed: ['All'],
        attemptsUsed: 0,
        maxAttempts: 3,
        attemptsRemaining: 0,
        canRetry: true,
        completed: false,
        gaveUp: false,
        isReplay: true,
        unrankedPractice: true,
      },
    });

    expect(storedDoc.bestScore).toBe(0);
    expect(storedDoc.bestScorePercent).toBe(90);
  });
});
