/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DynamicChallengePublic, SavedChallengeSummary } from '../src/types/game';
import { SAVE_STATUS_LABELS } from '../src/utils/saveStatus';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

let mockUser: {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
} | null = {
  uid: 'uid-ui-alice',
  email: 'alice@breachroom.test',
  displayName: 'Alice',
  emailVerified: true,
};

const getFreshTokenMock = vi.fn(async () => 'token-alice');

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    loading: false,
    authReady: true,
    getFreshToken: getFreshTokenMock,
  }),
}));

vi.mock('../src/contexts/AiAssistantContext', () => ({
  useAiAssistantActionsOptional: () => ({
    isGlobalHostActive: false,
    openWithEvidence: vi.fn(),
    openDrawer: vi.fn(),
    closeDrawer: vi.fn(),
    setContext: vi.fn(),
    clearContext: vi.fn(),
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();
const loadAllFirestoreMock = vi.fn();
const saveDraftServerMock = vi.fn();
const fetchLibraryMock = vi.fn();
const resumeChallengeMock = vi.fn();

vi.mock('../src/utils/firestoreSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/firestoreSync')>(
    '../src/utils/firestoreSync'
  );
  return {
    ...actual,
    updateSavedChallengeDraftInFirestore: (...args: unknown[]) => updateDraftFirestoreMock(...args),
    saveChallengeToFirestore: (...args: unknown[]) => saveChallengeFirestoreMock(...args),
    loadAllSavedChallengesWithTombstonesFromFirestore: (...args: unknown[]) =>
      loadAllFirestoreMock(...args),
    getSavedChallengeHydrationFromFirestore: vi.fn(async () => null),
    loadEncounterHistoryFromFirestore: vi.fn(async () => []),
    deleteSavedChallengeFromFirestore: vi.fn(async () => []),
    deleteTutorThreadFromFirestore: vi.fn(async () => undefined),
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
      solutionsViewed: 0,
      accuracyPercent: 0,
      totalPoints: 0,
      byDifficulty: {},
      byDomain: {},
    })),
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: true,
      tier: 'free',
      status: 'active',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyUsed: 1,
      dailyLimit: 5,
      monthlyUsed: 1,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
      canGenerateDynamic: true,
    })),
    fetchChallengeLibrary: (...args: unknown[]) => fetchLibraryMock(...args),
    resumeSavedChallenge: (...args: unknown[]) => resumeChallengeMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { DynamicChallengeApiError, loadLocalDeletedChallengeIds } from '../src/utils/dynamicChallenges';

const CID_1 = '11111111-1111-4111-8111-111111111111';
const SID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeChallenge(challengeId = CID_1): DynamicChallengePublic {
  return {
    sessionId: SID_1,
    challengeId,
    incidentId: 'INC-PB-1',
    environment: 'Enterprise Core',
    severity: 'High',
    title: 'Pre-Beta Save Guard Challenge',
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    briefing: 'Investigate edge firewall.',
    objective: 'Select root cause.',
    evidence: [{ id: 'ev-1', label: 'FW Log', category: 'Log', content: 'ALLOW tcp/22' }],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 3,
    hintsRevealed: 0,
    hintsTotal: 3,
    hintPenaltyPerHint: 75,
    revealedHints: [],
    savedToLibrary: true,
    expiresAt: '2026-12-20T10:00:00.000Z',
    generatedAt: '2026-12-19T10:00:00.000Z',
  };
}

function makeSummary(challengeId = CID_1): SavedChallengeSummary {
  return {
    challengeId,
    incidentId: 'INC-PB-1',
    title: 'Pre-Beta Save Guard Challenge',
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    maxScore: 1000,
    source: 'live_generated',
    version: 2,
    generatedAt: '2026-12-19T10:00:00.000Z',
    status: 'unfinished',
    solved: false,
    gaveUp: false,
    solutionUnlocked: false,
    bestScore: 0,
    bestScorePercent: 0,
    attemptsCount: 0,
    maxAttempts: 3,
    replayCount: 0,
    hintsRevealed: 0,
    favorite: false,
    lastPlayedAt: '2026-12-19T10:00:00.000Z',
    completedAt: null,
    hasDraft: false,
  };
}

async function openChallengeWorkspace() {
  render(
    <DynamicChallengeWorkspace
      onBackHome={vi.fn()}
      onRequestSignIn={vi.fn()}
      initialView="library"
    />
  );
  const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
  fireEvent.click(resumeBtn);
  await screen.findByText('Pre-Beta Save Guard Challenge');
}

