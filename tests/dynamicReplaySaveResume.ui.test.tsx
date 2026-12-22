// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
  ReplayChallengeResponse,
  ReviewChallengeResponse,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
} from '../src/types/game';
import { DynamicChallengeApiError } from '../src/utils/dynamicChallenges';
import {
  getGuestChallengeRecord,
  loadLocalDynamicDraft,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
  updateGuestChallengeDraft,
} from '../src/utils/guestChallengeLibrary';
import { SAVE_STATUS_LABELS } from '../src/utils/saveStatus';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const fetchLibraryMock = vi.fn();
const replaySavedChallengeMock = vi.fn();
const reviewSavedChallengeMock = vi.fn();
const saveDraftServerMock = vi.fn();
const provisionGuestSampleMock = vi.fn();

const loadAllFirestoreMock = vi.fn();
const getHydrationFirestoreMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();
const recordReplayFirestoreMock = vi.fn();

const mockUser = {
  uid: 'uid-replay-ui-001',
  email: 'replay-ui@breachroom.test',
  emailVerified: true,
  displayName: 'ReplayTester',
  getIdToken: vi.fn(async () => 'token-replay-ui'),
};

let activeMockUser: typeof mockUser | null = mockUser;
const stableGetFreshToken = vi.fn(async () => (activeMockUser ? 'token-replay-ui' : null));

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
      totalPoints: 950,
      byDifficulty: {},
      byDomain: {},
    })),
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: Boolean(activeMockUser),
      tier: activeMockUser ? 'free' : 'guest',
      status: 'active',
      dailyUsed: 1,
      dailyLimit: 5,
      monthlyUsed: 1,
      monthlyLimit: 30,
      unlimitedQuota: false,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
      canGenerateDynamic: Boolean(activeMockUser),
    })),
    fetchSavedChallengeLibrary: (...args: unknown[]) => fetchLibraryMock(...args),
    fetchMissingScenarioSeals: vi.fn(async () => ({ seals: {} })),
    replaySavedChallenge: (...args: unknown[]) => replaySavedChallengeMock(...args),
    reviewSavedChallenge: (...args: unknown[]) => reviewSavedChallengeMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    provisionGuestSampleSession: (...args: unknown[]) => provisionGuestSampleMock(...args),
  };
});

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
    loadEncounterHistoryFromFirestore: vi.fn(async () => []),
    backfillSavedChallengeSealsInFirestore: vi.fn(async () => {}),
    loadTutorThreadFromFirestore: vi.fn(async () => null),
    saveTutorThreadToFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

const CHALLENGE_ID = '99999999-8888-4777-8666-555555555555';
const PRIMARY_SESSION_ID = '11111111-1111-4111-8111-111111111111';

function makeChallenge(
  challengeId = CHALLENGE_ID,
  sessionId = PRIMARY_SESSION_ID,
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId,
    challengeId,
    incidentId: 'INC-REPLAY-UI-900',
    title: 'Replay Save & Resume Verification Incident',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    briefing: 'Investigate the TACACS+ outage and permissive ACL exposure.',
    objective: 'Identify root cause and remediation.',
    evidence: [
      { id: 'ev-1', label: 'Router Config', category: 'config', content: 'aaa fallback none' },
      { id: 'ev-2', label: 'Edge ACL', category: 'firewall', content: 'permit tcp any any eq 22' },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 0,
    generatedAt: '2026-12-21T18:00:00.000Z',
    savedToLibrary: true,
    ...overrides,
  };
}

function makeEvaluation(sessionId = PRIMARY_SESSION_ID): DynamicChallengeEvaluation {
  return {
    sessionId,
    resultStatus: 'correct',
    correct: true,
    scorePercent: 95,
    score: 950,
    pointsAwarded: 950,
    maxScore: 1000,
    hintsUsed: 0,
    hintPenalty: 0,
    feedback: 'Verified official completion.',
    keyPointsCovered: ['Root cause', 'Remediation'],
    keyPointsMissed: [],
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 0,
    canRetry: false,
    completed: true,
    gaveUp: false,
    alreadySubmitted: false,
    solutionBreakdown: {
      correctSolution: 'Use local fallback and restrict SSH.',
      stepByStepExplanation: ['Step 1'],
      keyEvidence: ['ev-1'],
      cybersecurityConcepts: ['Fail-closed AAA'],
      defensiveRecommendations: ['Restrict VTY'],
    },
  };
}

