// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
  ReplayChallengeResponse,
  ReviewChallengeResponse,
  SavedChallengeAttemptRecord,
  SavedChallengeSummary,
  SavedInvestigationDraft,
} from '../src/types/game';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import {
  listLocalDynamicReplayDraftIds,
  loadLocalDynamicDraft,
  saveLocalDynamicDraftWithStatus,
} from '../src/utils/guestChallengeLibrary';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const fetchChallengeLibraryMock = vi.fn();
const replaySavedChallengeMock = vi.fn();
const reviewSavedChallengeMock = vi.fn();
const saveDraftServerMock = vi.fn();
const syncSavedChallengeFromServerMock = vi.fn();

const loadAllFirestoreMock = vi.fn();
const getHydrationFirestoreMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();
const recordReplayFirestoreMock = vi.fn();

let activeMockUser = {
  uid: 'user-stale-replay-a',
  email: 'device-a@breachroom.local',
  emailVerified: true,
  displayName: 'Device A Analyst',
  getIdToken: vi.fn(async () => 'valid-token-a'),
};

const stableGetFreshToken = vi.fn(async () => 'valid-token-a');

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: activeMockUser,
    loading: false,
    authReady: true,
    getFreshToken: stableGetFreshToken,
    refreshUser: vi.fn(async () => {}),
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hover: vi.fn(),
    success: vi.fn(),
    unlock: vi.fn(),
    hint: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../src/utils/firestoreSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/firestoreSync')>(
    '../src/utils/firestoreSync'
  );
  return {
    ...actual,
    loadAllSavedChallengesWithTombstonesFromFirestore: (...args: unknown[]) =>
      loadAllFirestoreMock(...args),
    getSavedChallengeHydrationFromFirestore: (...args: unknown[]) =>
      getHydrationFirestoreMock(...args),
    updateSavedChallengeDraftInFirestore: (...args: unknown[]) =>
      updateDraftFirestoreMock(...args),
    saveChallengeToFirestore: (...args: unknown[]) => saveChallengeFirestoreMock(...args),
    recordSavedChallengeReplayInFirestore: (...args: unknown[]) =>
      recordReplayFirestoreMock(...args),
    backfillSavedChallengeSealsInFirestore: vi.fn(async () => {}),
    loadEncounterHistoryFromFirestore: vi.fn(async () => []),
  };
});

vi.mock('../src/utils/dynamicChallenges', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/dynamicChallenges')>(
    '../src/utils/dynamicChallenges'
  );
  return {
    ...actual,
    fetchDynamicStats: vi.fn(async () => ({
      challengesAttempted: 1,
      challengesSolved: 1,
      solutionsViewed: 0,
      accuracyPercent: 100,
      totalPoints: 925,
      byDifficulty: {},
      byDomain: {},
    })),
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: true,
      tier: 'free',
      status: 'none',
      dailyUsed: 1,
      dailyLimit: 5,
      monthlyUsed: 1,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
    })),
    fetchChallengeLibrary: (...args: unknown[]) => fetchChallengeLibraryMock(...args),
    replaySavedChallenge: (...args: unknown[]) => replaySavedChallengeMock(...args),
    reviewSavedChallenge: (...args: unknown[]) => reviewSavedChallengeMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    syncSavedChallengeFromServer: (...args: unknown[]) =>
      syncSavedChallengeFromServerMock(...args),
    fetchMissingScenarioSeals: vi.fn(async () => ({
      sealedById: {},
      completionProofsById: {},
    })),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

const OPTION_ORDER: Record<string, string[]> = {
  root_cause: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
  remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
};