describe('Pre-Beta Reliability — UI False-Save Elimination, Conflict & Account Isolation', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    mockUser = {
      uid: 'uid-ui-alice',
      email: 'alice@breachroom.test',
      displayName: 'Alice',
      emailVerified: true,
    };
    vi.clearAllMocks();
    const summary = makeSummary();
    const challenge = makeChallenge();
    fetchLibraryMock.mockResolvedValue({
      items: [summary],
      totalFiltered: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 1, unfinished: 1, completed: 0, favorites: 0, limit: 50 },
      deletedIds: [],
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [summary],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    resumeChallengeMock.mockResolvedValue({
      challenge,
      entry: summary,
      draftState: {
        answer: '',
        answerFormat: 'selection',
        selectedAnswers: {},
        notes: 'Initial note',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        revision: 1,
        updatedAt: '2026-12-19T10:00:00.000Z',
      },
      latestEvaluation: null,
      lastSubmittedAnswer: null,
      attemptHistory: [],
    });
    saveChallengeFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
    updateDraftFirestoreMock.mockResolvedValue({ ok: true, status: 'written', draftRevision: 2 });
    saveDraftServerMock.mockResolvedValue({
      ok: true,
      status: 'written',
      revision: 2,
      updatedAt: '2026-12-19T12:00:00.000Z',
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('never displays Saved when Firestore resolves with undefined (silent no-op write)', async () => {
    updateDraftFirestoreMock.mockResolvedValueOnce(undefined);
    await openChallengeWorkspace();

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Unsaved silent-noop note' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved_local_pending_cloud
      );
    });
    expect(screen.getByTestId('workspace-save-progress-btn')).not.toHaveTextContent(/^Saved$/);
    expect(notes.value).toBe('Unsaved silent-noop note');
  });

  it('displays Save failed — retry and preserves local edits on stale_conflict / 409 draft_conflict', async () => {
    saveDraftServerMock.mockRejectedValueOnce(
      new DynamicChallengeApiError('A newer draft version exists.', {
        status: 409,
        errorCode: 'draft_conflict',
      })
    );
    await openChallengeWorkspace();

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Conflicting local edit' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Conflicting local edit');
  });

  it('never displays Saved when Firestore reports not_found for a missing challenge record', async () => {
    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: false,
      status: 'not_found',
      message: 'Saved challenge record was not found in cloud storage.',
    });
    await openChallengeWorkspace();

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Missing doc edit' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Missing doc edit');
  });

  it('enforces authoritative deletion and records tombstone when save encounters a deleted challenge', async () => {
    updateDraftFirestoreMock.mockResolvedValueOnce({
      ok: false,
      status: 'deleted',
      message: 'This challenge has been permanently deleted.',
    });
    await openChallengeWorkspace();

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Write to deleted challenge' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(loadLocalDeletedChallengeIds('uid-ui-alice')).toContain(CID_1);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('workspace-save-progress-btn')).not.toBeInTheDocument();
    });
  });

  it('ignores delayed save response arriving after switching accounts', async () => {
    let resolveDelayed!: (val: unknown) => void;
    updateDraftFirestoreMock.mockImplementationOnce(
      () => new Promise((resolve) => { resolveDelayed = resolve; })
    );

    const { rerender } = render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        initialView="library"
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await screen.findByText('Pre-Beta Save Guard Challenge');

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Alice pending note' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    // Switch account to Bob BEFORE Alice's Firestore write resolves
    mockUser = {
      uid: 'uid-ui-bob',
      email: 'bob@breachroom.test',
      displayName: 'Bob',
      emailVerified: true,
    };
    fetchLibraryMock.mockResolvedValue({
      items: [],
      totalFiltered: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 50 },
      deletedIds: [],
    });
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });

    rerender(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        initialView="library"
      />
    );

    // Late resolution for Alice must NOT leak Alice's challenge or Saved state into Bob's UI
    resolveDelayed({ ok: true, status: 'written', draftRevision: 2 });
    await waitFor(() => {
      expect(screen.queryByText('Pre-Beta Save Guard Challenge')).not.toBeInTheDocument();
    });
  });

  it('closes open challenge immediately when another device sync reports it in deletedIds', async () => {
    const summary = makeSummary();
    loadAllFirestoreMock
      .mockResolvedValueOnce({
        summaries: [summary],
        deletedIds: [],
        hasSealedById: {},
        hasCompletionProofById: {},
        rawDocsById: {},
      })
      .mockResolvedValueOnce({
        summaries: [],
        deletedIds: [CID_1],
        hasSealedById: {},
        hasCompletionProofById: {},
        rawDocsById: {},
      });
    fetchLibraryMock
      .mockResolvedValueOnce({
        items: [summary],
        totalFiltered: 1,
        page: 1,
        pageSize: 12,
        totalPages: 1,
        summary: { total: 1, unfinished: 1, completed: 0, favorites: 0, limit: 50 },
        deletedIds: [],
      })
      .mockResolvedValueOnce({
        items: [],
        totalFiltered: 0,
        page: 1,
        pageSize: 12,
        totalPages: 1,
        summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 50 },
        deletedIds: [CID_1],
      });

    await openChallengeWorkspace();

    // Navigate back to Challenge Library to trigger cross-device reconciliation
    fireEvent.click(screen.getByRole('button', { name: /Challenge Library/i }));
    await waitFor(() => {
      expect(loadLocalDeletedChallengeIds('uid-ui-alice')).toContain(CID_1);
    });
    expect(screen.queryByText('Pre-Beta Save Guard Challenge')).not.toBeInTheDocument();
  });

  it('shows Save failed — retry and preserves unsaved edits when both localStorage and cloud persistence fail', async () => {
    updateDraftFirestoreMock.mockRejectedValueOnce(new Error('Firestore down'));
    saveDraftServerMock.mockRejectedValueOnce(new Error('Server down'));
    await openChallengeWorkspace();

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    const notes = screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
    fireEvent.change(notes, { target: { value: 'Must survive total outage' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Must survive total outage');
  });
});