function makeSummary(overrides: Partial<SavedChallengeSummary> = {}): SavedChallengeSummary {
  return {
    challengeId: CHALLENGE_ID,
    incidentId: 'INC-REPLAY-UI-900',
    title: 'Replay Save & Resume Verification Incident',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    maxScore: 1000,
    source: 'live_generated',
    version: 1,
    generatedAt: '2026-12-21T18:00:00.000Z',
    status: 'completed',
    solved: true,
    gaveUp: false,
    solutionUnlocked: true,
    bestScore: 950,
    bestScorePercent: 95,
    attemptsCount: 1,
    maxAttempts: 3,
    replayCount: 0,
    hintsRevealed: 0,
    favorite: false,
    lastPlayedAt: '2026-12-21T18:05:00.000Z',
    completedAt: '2026-12-21T18:05:00.000Z',
    hasDraft: true,
    hasInProgressReplayDraft: false,
    draftRevision: 2,
    draftCompleted: true,
    ...overrides,
  };
}

function Harness({
  onDraftChange,
}: {
  onDraftChange?: (d: DynamicSessionDraft) => void;
}) {
  const [draft, setDraft] = useState<DynamicSessionDraft>({
    ...INITIAL_DYNAMIC_DRAFT,
    challenge: null,
  });
  const handleSetDraft: React.Dispatch<React.SetStateAction<DynamicSessionDraft>> = (updater) => {
    setDraft((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      onDraftChange?.(next);
      return next;
    });
  };
  return (
    <DynamicChallengeWorkspace
      onBackHome={vi.fn()}
      onRequestSignIn={vi.fn()}
      draft={draft}
      onDraftChange={handleSetDraft}
    />
  );
}

