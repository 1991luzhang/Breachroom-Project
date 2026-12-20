// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import type {
  DynamicChallengePublic,
  DynamicSessionDraft,
  ReplayChallengeResponse,
  ResumeChallengeResponse,
  ReviewChallengeResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
} from '../src/types/game';
import { DynamicChallengeApiError } from '../src/utils/dynamicChallenges';
import {
  loadLocalDynamicDraft,
  saveLocalDynamicDraftWithStatus,
} from '../src/utils/guestChallengeLibrary';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

let activeMockUser: {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  getIdToken: () => Promise<string>;
} = {
  uid: 'user-cross-device-a',
  email: 'device-a@breachroom.local',
  emailVerified: true,
  displayName: 'Device A Analyst',
  getIdToken: vi.fn(async () => 'valid-token-a'),
};

const stableGetFreshToken = vi.fn(async () => `token-for-${activeMockUser.uid}`);

const resumeSavedChallengeMock = vi.fn();
const reviewSavedChallengeMock = vi.fn();
const replaySavedChallengeMock = vi.fn();
const saveDraftServerMock = vi.fn();
const syncChallengeServerMock = vi.fn();
const fetchChallengeLibraryMock = vi.fn();

const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();
const getHydrationFirestoreMock = vi.fn();
const loadAllFirestoreMock = vi.fn();
const recordReplayFirestoreMock = vi.fn();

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
    saveChallengeToFirestore: (...args: unknown[]) => saveChallengeFirestoreMock(...args),
    updateSavedChallengeDraftInFirestore: (...args: unknown[]) =>
      updateDraftFirestoreMock(...args),
    getSavedChallengeHydrationFromFirestore: (...args: unknown[]) =>
      getHydrationFirestoreMock(...args),
    loadAllSavedChallengesWithTombstonesFromFirestore: (...args: unknown[]) =>
      loadAllFirestoreMock(...args),
    recordSavedChallengeReplayInFirestore: (...args: unknown[]) =>
      recordReplayFirestoreMock(...args),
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
      challengesSolved: 0,
      totalPoints: 0,
      averageScorePercent: 0,
    })),
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: true,
      tier: 'free',
      status: 'none',
      dailyUsed: 0,
      dailyLimit: 5,
      monthlyUsed: 0,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
    })),
    fetchChallengeLibrary: (...args: unknown[]) => fetchChallengeLibraryMock(...args),
    resumeSavedChallenge: (...args: unknown[]) => resumeSavedChallengeMock(...args),
    reviewSavedChallenge: (...args: unknown[]) => reviewSavedChallengeMock(...args),
    replaySavedChallenge: (...args: unknown[]) => replaySavedChallengeMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    syncSavedChallengeFromServer: (...args: unknown[]) => syncChallengeServerMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

const OPTION_ORDER = {
  root_cause: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
  remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d', 'opt_e'],
};

function makeChallenge(
  challengeId: string,
  sessionId: string,
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId,
    challengeId,
    incidentId: 'INC-XDEV-01',
    environment: 'Enterprise Core',
    severity: 'High',
    title: 'Cross-Device TACACS Fallback Breach',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    briefing: 'Investigate edge authentication bypass across multiple telemetry sources.',
    objective: 'Select the root cause and remediation steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'auth.log',
        category: 'Log',
        content: 'Line 1 auth failure\nLine 2 fallback none\nLine 3 root shell',
      },
      {
        id: 'ev-2',
        label: 'edge.cfg',
        category: 'Config',
        content: 'Line 1 aaa new-model\nLine 2 aaa authentication login default group tacacs+ none\nLine 3 ip access-list WAN-IN',
      },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 3,
    savedToLibrary: true,
    generatedAt: '2026-05-01T09:00:00.000Z',
    ...overrides,
  };
}