function makeChallenge(
  challengeId: string,
  sessionId: string,
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId,
    challengeId,
    incidentId: 'INC-REPLAY-01',
    environment: 'Enterprise Core',
    severity: 'High',
    title: 'Stale Replay TACACS Incident',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    briefing: 'Investigate unauthorized VTY access during a TACACS outage.',
    objective: 'Identify root cause and remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'EDGE-R1 Running Config',
        category: 'config',
        content: 'aaa authentication login default group tacacs+ none',
      },
      {
        id: 'ev-2',
        label: 'EDGE-R1 Syslog',
        category: 'syslog',
        content: 'Login Success [user: ops_temp] [method: none]',
      },
    ],
    topology: null,
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS.map((f) => ({
      ...f,
      options: f.options.map((o) => ({ ...o })),
    })),
    passingScorePercent: 80,
    recommendedReportSections: [],
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 0,
    servedFromFallbackPool: false,
    savedToLibrary: true,
    generatedAt: '2026-05-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeCompletedSummary(
  challengeId: string,
  overrides: Partial<SavedChallengeSummary> = {}
): SavedChallengeSummary {
  return {
    challengeId,
    version: 2,
    source: 'live_generated',
    incidentId: 'INC-REPLAY-01',
    title: 'Stale Replay TACACS Incident',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    status: 'completed',
    solved: true,
    gaveUp: false,
    solutionUnlocked: true,
    bestScore: 925,
    maxScore: 1000,
    bestScorePercent: 93,
    attemptsCount: 1,
    maxAttempts: 3,
    replayCount: 2,
    hintsRevealed: 1,
    favorite: false,
    hasDraft: true,
    hasInProgressReplayDraft: false,
    draftRevision: 4,
    draftCompleted: true,
    generatedAt: '2026-05-01T09:00:00.000Z',
    lastPlayedAt: '2026-05-01T11:00:00.000Z',
    completedAt: '2026-05-01T09:30:00.000Z',
    ...overrides,
  };
}

function makeOfficialEvaluation(sessionId: string): DynamicChallengeEvaluation {
  return {
    sessionId,
    resultStatus: 'correct',
    correct: true,
    scorePercent: 93,
    score: 925,
    pointsAwarded: 925,
    maxScore: 1000,
    hintsUsed: 1,
    hintPenalty: 75,
    feedback: 'Accurate root cause and containment.',
    keyPointsCovered: ['AAA fallback none'],
    keyPointsMissed: [],
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 0,
    canRetry: false,
    completed: true,
    gaveUp: false,
    solutionBreakdown: {
      correctSolution: 'Replace fallback none with local break-glass authentication.',
      rootCause: 'AAA fallback none',
      stepByStepExplanation: ['Inspect ev-1', 'Correlate ev-2'],
      keyEvidence: ['ev-1', 'ev-2'],
      cybersecurityConcepts: ['Fail-closed AAA'],
      defensiveRecommendations: ['Use local fallback'],
    },
    alreadySubmitted: true,
  };
}

function makeAttemptHistory(challengeId: string, sessionId: string): SavedChallengeAttemptRecord[] {
  return [
    {
      attemptId: 'att-official-1',
      uid: activeMockUser.uid,
      challengeId,
      sessionId,
      runMode: 'primary',
      attemptNumber: 1,
      submittedAnswer: 'Official submitted answer',
      evaluation: makeOfficialEvaluation(sessionId),
      createdAt: '2026-05-01T09:30:00.000Z',
    },
  ];
}

function makeDraftRev2Unfinished(): SavedInvestigationDraft {
  return {
    answer: 'Outdated Replay Draft Rev 2',
    answerFormat: 'selection',
    selectedAnswers: {
      root_cause: 'opt_b',
      remediation: ['opt_c'],
    },
    optionOrderByField: OPTION_ORDER,
    notes: 'Device A stale replay rev 2 notes',
    bookmarkedEvidenceIds: ['ev-1'],
    markedLines: { 'ev-1': [1] },
    completed: false,
    revision: 2,
    updatedAt: '2026-05-01T10:00:00.000Z',
  };
}

function makeDraftRev4Completed(): SavedInvestigationDraft {
  return {
    answer: 'Latest Completed Attempt Rev 4',
    answerFormat: 'selection',
    selectedAnswers: {
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    },
    optionOrderByField: OPTION_ORDER,
    notes: 'Device B completed attempt rev 4 notes',
    bookmarkedEvidenceIds: ['ev-2'],
    markedLines: { 'ev-2': [2] },
    completed: true,
    revision: 4,
    updatedAt: '2026-05-01T11:00:00.000Z',
  };
}