describe('Dynamic Challenge Workspace Replay Save & Resume UI Regression', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    activeMockUser = mockUser;
    fetchLibraryMock.mockReset();
    replaySavedChallengeMock.mockReset();
    reviewSavedChallengeMock.mockReset();
    saveDraftServerMock.mockReset();
    provisionGuestSampleMock.mockReset();
    loadAllFirestoreMock.mockReset();
    getHydrationFirestoreMock.mockReset();
    updateDraftFirestoreMock.mockReset();
    saveChallengeFirestoreMock.mockReset();
    recordReplayFirestoreMock.mockReset();
    recordReplayFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('restores latest saved replay answers & notes across Complete -> Review -> Replay -> Save Changes -> Back -> Resume -> Modify -> Save Changes -> Back -> Resume, and guards Replay without saving', async () => {
    // Stateful simulated backend + Firestore storage mirroring real persistence
    let currentDraft: SavedInvestigationDraft = {
      answer: 'Original Completed Answer',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_b', remediation: ['opt_a', 'opt_c'] },
      optionOrderByField: {
        root_cause: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
        remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
      },
      notes: 'ORIGINAL COMPLETED NOTES',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
      completed: true,
      revision: 2,
      updatedAt: '2026-12-21T18:05:00.000Z',
    };
    let replayCount = 0;
    let sessionSeq = 1;

    const currentSummary = (): SavedChallengeSummary => {
      const hasInProgressReplayDraft = Boolean(
        currentDraft &&
          currentDraft.completed !== true &&
          (Object.keys(currentDraft.selectedAnswers ?? {}).length > 0 ||
            currentDraft.notes.trim().length > 0 ||
            currentDraft.bookmarkedEvidenceIds.length > 0)
      );
      return makeSummary({
        replayCount,
        hasDraft: true,
        hasInProgressReplayDraft,
        draftRevision: currentDraft.revision ?? 2,
        draftCompleted: currentDraft.completed === true,
      });
    };

    fetchLibraryMock.mockImplementation(
      async (): Promise<SavedChallengeLibraryResponse> => ({
        items: [currentSummary()],
        deletedIds: [],
        totalFiltered: 1,
        page: 1,
        pageSize: 12,
        totalPages: 1,
        summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 50 },
      })
    );

    loadAllFirestoreMock.mockImplementation(async () => ({
      summaries: [currentSummary()],
      deletedIds: [],
      hasSealedById: { [CHALLENGE_ID]: true },
      hasCompletionProofById: { [CHALLENGE_ID]: true },
      rawDocsById: {},
    }));

    getHydrationFirestoreMock.mockImplementation(async () => ({
      reviewResponse: {
        challenge: makeChallenge(),
        entry: currentSummary(),
        draftState: structuredClone(currentDraft),
        latestEvaluation: makeEvaluation(),
        lastSubmittedAnswer: 'Original Completed Answer',
        attemptHistory: [],
        solutionBreakdown: makeEvaluation().solutionBreakdown ?? null,
      } satisfies ReviewChallengeResponse,
      sealedScenario: null,
      completionProof: null,
      clientSnapshot: {
        status: 'completed' as const,
        solved: true,
        gaveUp: false,
        bestScore: 950,
        bestScorePercent: 95,
        attemptsCount: 1,
        replayCount,
        hintsRevealed: 0,
        favorite: false,
        draftState: structuredClone(currentDraft),
        latestEvaluation: makeEvaluation(),
      },
    }));

    reviewSavedChallengeMock.mockImplementation(
      async (): Promise<ReviewChallengeResponse> => ({
        challenge: makeChallenge(),
        entry: currentSummary(),
        draftState: structuredClone(currentDraft),
        latestEvaluation: makeEvaluation(),
        lastSubmittedAnswer: 'Original Completed Answer',
        attemptHistory: [],
        solutionBreakdown: makeEvaluation().solutionBreakdown ?? null,
      })
    );

    replaySavedChallengeMock.mockImplementation(
      async (
        _id: string,
        _token: string,
        opts?: { preserveDraft?: boolean }
      ): Promise<ReplayChallengeResponse> => {
        if (!opts?.preserveDraft) {
          replayCount += 1;
        }
        const nextSessionId = `22222222-2222-4222-8222-${String(++sessionSeq).padStart(12, '0')}`;
        return {
          challenge: makeChallenge(CHALLENGE_ID, nextSessionId, {
            isReplay: true,
            unrankedPractice: true,
            attemptsUsed: 0,
            attemptsRemaining: 3,
          }),
          entry: currentSummary(),
          draftState: structuredClone(currentDraft),
        };
      }
    );

    updateDraftFirestoreMock.mockImplementation(
      async (_user: unknown, _id: string, draft: SavedInvestigationDraft, opts?: { expectedRevision?: number }) => {
        const curRev = currentDraft.revision ?? 0;
        if (typeof opts?.expectedRevision === 'number' && opts.expectedRevision < curRev) {
          return {
            ok: false,
            status: 'stale_conflict',
            draftPersisted: false,
            draftRevision: curRev,
            existingDraft: structuredClone(currentDraft),
            message: 'Stale revision',
          };
        }
        const nextRev = curRev + 1;
        currentDraft = {
          ...structuredClone(draft),
          completed: false,
          revision: nextRev,
        };
        return {
          ok: true,
          status: 'written',
          draftPersisted: true,
          draftRevision: nextRev,
        };
      }
    );

    saveDraftServerMock.mockImplementation(
      async (_id: string, draft: SavedInvestigationDraft) => {
        // Firestore ran first in handleSaveProgress and advanced currentDraft.revision
        currentDraft = {
          ...structuredClone(draft),
          completed: false,
          revision: currentDraft.revision,
        };
        return {
          ok: true,
          status: 'written',
          revision: currentDraft.revision,
          updatedAt: draft.updatedAt,
        };
      }
    );

    const draftHolder: { current: DynamicSessionDraft | null } = { current: null };
    const { container } = render(
      <Harness onDraftChange={(d) => { draftHolder.current = d; }} />
    );

    // Open Challenge Library, then Step 2: Open completed challenge via Review
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
    await waitFor(() => {
      expect(
        (container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_b"]') as HTMLInputElement)
          ?.checked
      ).toBe(true);
    });

    // Step 3: Click Replay -> starts empty without firing any premature draft writes
    fireEvent.click(screen.getByTestId('dynamic-top-replay-challenge-btn'));
    await waitFor(() => {
      expect(draftHolder.current?.challenge?.isReplay).toBe(true);
    });
    expect(draftHolder.current?.selectedAnswers).toEqual({});
    expect(draftHolder.current?.notes).toBe('');
    expect(updateDraftFirestoreMock).not.toHaveBeenCalled();
    expect(saveDraftServerMock).not.toHaveBeenCalled();

    // Step 4: Enter distinct replay answers & notes
    fireEvent.click(
      container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_c"]') as HTMLInputElement
    );
    fireEvent.click(
      container.querySelector('[data-investigation-task-field="remediation"] input[value="opt_b"]') as HTMLInputElement
    );
    fireEvent.click(
      container.querySelector('[data-investigation-task-field="remediation"] input[value="opt_d"]') as HTMLInputElement
    );
    const notesArea = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notesArea, { target: { value: 'REPLAY ATTEMPT 1 DISTINCT NOTES' } });

    // Step 5: Click Save Changes and wait for Saved confirmation
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved
      );
    });
    expect(currentDraft.selectedAnswers).toEqual({
      root_cause: 'opt_c',
      remediation: ['opt_b', 'opt_d'],
    });
    expect(currentDraft.notes).toBe('REPLAY ATTEMPT 1 DISTINCT NOTES');
    expect(currentDraft.revision).toBe(3);

    // Step 6: Click Back to Challenge Library
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    const resumeBtn1 = await screen.findByRole('button', { name: /^Resume$/i });
    expect(screen.queryByRole('button', { name: /^Review$/i })).toBeNull();

    // Step 7: Click Resume -> MUST pass preserveDraft: true and restore Replay Attempt 1 answers & notes
    const replayCallsBeforeResume = replaySavedChallengeMock.mock.calls.length;
    const recordReplayCallsBeforeResume = recordReplayFirestoreMock.mock.calls.length;
    fireEvent.click(resumeBtn1);

    await waitFor(() => {
      expect(
        (container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_c"]') as HTMLInputElement)
          ?.checked
      ).toBe(true);
    });
    expect(replaySavedChallengeMock.mock.calls[replayCallsBeforeResume]?.[2]).toEqual({
      preserveDraft: true,
    });
    expect(recordReplayFirestoreMock.mock.calls.length).toBe(recordReplayCallsBeforeResume);
    expect(
      (container.querySelector('[data-investigation-task-field="remediation"] input[value="opt_b"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    expect(
      (container.querySelector('[data-investigation-task-field="remediation"] input[value="opt_d"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe(
      'REPLAY ATTEMPT 1 DISTINCT NOTES'
    );

    // Scenario 2: Modify answers & notes -> Save Changes -> Back -> Resume restores updated Draft 2
    fireEvent.click(
      container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_d"]') as HTMLInputElement
    );
    fireEvent.change(screen.getByLabelText(/^Notes\b/i), {
      target: { value: 'REPLAY ATTEMPT 2 UPDATED NOTES' },
    });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved
      );
    });
    expect(currentDraft.revision).toBe(4);

    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect(
        (container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_d"]') as HTMLInputElement)
          ?.checked
      ).toBe(true);
    });
    expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe(
      'REPLAY ATTEMPT 2 UPDATED NOTES'
    );

    // Scenario 6: Start fresh Replay WITHOUT saving -> Back -> Resume MUST still restore Replay Attempt 2!
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: /More actions for Replay Save & Resume Verification Incident/i,
      })
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /Replay Challenge/i }));
    await waitFor(() => {
      expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe('');
    });

    // Leave without saving
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe(
        'REPLAY ATTEMPT 2 UPDATED NOTES'
      );
    });
    expect(
      (container.querySelector('[data-investigation-task-field="root_cause"] input[value="opt_d"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();
  });

  it('reports pending cloud sync (never false Saved) when backend PUT /draft returns HTTP 500 even if Firestore succeeded', async () => {
    const summary = makeSummary({
      hasInProgressReplayDraft: true,
      draftRevision: 3,
      draftCompleted: false,
    });
    const savedReplayDraft: SavedInvestigationDraft = {
      answer: 'Saved replay',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_b'] },
      notes: 'Saved replay notes',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      completed: false,
      revision: 3,
      updatedAt: '2026-12-21T18:10:00.000Z',
    };

    fetchLibraryMock.mockResolvedValue({
      items: [summary],
      deletedIds: [],
      totalFiltered: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 50 },
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: { [CHALLENGE_ID]: true },
      hasCompletionProofById: { [CHALLENGE_ID]: true },
      rawDocsById: {},
    });
    getHydrationFirestoreMock.mockResolvedValue(null);
    replaySavedChallengeMock.mockResolvedValue({
      challenge: makeChallenge(CHALLENGE_ID, '33333333-3333-4333-8333-333333333333', {
        isReplay: true,
        unrankedPractice: true,
      }),
      entry: summary,
      draftState: savedReplayDraft,
    } satisfies ReplayChallengeResponse);

    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      draftPersisted: true,
      draftRevision: 4,
    });
    saveDraftServerMock.mockRejectedValueOnce(
      new DynamicChallengeApiError('Backend database write failed (500).', { status: 500 })
    );

    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe(
        'Saved replay notes'
      );
    });

    fireEvent.change(screen.getByLabelText(/^Notes\b/i), {
      target: { value: 'Edited replay note during backend 500' },
    });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved_local_pending_cloud
      );
    });
    expect(screen.getByTestId('workspace-save-progress-btn')).not.toHaveTextContent(/^Saved$/);
  });

  it('preserves previously saved guest replay draft when guest opens a fresh Replay and leaves without saving', async () => {
    activeMockUser = null;
    const guestChallenge = makeChallenge(
      GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
      '44444444-4444-4444-8444-444444444444'
    );
    saveGuestChallengeToLocalLibrary(guestChallenge);
    recordGuestChallengeEvaluation(
      GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
      'Guest Official Answer',
      makeEvaluation(guestChallenge.sessionId)
    );

    const savedGuestReplay: SavedInvestigationDraft = {
      answer: 'Guest Replay Draft',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_b'] },
      notes: 'GUEST SAVED REPLAY NOTES',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      completed: false,
      updatedAt: '2026-12-21T18:20:00.000Z',
    };
    updateGuestChallengeDraft(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID, savedGuestReplay);

    provisionGuestSampleMock.mockResolvedValue({
      ...guestChallenge,
      sessionId: '55555555-5555-4555-8555-555555555555',
      isReplay: true,
      unrankedPractice: true,
    });

    const view = render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(
      await screen.findByRole('button', {
        name: /More actions for Replay Save & Resume Verification Incident/i,
      })
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /Replay Challenge/i }));
    await waitFor(() => {
      expect((screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement).value).toBe('');
    });

    // Unmount without editing or saving -> flushLocalDraftNow MUST NOT overwrite savedGuestReplay!
    view.unmount();
    expect(getGuestChallengeRecord(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID)?.draftState?.notes).toBe(
      'GUEST SAVED REPLAY NOTES'
    );
    expect(
      getGuestChallengeRecord(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID)?.draftState?.selectedAnswers
    ).toEqual({
      root_cause: 'opt_c',
      remediation: ['opt_b'],
    });
    expect(loadLocalDynamicDraft(null, GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID)).toBeNull();
  });
});