function makeSummary(
  challengeId: string,
  overrides: Partial<SavedChallengeSummary> = {}
): SavedChallengeSummary {
  return {
    challengeId,
    version: 2,
    source: 'live_generated',
    incidentId: 'INC-XDEV-01',
    title: 'Cross-Device TACACS Fallback Breach',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    status: 'unfinished',
    solved: false,
    gaveUp: false,
    solutionUnlocked: false,
    bestScore: 0,
    bestScorePercent: 0,
    maxScore: 1000,
    attemptsCount: 0,
    maxAttempts: 3,
    replayCount: 0,
    hintsRevealed: 0,
    favorite: false,
    hasDraft: true,
    hasInProgressReplayDraft: false,
    generatedAt: '2026-05-01T09:00:00.000Z',
    lastPlayedAt: '2026-05-01T10:00:00.000Z',
    completedAt: null,
    ...overrides,
  };
}

function makeDraftA(revision: number | undefined, updatedAt = '2026-05-01T10:00:00.000Z'): SavedInvestigationDraft {
  return {
    answer: 'Answer A (Legacy/Old)',
    answerFormat: 'selection',
    selectedAnswers: {
      root_cause: 'opt_b',
      remediation: ['opt_c'],
    },
    optionOrderByField: OPTION_ORDER,
    notes: 'Notes A — older draft on Device A',
    bookmarkedEvidenceIds: ['ev-1'],
    markedLines: { 'ev-1': [1] },
    ...(revision !== undefined ? { revision } : {}),
    updatedAt,
  };
}

function makeDraftB(revision: number | undefined, updatedAt = '2026-05-01T11:00:00.000Z'): SavedInvestigationDraft {
  return {
    answer: 'Answer B (Authoritative Newer)',
    answerFormat: 'selection',
    selectedAnswers: {
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    },
    optionOrderByField: OPTION_ORDER,
    notes: 'Notes B — authoritative newer draft on Device B',
    bookmarkedEvidenceIds: ['ev-2'],
    markedLines: { 'ev-2': [2] },
    ...(revision !== undefined ? { revision } : {}),
    updatedAt,
  };
}