function makeRawFirestoreDoc(
  challenge: DynamicChallengePublic,
  summary: SavedChallengeSummary,
  draftState: SavedInvestigationDraft | null,
  attemptHistory: SavedChallengeAttemptRecord[]
) {
  return {
    ...summary,
    briefing: challenge.briefing,
    objective: challenge.objective,
    evidence: challenge.evidence,
    investigationFields: challenge.investigationFields,
    draftState,
    latestEvaluation: makeOfficialEvaluation(challenge.sessionId),
    lastSubmittedAnswer: draftState?.answer ?? '',
    attemptHistory,
    completionProof: 'proof-official-1',
    sealedScenario: 'sealed-v1-test',
  };
}

function makeHydration(
  challenge: DynamicChallengePublic,
  entry: SavedChallengeSummary,
  draftState: SavedInvestigationDraft | null,
  attemptHistory: SavedChallengeAttemptRecord[]
) {
  const latestEvaluation = makeOfficialEvaluation(challenge.sessionId);
  const reviewResponse: ReviewChallengeResponse = {
    challenge,
    entry,
    draftState,
    latestEvaluation,
    lastSubmittedAnswer: draftState?.answer ?? '',
    solutionBreakdown: latestEvaluation.solutionBreakdown ?? null,
    attemptHistory,
    completionProof: 'proof-official-1',
  };
  return {
    reviewResponse,
    sealedScenario: 'sealed-v1-test',
    completionProof: 'proof-official-1',
    clientSnapshot: {
      status: entry.status,
      solved: entry.solved,
      gaveUp: entry.gaveUp,
      solutionUnlocked: entry.solutionUnlocked,
      bestScore: entry.bestScore,
      bestScorePercent: entry.bestScorePercent,
      attemptsCount: entry.attemptsCount,
      hintsRevealed: entry.hintsRevealed,
      favorite: entry.favorite,
      replayCount: entry.replayCount,
      draftState,
      latestEvaluation,
      lastSubmittedAnswer: reviewResponse.lastSubmittedAnswer,
      attemptHistory,
      completedAt: entry.completedAt,
      lastPlayedAt: entry.lastPlayedAt,
    },
  };
}

function WorkspaceHarness({
  initialDraft = INITIAL_DYNAMIC_DRAFT,
  initialView = 'library',
  onDraftInspect,
}: {
  initialDraft?: DynamicSessionDraft;
  initialView?: 'generate' | 'library' | 'workspace';
  onDraftInspect?: (draft: DynamicSessionDraft) => void;
}) {
  const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
  return (
    <DynamicChallengeWorkspace
      onBackHome={() => {}}
      onRequestSignIn={() => {}}
      draft={draft}
      onDraftChange={(updater) => {
        setDraft((prev) => {
          const next = typeof updater === 'function' ? updater(prev) : updater;
          onDraftInspect?.(next);
          return next;
        });
      }}
      initialView={initialView}
    />
  );
}

