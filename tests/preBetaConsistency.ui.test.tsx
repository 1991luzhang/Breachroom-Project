// @vitest-environment jsdom
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
  SavedInvestigationDraft,
} from '../src/types/game';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const submitMock = vi.fn();
const giveUpMock = vi.fn();
const saveDraftServerMock = vi.fn();
const syncChallengeServerMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();

const mockUser = {
  uid: 'user-consistency-ui',
  email: 'analyst@breachroom.local',
  emailVerified: true,
  displayName: 'Analyst UI',
  getIdToken: vi.fn(async () => 'valid-token'),
};

const stableGetFreshToken = vi.fn(async () => 'valid-token');
vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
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
    loadAllSavedChallengesWithTombstonesFromFirestore: vi.fn(async () => ({
      summaries: [],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    })),
    getSavedChallengeHydrationFromFirestore: vi.fn(async () => null),
  };
});

vi.mock('../src/utils/dynamicChallenges', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/dynamicChallenges')>(
    '../src/utils/dynamicChallenges'
  );
  return {
    ...actual,
    fetchDynamicStats: vi.fn(async () => ({
      challengesAttempted: 0,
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
    fetchChallengeLibrary: vi.fn(async () => ({
      items: [],
      deletedIds: [],
      total: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 50,
    })),
    submitDynamicChallengeAnswer: (...args: unknown[]) => submitMock(...args),
    giveUpDynamicChallenge: (...args: unknown[]) => giveUpMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    syncSavedChallengeFromServer: (...args: unknown[]) => syncChallengeServerMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

function makeChallenge(challengeId: string, sessionId: string): DynamicChallengePublic {
  return {
    sessionId,
    challengeId,
    incidentId: 'INC-UI-01',
    environment: 'Enterprise Cloud',
    severity: 'High',
    title: 'OAuth Token Abuse Investigation',
    domain: 'Incident Response',
    difficulty: 'Medium',
    briefing: 'Investigate suspicious token usage.',
    objective: 'Identify root cause and remediation controls.',
    evidence: [
      {
        id: 'ev-1',
        label: 'auth.log',
        category: 'Log',
        content: '2026-01-01T00:00:00Z token_replay user=svc-deploy',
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
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function Harness({ initialDraft }: { initialDraft: DynamicSessionDraft }) {
  const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
  return (
    <DynamicChallengeWorkspace
      onBackHome={() => {}}
      onRequestSignIn={() => {}}
      draft={draft}
      onDraftChange={setDraft}
      initialView="workspace"
    />
  );
}

describe('Pre-Beta Consistency UI: Revision Handling, Conflict Resolution, and Metadata-Only Guard', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('View Solution consumes backend draftRevision without redundant saveChallengeDraftToServer 409 and passes pre-give-up expectedDraftRevision to Firestore', async () => {
    const challenge = makeChallenge('chl-ui-vs', 'dyn-ui-vs');
    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      notes: 'My investigation notes',
      selectedAnswers: {
        root_cause: 'opt_a',
      },
    };

    // Initial manual save bumps revision to 1
    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      draftPersisted: true,
      draftRevision: 1,
      updatedAt: '2026-01-01T00:01:00.000Z',
    });
    saveDraftServerMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      revision: 1,
    });

    // View Solution returns draftPersisted: true, draftRevision: 2
    const giveUpEval: DynamicChallengeEvaluation = {
      sessionId: challenge.sessionId,
      resultStatus: 'incorrect',
      correct: false,
      scorePercent: 0,
      score: 0,
      pointsAwarded: 0,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Official solution revealed.',
      keyPointsCovered: [],
      keyPointsMissed: [],
      attemptsUsed: 0,
      maxAttempts: 3,
      attemptsRemaining: 0,
      canRetry: false,
      completed: true,
      gaveUp: true,
      alreadySubmitted: false,
      draftPersisted: true,
      draftRevision: 2,
      solutionBreakdown: {
        correctSolution: 'Rotate the OAuth token.',
        stepByStepExplanation: ['Step 1'],
        keyEvidence: ['ev-1'],
        cybersecurityConcepts: ['Token Replay'],
        defensiveRecommendations: ['Short TTL'],
      },
    };
    giveUpMock.mockResolvedValueOnce(giveUpEval);
    saveChallengeFirestoreMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      draftPersisted: true,
      draftRevision: 2,
    });

    render(<Harness initialDraft={initialDraft} />);

    // Click Save Progress -> rev 1
    fireEvent.click(screen.getByRole('button', { name: /Save Progress/i }));
    await waitFor(() => {
      expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved');
    });
    expect(saveDraftServerMock).toHaveBeenCalledTimes(1);

    // Click View Solution -> Confirm
    fireEvent.click(screen.getByRole('button', { name: /^View Solution$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & View Solution/i }));

    await waitFor(() => {
      expect(saveChallengeFirestoreMock).toHaveBeenCalledTimes(1);
    });

    // Must NOT call saveChallengeDraftToServer a second time (since /give-up already persisted rev 2!)
    expect(saveDraftServerMock).toHaveBeenCalledTimes(1);

    // Must pass expectedDraftRevision: 1 (pre-give-up Firestore revision) to saveChallengeToFirestore
    const fsCallArg = saveChallengeFirestoreMock.mock.calls[0][1] as {
      expectedDraftRevision?: number;
      draftState?: SavedInvestigationDraft;
    };
    expect(fsCallArg.expectedDraftRevision).toBe(1);
    expect(fsCallArg.draftState?.revision).toBe(1);

    await waitFor(() => {
      expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved');
    });
  });

  it('concurrent device conflict shows recovery banner, preserves local edits, and Keep My Edits & Save rebases to latestRevision', async () => {
    const challenge = makeChallenge('chl-ui-conflict-keep', 'dyn-ui-conflict-keep');
    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      notes: 'My important local notes',
      selectedAnswers: {
        root_cause: 'opt_a',
      },
    };

    const cloudDraftFromOtherDevice: SavedInvestigationDraft = {
      answer: 'Other device answer',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_b',
      },
      notes: 'Notes from Device B',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      revision: 4,
      updatedAt: '2026-01-01T00:05:00.000Z',
    };

    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: false,
      status: 'stale_conflict',
      draftPersisted: false,
      draftRevision: 4,
      existingDraft: cloudDraftFromOtherDevice,
      message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
    });
    saveDraftServerMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      revision: 1,
    });

    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      draftPersisted: true,
      draftRevision: 5,
      updatedAt: '2026-01-01T00:06:00.000Z',
    });
    saveDraftServerMock.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      revision: 5,
    });

    render(<Harness initialDraft={initialDraft} />);

    fireEvent.click(screen.getByRole('button', { name: /Save Progress/i }));

    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'failed');
    expect(screen.getByLabelText(/Notes/i)).toHaveValue('My important local notes');

    fireEvent.click(screen.getByTestId('resolve-conflict-keep-local'));

    await waitFor(() => {
      expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved');
    });
    expect(screen.queryByTestId('draft-conflict-banner')).not.toBeInTheDocument();

    expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(2);
    expect(updateDraftFirestoreMock.mock.calls[1][3]).toEqual({ expectedRevision: 4 });
    expect(saveDraftServerMock.mock.calls[1][5]).toBe(4);
    expect(screen.getByLabelText(/Notes/i)).toHaveValue('My important local notes');
  });

  it('Load Latest Cloud Draft restores the newer cloud draft and clears the conflict banner', async () => {
    const challenge = makeChallenge('chl-ui-conflict-load', 'dyn-ui-conflict-load');
    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      notes: 'Stale local notes',
      selectedAnswers: {
        root_cause: 'opt_a',
      },
    };

    const cloudDraft: SavedInvestigationDraft = {
      answer: 'Cloud answer',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_b',
      },
      notes: 'Authoritative cloud notes from laptop',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: {},
      revision: 6,
      updatedAt: '2026-01-01T00:05:00.000Z',
    };

    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: false,
      status: 'stale_conflict',
      draftPersisted: false,
      draftRevision: 6,
      existingDraft: cloudDraft,
      message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
    });
    saveDraftServerMock.mockResolvedValueOnce({ ok: true, status: 'written', revision: 1 });

    render(<Harness initialDraft={initialDraft} />);

    fireEvent.click(screen.getByRole('button', { name: /Save Progress/i }));
    await waitFor(() => {
      expect(screen.getByTestId('draft-conflict-banner')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('resolve-conflict-load-cloud'));

    await waitFor(() => {
      expect(screen.queryByTestId('draft-conflict-banner')).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText(/Notes/i)).toHaveValue('Authoritative cloud notes from laptop');
    expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved');
  });

  it('metadata-only Firestore response during submission never falsely displays Saved', async () => {
    const challenge = makeChallenge('chl-ui-meta-only', '44444444-4444-4444-8444-444444444444');
    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      notes: 'Submission notes',
      selectedAnswers: {
        root_cause: 'opt_b',
        remediation: ['opt_c', 'opt_d'],
      },
    };

    submitMock.mockResolvedValueOnce({
      sessionId: challenge.sessionId,
      resultStatus: 'incorrect',
      correct: false,
      scorePercent: 30,
      score: 300,
      pointsAwarded: 0,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Incorrect',
      keyPointsCovered: [],
      keyPointsMissed: [],
      attemptsUsed: 1,
      maxAttempts: 3,
      attemptsRemaining: 2,
      canRetry: true,
      completed: false,
      gaveUp: false,
      alreadySubmitted: false,
      solutionBreakdown: null,
    });
    saveDraftServerMock.mockResolvedValueOnce({ ok: true, status: 'written', revision: 1 });
    saveChallengeFirestoreMock.mockResolvedValueOnce({
      ok: false,
      status: 'metadata_only',
      draftPersisted: false,
      metadataPersisted: true,
      message: 'Challenge metadata was updated, but your draft changes were not persisted.',
    });

    render(<Harness initialDraft={initialDraft} />);

    fireEvent.click(screen.getByRole('button', { name: /Submit Answer/i }));

    await waitFor(() => {
      expect(saveChallengeFirestoreMock).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(screen.getByTestId('notebook-sync-status')).toHaveAttribute(
        'data-sync-state',
        'saved_local_pending_cloud'
      );
    });
    expect(screen.getByTestId('notebook-sync-status')).not.toHaveAttribute('data-sync-state', 'saved');
  });
});