function makeHydration(
  challenge: DynamicChallengePublic,
  entry: SavedChallengeSummary,
  draftState: SavedInvestigationDraft | null,
  overrides: Partial<ReviewChallengeResponse> = {}
) {
  const reviewResponse: ReviewChallengeResponse = {
    challenge,
    entry,
    draftState,
    latestEvaluation: overrides.latestEvaluation ?? null,
    lastSubmittedAnswer: overrides.lastSubmittedAnswer ?? '',
    solutionBreakdown: overrides.solutionBreakdown ?? null,
    attemptHistory: overrides.attemptHistory ?? [],
    completionProof: overrides.completionProof ?? null,
  };
  return {
    reviewResponse,
    sealedScenario: 'sealed-v1-test',
    completionProof: overrides.completionProof ?? null,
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
      latestEvaluation: reviewResponse.latestEvaluation,
      lastSubmittedAnswer: reviewResponse.lastSubmittedAnswer,
      attemptHistory: reviewResponse.attemptHistory,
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

describe('Cross-Device Dynamic Draft Recovery UI Regression Suite (All 9 Scenarios)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    activeMockUser = {
      uid: 'user-cross-device-a',
      email: 'device-a@breachroom.local',
      emailVerified: true,
      displayName: 'Device A Analyst',
      getIdToken: vi.fn(async () => 'valid-token-a'),
    };
    saveChallengeFirestoreMock.mockResolvedValue({ ok: true, status: 'written', draftPersisted: true });
    recordReplayFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
    updateDraftFirestoreMock.mockImplementation(
      async (_user: unknown, _cid: string, draft: SavedInvestigationDraft, opts?: { expectedRevision?: number }) => ({
        ok: true,
        status: 'written',
        draftPersisted: true,
        draftRevision: (opts?.expectedRevision ?? draft.revision ?? 0) + 1,
      })
    );
    saveDraftServerMock.mockImplementation(
      async (
        _cid: string,
        draft: SavedInvestigationDraft,
        _token: string,
        _s?: unknown,
        _h?: unknown,
        expectedRevision?: number
      ) => ({
        ok: true,
        status: 'written',
        revision: (expectedRevision ?? draft.revision ?? 0) + 1,
      })
    );
  });

  afterEach(() => {
    cleanup();
  });

  it('Scenario 1: Resume loads Firestore rev 3 (Answer B) over Backend rev 1 (Answer A) as one inseparable record — older Answer A never inherits rev 3', async () => {
    const challengeId = 'chal-s1-fs-newer';
    const sessionId = '11111111-1111-4111-8111-111111111111';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const backendDraftRev1 = makeDraftA(1);
    const firestoreDraftRev3 = makeDraftB(3);

    const rawFsDoc = {
      ...summary,
      briefing: challenge.briefing,
      objective: challenge.objective,
      evidence: challenge.evidence,
      investigationFields: challenge.investigationFields,
      draftState: firestoreDraftRev3,
    };

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: { [challengeId]: rawFsDoc },
    });
    resumeSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: summary,
      draftState: backendDraftRev1,
      latestEvaluation: null,
      lastSubmittedAnswer: '',
      attemptHistory: [],
    } satisfies ResumeChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summary, firestoreDraftRev3)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
    fireEvent.click(resumeBtn);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });

    // Verify ALL displayed fields originate from Firestore rev 3 (Draft B)
    expect(latestDraft!.selectedAnswers).toEqual(firestoreDraftRev3.selectedAnswers);
    expect(latestDraft!.notes).toBe(firestoreDraftRev3.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    // Confirm older backend draft rev 1 was NOT pushed back over Firestore rev 3
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();

    // Subsequent Save Progress sends Answer B's content with expectedRevision: 3 (never Answer A!)
    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    const [, , savedFsPayload, savedFsOpts] = updateDraftFirestoreMock.mock.calls[0];
    expect(savedFsOpts?.expectedRevision).toBe(3);
    expect(savedFsPayload.selectedAnswers).toEqual(firestoreDraftRev3.selectedAnswers);
    expect(savedFsPayload.notes).toBe(firestoreDraftRev3.notes);
    expect(savedFsPayload.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(savedFsPayload.markedLines).toEqual({ 'ev-2': [2] });
  });

  it('Scenario 2: Resume loads Backend rev 3 (Answer B) over Firestore rev 1 (Answer A) and binds expectedRevision 3 to Backend rev 3', async () => {
    const challengeId = 'chal-s2-be-newer';
    const sessionId = '22222222-2222-4222-8222-222222222222';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const firestoreDraftRev1 = makeDraftA(1);
    const backendDraftRev3 = makeDraftB(3);

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {
        [challengeId]: {
          ...summary,
          briefing: challenge.briefing,
          objective: challenge.objective,
          evidence: challenge.evidence,
          investigationFields: challenge.investigationFields,
          draftState: firestoreDraftRev1,
        },
      },
    });
    resumeSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: summary,
      draftState: backendDraftRev3,
      latestEvaluation: null,
      lastSubmittedAnswer: '',
      attemptHistory: [],
    } satisfies ResumeChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summary, firestoreDraftRev1)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });

    expect(latestDraft!.selectedAnswers).toEqual(backendDraftRev3.selectedAnswers);
    expect(latestDraft!.notes).toBe(backendDraftRev3.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    // Backfill to Firestore carries Backend rev 3 (not stale rev 1)
    await waitFor(() => {
      expect(saveChallengeFirestoreMock).toHaveBeenCalledTimes(1);
    });
    const [, backfillArg] = saveChallengeFirestoreMock.mock.calls[0];
    expect(backfillArg.draftState?.revision).toBe(3);
    expect(backfillArg.draftState?.notes).toBe(backendDraftRev3.notes);
  });

  it('Scenario 3: Newer cloud revision discovered during background sync while editing does NOT silently advance expectedRevision and blocks silent overwrite', async () => {
    const challengeId = 'chal-s3-bg-sync';
    const sessionId = '33333333-3333-4333-8333-333333333333';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const draftRev1 = makeDraftA(1);
    const newerCloudRev3 = makeDraftB(3);

    // Seed local storage at synced rev 1 so workspace opens bound to rev 1
    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, draftRev1, {
      isReplay: false,
      unsynced: false,
      baseRevision: 1,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    // Background refreshLibrary on mount discovers Firestore has jumped to rev 3!
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {
        [challengeId]: {
          ...summary,
          briefing: challenge.briefing,
          objective: challenge.objective,
          evidence: challenge.evidence,
          investigationFields: challenge.investigationFields,
          draftState: newerCloudRev3,
        },
      },
    });

    // Firestore rejects expectedRevision < 3 as stale_conflict
    updateDraftFirestoreMock.mockImplementation(
      async (_u: unknown, _id: string, _d: SavedInvestigationDraft, opts?: { expectedRevision?: number }) => {
        if ((opts?.expectedRevision ?? 0) < 3) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: 3,
            existingDraft: newerCloudRev3,
            message: 'Draft conflict: cloud is at revision 3.',
          };
        }
        return { ok: true, status: 'written', draftPersisted: true, draftRevision: 4 };
      }
    );

    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      answer: draftRev1.answer,
      selectedAnswers: draftRev1.selectedAnswers!,
      optionOrderByField: OPTION_ORDER,
      notes: draftRev1.notes,
      bookmarkedEvidenceIds: draftRev1.bookmarkedEvidenceIds,
      markedLines: draftRev1.markedLines!,
    };

    render(<WorkspaceHarness initialDraft={initialDraft} initialView="workspace" />);

    // Conflict banner appears automatically when background sync sees rev 3 without overwriting local edits!
    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeTruthy();
    });

    // Clicking Save Progress WITHOUT clicking "Keep My Edits & Save" MUST still send expectedRevision=1 (NOT 3!)
    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(1);
    // Conflict banner remains and Save fails honestly instead of silently overwriting rev 3
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }).textContent).toMatch(/Save failed/i);
    });
  });

  it('Scenario 4: Unsynchronized local edits (baseRevision 1) conflicting with newer cloud draft (rev 3) preserve local edits on Resume and resolve cleanly', async () => {
    const challengeId = 'chal-s4-unsynced-local';
    const sessionId = '44444444-4444-4444-8444-444444444444';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const unsyncedLocal = makeDraftA(1, '2026-05-01T10:30:00.000Z');
    const cloudRev3 = makeDraftB(3, '2026-05-01T11:00:00.000Z');

    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, unsyncedLocal, {
      isReplay: false,
      unsynced: true,
      baseRevision: 1,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    resumeSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: summary,
      draftState: makeDraftA(1),
      latestEvaluation: null,
      lastSubmittedAnswer: '',
      attemptHistory: [],
    } satisfies ResumeChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(makeHydration(challenge, summary, cloudRev3));

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));

    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeTruthy();
    });
    // Local unsynced edits are preserved in the workspace
    expect(latestDraft!.notes).toBe(unsyncedLocal.notes);
    expect(latestDraft!.selectedAnswers).toEqual(unsyncedLocal.selectedAnswers);

    // Clicking "Load Latest Cloud Draft" adopts ALL fields of rev 3 and binds expectedRevision to 3
    fireEvent.click(screen.getByTestId('resolve-conflict-load-cloud'));
    await waitFor(() => {
      expect(screen.queryByTestId('draft-conflict-banner')).toBeNull();
    });
    expect(latestDraft!.selectedAnswers).toEqual(cloudRev3.selectedAnswers);
    expect(latestDraft!.notes).toBe(cloudRev3.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    // Next save sends expectedRevision: 3
    fireEvent.click(screen.getByRole('button', { name: /^(Saved|Save Progress)|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(3);
  });

  it('Scenario 5: Two devices resuming and saving the same challenge prevent silent overwrite until explicit conflict resolution', async () => {
    const challengeId = 'chal-s5-two-devices';
    const sessionId = '55555555-5555-4555-8555-555555555555';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);

    // Stateful shared cloud store simulating real backend + Firestore
    let cloudState: SavedInvestigationDraft = makeDraftA(1);
    const writeWithOcc = (incoming: SavedInvestigationDraft, expectedRevision?: number) => {
      const currentRev = cloudState.revision ?? 0;
      if (typeof expectedRevision === 'number' && expectedRevision < currentRev) {
        return { conflict: true as const, currentRev, existing: cloudState };
      }
      const nextRev = Math.max(currentRev, expectedRevision ?? 0) + 1;
      cloudState = { ...incoming, revision: nextRev };
      return { conflict: false as const, nextRev };
    };

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    resumeSavedChallengeMock.mockImplementation(async () => ({
      challenge,
      entry: summary,
      draftState: { ...cloudState },
      latestEvaluation: null,
      lastSubmittedAnswer: '',
      attemptHistory: [],
    }));
    getHydrationFirestoreMock.mockImplementation(async () =>
      makeHydration(challenge, summary, { ...cloudState })
    );
    updateDraftFirestoreMock.mockImplementation(
      async (_u: unknown, _id: string, draft: SavedInvestigationDraft, opts?: { expectedRevision?: number }) => {
        const res = writeWithOcc(draft, opts?.expectedRevision);
        if (res.conflict) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: res.currentRev,
            existingDraft: res.existing,
            message: 'Newer version saved by Device B.',
          };
        }
        return { ok: true, status: 'written', draftPersisted: true, draftRevision: res.nextRev };
      }
    );
    saveDraftServerMock.mockImplementation(
      async (
        _id: string,
        draft: SavedInvestigationDraft,
        _t: string,
        _s?: unknown,
        _h?: unknown,
        expectedRevision?: number
      ) => {
        const currentRev = cloudState.revision ?? 0;
        if (typeof expectedRevision === 'number' && expectedRevision < currentRev) {
          throw new DynamicChallengeApiError('Draft conflict', {
            status: 409,
            errorCode: 'draft_conflict',
            conflictRevision: currentRev,
            existingDraft: cloudState,
          });
        }
        return { ok: true, status: 'written', revision: currentRev };
      }
    );

    // Device A resumes rev 1
    render(<WorkspaceHarness />);
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });

    // Meanwhile Device B saves Answer B -> cloud advances to rev 2
    cloudState = makeDraftB(2);

    // Device A tries to save its stale rev-1 work -> rejected with conflict, Answer B untouched!
    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeTruthy();
    });
    expect(cloudState.revision).toBe(2);
    expect(cloudState.notes).toBe(makeDraftB(2).notes);

    // Device A explicitly clicks "Keep My Edits & Save" -> rebases onto rev 2 -> advances to rev 3
    fireEvent.click(screen.getByTestId('resolve-conflict-keep-local'));
    await waitFor(() => {
      expect(screen.queryByTestId('draft-conflict-banner')).toBeNull();
    });
    expect(cloudState.revision).toBe(3);
    expect(cloudState.notes).toBe(makeDraftA(1).notes);
  });

  it('Scenario 6: Completed challenge Review and Resume Replay reconcile Backend rev 1 vs Firestore rev 3 while preserving bestScore', async () => {
    const challengeId = 'chal-s6-review-replay';
    const sessionId = '66666666-6666-4666-8666-666666666666';
    const challenge = makeChallenge(challengeId, sessionId);
    const completedSummary = makeSummary(challengeId, {
      status: 'completed',
      solved: true,
      solutionUnlocked: true,
      bestScore: 950,
      bestScorePercent: 95,
      hasInProgressReplayDraft: true,
      completedAt: '2026-05-01T09:30:00.000Z',
    });
    const backendRev1 = { ...makeDraftA(1), completed: true };
    const firestoreRev3 = { ...makeDraftB(3), completed: false };

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [completedSummary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [completedSummary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {},
    });
    reviewSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: completedSummary,
      draftState: backendRev1,
      latestEvaluation: null,
      lastSubmittedAnswer: backendRev1.answer,
      solutionBreakdown: {
        correctSolution: 'Remove fallback none from TACACS+ AAA configuration.',
        rootCause: 'Fallback none',
        stepByStepExplanation: ['Inspect AAA config'],
        keyEvidence: ['ev-2'],
        cybersecurityConcepts: ['AAA fail-closed design'],
        defensiveRecommendations: ['Replace fallback none with local'],
      },
      attemptHistory: [],
      completionProof: 'proof-1',
    } satisfies ReviewChallengeResponse);
    replaySavedChallengeMock.mockResolvedValue({
      challenge: { ...challenge, isReplay: true },
      entry: completedSummary,
      draftState: backendRev1,
    } satisfies ReplayChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, completedSummary, firestoreRev3, {
        completionProof: 'proof-1',
      })
    );

    // Part A: Completed Review (no active replay draft flag) loads Firestore rev 3 (Draft B) over Backend rev 1 (Draft A)
    const completedForReview = { ...completedSummary, hasInProgressReplayDraft: false };
    fetchChallengeLibraryMock.mockResolvedValueOnce({
      items: [completedForReview],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValueOnce({
      summaries: [completedForReview],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: { [challengeId]: true },
      rawDocsById: {},
    });

    let latestDraft: DynamicSessionDraft | null = null;
    const { unmount } = render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });
    expect(latestDraft!.isReviewMode).toBe(true);
    expect(latestDraft!.selectedAnswers).toEqual(firestoreRev3.selectedAnswers);
    expect(latestDraft!.notes).toBe(firestoreRev3.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    unmount();

    // Part B: Resume Replay (completed challenge with in-progress replay draft) loads Firestore rev 3, preserves bestScore, and binds rev 3
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });
    expect(latestDraft!.isReviewMode).toBe(false);
    expect(latestDraft!.reviewEntry?.bestScore).toBe(950);
    expect(latestDraft!.selectedAnswers).toEqual(firestoreRev3.selectedAnswers);
    expect(latestDraft!.notes).toBe(firestoreRev3.notes);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(3);
  });

  it('Scenario 7: Browser refresh restores local revision faithfully and account switching isolates revisions and drafts', async () => {
    const challengeId = 'chal-s7-refresh-switch';
    const sessionId = '77777777-7777-4777-8777-777777777777';
    const challenge = makeChallenge(challengeId, sessionId);
    const savedRev4 = makeDraftB(4);

    // Persist Account A's synced rev-4 draft to localStorage before "browser refresh"
    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, savedRev4, {
      isReplay: false,
      unsynced: false,
      baseRevision: 4,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [],
      deletedIds: [],
      total: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });

    // Mount workspace with empty activeDraft fields (simulating refresh hydration from localStorage)
    const initialAfterRefresh: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      answer: '',
      selectedAnswers: {},
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
    };
    let latestDraft: DynamicSessionDraft | null = null;
    const { rerender } = render(
      <WorkspaceHarness
        initialDraft={initialAfterRefresh}
        initialView="workspace"
        onDraftInspect={(d) => { latestDraft = d; }}
      />
    );

    await waitFor(() => {
      expect(latestDraft?.notes).toBe(savedRev4.notes);
    });
    expect(latestDraft!.selectedAnswers).toEqual(savedRev4.selectedAnswers);
    expect(latestDraft!.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(latestDraft!.markedLines).toEqual({ 'ev-2': [2] });

    // Save Progress uses hydrated rev 4
    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBe(4);

    // Switch to Account B -> Account A's local draft & revision must NEVER leak into Account B
    activeMockUser = {
      uid: 'user-cross-device-b',
      email: 'device-b@breachroom.local',
      emailVerified: true,
      displayName: 'Device B Analyst',
      getIdToken: vi.fn(async () => 'valid-token-b'),
    };
    rerender(
      <WorkspaceHarness
        initialDraft={INITIAL_DYNAMIC_DRAFT}
        initialView="library"
        onDraftInspect={(d) => { latestDraft = d; }}
      />
    );
    expect(loadLocalDynamicDraft('user-cross-device-b', challengeId)).toBeNull();
    expect(loadLocalDynamicDraft('user-cross-device-a', challengeId)?.draft.revision).toBe(5);
  });

  it('Scenario 8: Legacy drafts without revisions reconcile via timestamps without fabricating a revision', async () => {
    const challengeId = 'chal-s8-legacy';
    const sessionId = '88888888-8888-4888-8888-888888888888';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const legacyBackendOlder = makeDraftA(undefined, '2026-04-01T10:00:00.000Z');
    const legacyFirestoreNewer = makeDraftB(undefined, '2026-04-02T10:00:00.000Z');

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    resumeSavedChallengeMock.mockResolvedValue({
      challenge,
      entry: summary,
      draftState: legacyBackendOlder,
      latestEvaluation: null,
      lastSubmittedAnswer: '',
      attemptHistory: [],
    } satisfies ResumeChallengeResponse);
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summary, legacyFirestoreNewer)
    );

    let latestDraft: DynamicSessionDraft | null = null;
    render(<WorkspaceHarness onDraftInspect={(d) => { latestDraft = d; }} />);

    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: challenge.title })).toBeTruthy();
    });

    expect(latestDraft!.selectedAnswers).toEqual(legacyFirestoreNewer.selectedAnswers);
    expect(latestDraft!.notes).toBe(legacyFirestoreNewer.notes);

    fireEvent.click(screen.getByRole('button', { name: /Save Progress|Save failed|Saved locally/i }));
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    // No revision fabricated when loading legacy drafts without revisions
    expect(updateDraftFirestoreMock.mock.calls[0][3]?.expectedRevision).toBeUndefined();
  });

  it('Scenario 9: Deleted challenge encountered during Resume reconciliation is purged immediately and never hydrated from Firestore fallback', async () => {
    const challengeId = 'chal-s9-deleted';
    const sessionId = '99999999-9999-4999-8999-999999999999';
    const challenge = makeChallenge(challengeId, sessionId);
    const summary = makeSummary(challengeId);
    const staleFirestoreDraft = makeDraftB(3);

    saveLocalDynamicDraftWithStatus(activeMockUser.uid, challengeId, makeDraftA(1), {
      isReplay: false,
      unsynced: true,
      baseRevision: 1,
      force: true,
    });

    fetchChallengeLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      total: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 100,
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [challengeId]: true },
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    // Backend authoritatively reports 410 challenge_deleted while stale Firestore cache still holds rev 3
    resumeSavedChallengeMock.mockRejectedValue(
      new DynamicChallengeApiError('Challenge has been permanently deleted.', {
        status: 410,
        errorCode: 'challenge_deleted',
      })
    );
    getHydrationFirestoreMock.mockResolvedValue(
      makeHydration(challenge, summary, staleFirestoreDraft)
    );

    render(<WorkspaceHarness />);
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: challenge.title })).toBeNull();
    });
    // Local draft was purged and challenge removed from library
    expect(loadLocalDynamicDraft(activeMockUser.uid, challengeId)).toBeNull();
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();
  });
});