describe('Dynamic Challenge Stale Replay Recovery Regression Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    saveDraftServerMock.mockResolvedValue({
      ok: true,
      status: 'written',
      revision: 5,
      updatedAt: new Date().toISOString(),
    });
    updateDraftFirestoreMock.mockResolvedValue({
      ok: true,
      status: 'written',
      draftPersisted: true,
      draftRevision: 5,
    });
    saveChallengeFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
    recordReplayFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
  });

  afterEach(() => {
    cleanup();
  });

  it('Scenario 1: Device A saved synced replay rev 2; Device B completed rev 4 -> Device A discards outdated local replay, shows Review, and Review displays rev 4 answers', async () => {
    const challengeId = 'chal-stale-replay-1';
    const sessionId = '11111111-1111-4111-8111-111111111111';
    const challenge = makeChallenge(challengeId, sessionId);
    const rev2Local = makeDraftRev2Unfinished();
    const rev4Completed = makeDraftRev4Completed();
    const history = makeAttemptHistory(challengeId, sessionId);

    // Device A previously saved replay rev 2 (synchronized)
    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, rev2Local, {
      isReplay: true,
      unsynced: false,
      baseRevision: 2,
      force: true,
    });
    expect(listLocalDynamicReplayDraftIds(activeMockUser.uid).has(challengeId)).toBe(true);

    // Backend still lags at rev 2 unfinished while Firestore has Device B's completed rev 4!
    const laggingBackendSummary = makeCompletedSummary(challengeId, {
      hasInProgressReplayDraft: true,
      draftRevision: 2,
      draftCompleted: false,
      replayCount: 1,
    });
    const newerFirestoreSummary = makeCompletedSummary(challengeId, {
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
      replayCount: 2,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [laggingBackendSummary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [newerFirestoreSummary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {
        [challengeId]: makeRawFirestoreDoc(challenge, newerFirestoreSummary, rev4Completed, history),
      },
    });
    reviewSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: laggingBackendSummary,
      draftState: rev2Local,
      latestEvaluation: makeOfficialEvaluation(sessionId),
      lastSubmittedAnswer: rev2Local.answer,
      solutionBreakdown: makeOfficialEvaluation(sessionId).solutionBreakdown ?? null,
      attemptHistory: history,
      completionProof: 'proof-official-1',
    } satisfies ReviewChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, newerFirestoreSummary, rev4Completed, history)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    // Library MUST discard outdated synced local replay rev 2 and display Review (NOT Resume!)
    const reviewBtn = await screen.findByRole('button', { name: /^Review$/i });
    expect(reviewBtn).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Resume$/i })).toBeNull();
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)).toBeNull();
    expect(listLocalDynamicReplayDraftIds(activeMockUser.uid).has(challengeId)).toBe(false);

    // Clicking Review MUST display rev 4's latest saved answers (NOT rev 2!) and preserve official results
    fireEvent.click(reviewBtn);
    await waitFor(() => {
      expect(latestDraft?.isReviewMode).toBe(true);
    });
    expect(latestDraft!.selectedAnswers).toEqual(rev4Completed.selectedAnswers);
    expect(latestDraft!.notes).toBe(rev4Completed.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });
    expect(latestDraft!.reviewEntry?.bestScore).toBe(925);
    expect(latestDraft!.reviewEntry?.bestScorePercent).toBe(93);
    expect(latestDraft!.attemptHistory).toHaveLength(1);
  });

  it('Scenario 2: Device A has unsynchronized replay edits (baseRev 2) while Device B completes rev 4 -> preserves local edits, displays conflict, never attaches rev 4 to rev 2', async () => {
    const challengeId = 'chal-unsynced-replay-2';
    const sessionId = '22222222-2222-4222-8222-222222222222';
    const challenge = makeChallenge(challengeId, sessionId);
    const unsyncedLocalRev2: SavedInvestigationDraft = {
      ...makeDraftRev2Unfinished(),
      notes: 'Unsynced offline replay edits on Device A',
      updatedAt: '2026-05-01T10:45:00.000Z',
    };
    const rev4Completed = makeDraftRev4Completed();
    const history = makeAttemptHistory(challengeId, sessionId);
    const summaryRev4 = makeCompletedSummary(challengeId, {
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
    });

    // Seed genuinely unsynchronized local replay edits on Device A
    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, unsyncedLocalRev2, {
      isReplay: true,
      unsynced: true,
      baseRevision: 2,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summaryRev4],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summaryRev4],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {
        [challengeId]: makeRawFirestoreDoc(challenge, summaryRev4, rev4Completed, history),
      },
    });
    replaySavedChallengeMock.mockResolvedValue({
      challenge: { ...challenge, isReplay: true, unrankedPractice: true },
      entry: summaryRev4,
      draftState: rev4Completed,
    } satisfies ReplayChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summaryRev4, rev4Completed, history)
    );
    updateDraftFirestoreMock.mockImplementation(
      async (_u: unknown, _id: string, _d: SavedInvestigationDraft, opts?: { expectedRevision?: number }) => {
        if ((opts?.expectedRevision ?? 0) < 4) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: 4,
            existingDraft: rev4Completed,
            message: 'Draft conflict: cloud is at revision 4.',
          };
        }
        return { ok: true, status: 'written', draftPersisted: true, draftRevision: 5 };
      }
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    // Unsynchronized local replay edits MUST NOT be deleted by library sync -> Resume stays available
    const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)?.unsynced).toBe(true);

    // Opening Resume preserves Device A's unsynced local replay edits AND displays the conflict banner
    fireEvent.click(resumeBtn);
    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeTruthy();
    });
    expect(latestDraft!.selectedAnswers).toEqual(unsyncedLocalRev2.selectedAnswers);
    expect(latestDraft!.notes).toBe('Unsynced offline replay edits on Device A');

    // Clicking Save Progress WITHOUT approving conflict MUST send expectedRevision=2 (NEVER 4!)
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(2);

    // Resolving via "Load Latest Cloud Draft" adopts rev 4, clears stale local replay, and updates Library to Review
    fireEvent.click(screen.getByTestId('resolve-conflict-load-cloud'));
    await waitFor(() => {
      expect(screen.queryByTestId('draft-conflict-banner')).toBeNull();
    });
    expect(latestDraft!.selectedAnswers).toEqual(rev4Completed.selectedAnswers);
    expect(latestDraft!.notes).toBe(rev4Completed.notes);
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)).toBeNull();
    expect(listLocalDynamicReplayDraftIds(activeMockUser.uid).has(challengeId)).toBe(false);

    // Returning to Challenge Library now shows Review instead of Resume
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Review$/i })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /^Resume$/i })).toBeNull();
  });

  it('Scenario 3: Valid latest unfinished replay remains resumable and restores exact draft and revision', async () => {
    const challengeId = 'chal-valid-replay-3';
    const sessionId = '33333333-3333-4333-8333-333333333333';
    const challenge = makeChallenge(challengeId, sessionId);
    const unfinishedRev3: SavedInvestigationDraft = {
      answer: 'Valid Unfinished Replay Rev 3',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_c',
        remediation: ['opt_b', 'opt_c'],
      },
      optionOrderByField: OPTION_ORDER,
      notes: 'Active unfinished replay notes rev 3',
      bookmarkedEvidenceIds: ['ev-1', 'ev-2'],
      markedLines: { 'ev-1': [1] },
      completed: false,
      revision: 3,
      updatedAt: '2026-05-01T12:00:00.000Z',
    };
    const history = makeAttemptHistory(challengeId, sessionId);
    const summaryWithReplay = makeCompletedSummary(challengeId, {
      hasInProgressReplayDraft: true,
      draftRevision: 3,
      draftCompleted: false,
    });

    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, unfinishedRev3, {
      isReplay: true,
      unsynced: false,
      baseRevision: 3,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summaryWithReplay],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summaryWithReplay],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {
        [challengeId]: makeRawFirestoreDoc(challenge, summaryWithReplay, unfinishedRev3, history),
      },
    });
    replaySavedChallengeMock.mockResolvedValue({
      challenge: { ...challenge, isReplay: true, unrankedPractice: true },
      entry: summaryWithReplay,
      draftState: unfinishedRev3,
    } satisfies ReplayChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summaryWithReplay, unfinishedRev3, history)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    // Valid latest unfinished replay stays resumable
    const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
    expect(screen.queryByRole('button', { name: /^Review$/i })).toBeNull();
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)?.draft.revision).toBe(3);

    fireEvent.click(resumeBtn);
    await waitFor(() => {
      expect(latestDraft?.notes).toBe(unfinishedRev3.notes);
    });
    expect(latestDraft!.selectedAnswers).toEqual(unfinishedRev3.selectedAnswers);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-1', 'ev-2']);
    expect(screen.queryByTestId('draft-conflict-banner')).toBeNull();

    // Next save binds expectedRevision to 3
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(3);
  });

  it('Scenario 4: Refreshing the browser does not restore an invalidated replay', async () => {
    const challengeId = 'chal-refresh-invalidated-4';
    const sessionId = '44444444-4444-4444-8444-444444444444';
    const challenge = makeChallenge(challengeId, sessionId);
    const rev2Local = makeDraftRev2Unfinished();
    const rev4Completed = makeDraftRev4Completed();
    const history = makeAttemptHistory(challengeId, sessionId);
    const summaryRev4 = makeCompletedSummary(challengeId, {
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
    });

    // Seed stale synced replay rev 2 on Device A
    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, rev2Local, {
      isReplay: true,
      unsynced: false,
      baseRevision: 2,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summaryRev4],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summaryRev4],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {
        [challengeId]: makeRawFirestoreDoc(challenge, summaryRev4, rev4Completed, history),
      },
    });

    // First mount: Library sync invalidates rev 2 and switches button to Review
    const firstRender = render(<WorkspaceHarness initialView="library" />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Review$/i })).toBeTruthy();
    });
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)).toBeNull();
    firstRender.unmount();

    // Simulate full browser refresh (fresh component mount against persisted localStorage)
    render(<WorkspaceHarness initialView="library" />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Review$/i })).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /^Resume$/i })).toBeNull();
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)).toBeNull();
    expect(listLocalDynamicReplayDraftIds(activeMockUser.uid).has(challengeId)).toBe(false);
  });

  it('Scenario 5: Fresh Replay starts with empty answers without changing official completion status, bestScore, or attempt history', async () => {
    const challengeId = 'chal-fresh-replay-5';
    const sessionId = '55555555-5555-4555-8555-555555555555';
    const replaySessionId = '66666666-6666-4666-8666-666666666666';
    const challenge = makeChallenge(challengeId, sessionId);
    const rev4Completed = makeDraftRev4Completed();
    const history = makeAttemptHistory(challengeId, sessionId);
    const summaryRev4 = makeCompletedSummary(challengeId, {
      status: 'completed',
      solved: true,
      bestScore: 925,
      bestScorePercent: 93,
      replayCount: 2,
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summaryRev4],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summaryRev4],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {
        [challengeId]: makeRawFirestoreDoc(challenge, summaryRev4, rev4Completed, history),
      },
    });
    replaySavedChallengeMock.mockResolvedValue({
      challenge: makeChallenge(challengeId, replaySessionId, {
        isReplay: true,
        unrankedPractice: true,
      }),
      entry: { ...summaryRev4, replayCount: 3 },
      draftState: rev4Completed,
    } satisfies ReplayChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summaryRev4, rev4Completed, history)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    // Open More Actions -> Replay Challenge
    fireEvent.click(await screen.findByRole('button', { name: `More actions for ${challenge.title}` }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Replay Challenge/i }));

    await waitFor(() => {
      expect(latestDraft?.challenge?.sessionId).toBe(replaySessionId);
    });

    // Replay MUST start completely empty (preserving optionOrderByField only)
    expect(latestDraft!.selectedAnswers).toEqual({});
    expect(latestDraft!.answer).toBe('');
    expect(latestDraft!.notes).toBe('');
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual([]);
    expect(latestDraft!.markedLines).toEqual({});
    expect(latestDraft!.evaluation).toBeNull();
    expect(latestDraft!.isReviewMode).toBe(false);

    // Official results MUST remain intact & official document MUST NOT be overwritten
    expect(latestDraft!.reviewEntry?.status).toBe('completed');
    expect(latestDraft!.reviewEntry?.solved).toBe(true);
    expect(latestDraft!.reviewEntry?.bestScore).toBe(925);
    expect(latestDraft!.reviewEntry?.bestScorePercent).toBe(93);
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();

    // Fresh Replay without saving MUST NOT overwrite previously saved cloud drafts
    expect(updateDraftFirestoreMock).not.toHaveBeenCalled();
    expect(saveDraftServerMock).not.toHaveBeenCalled();

    // First real save during Replay binds authoritative rev 4 as expectedRevision (never an older revision)
    const notesInput = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notesInput, { target: { value: 'New replay notes after opening replay' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][2]?.notes).toBe('New replay notes after opening replay');
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(4);
  });
});
