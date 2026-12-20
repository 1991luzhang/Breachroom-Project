// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedChallengeSummary } from '../src/types/game';
import {
  getDynamicDeletedIdsStorageKey,
  loadLocalDeletedChallengeIds,
} from '../src/utils/dynamicChallenges';

const deleteServerMock = vi.fn();
const deleteFirestoreMock = vi.fn();
const deleteTutorThreadFirestoreMock = vi.fn();
const fetchLibraryMock = vi.fn();
const loadAllFirestoreMock = vi.fn();
const saveDraftServerMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const resumeChallengeMock = vi.fn();

const userA = {
  uid: 'uid-ui-alice',
  email: 'alice@example.com',
  emailVerified: true,
  displayName: 'Alice',
  getIdToken: vi.fn(async () => 'token-alice'),
};

const userB = {
  uid: 'uid-ui-bob',
  email: 'bob@example.com',
  emailVerified: true,
  displayName: 'Bob',
  getIdToken: vi.fn(async () => 'token-bob'),
};

let activeAuthUser = userA;
const stableGetFreshToken = vi.fn(async () => activeAuthUser.getIdToken());

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: activeAuthUser,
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
    deleteSavedChallengeFromFirestore: (...args: unknown[]) => deleteFirestoreMock(...args),
    deleteTutorThreadFromFirestore: (...args: unknown[]) => deleteTutorThreadFirestoreMock(...args),
    loadAllSavedChallengesWithTombstonesFromFirestore: (...args: unknown[]) =>
      loadAllFirestoreMock(...args),
    updateSavedChallengeDraftInFirestore: (...args: unknown[]) => updateDraftFirestoreMock(...args),
    saveChallengeToFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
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
    deleteSavedChallengeFromServer: (...args: unknown[]) => deleteServerMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    resumeSavedChallenge: (...args: unknown[]) => resumeChallengeMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

const CID_1 = '11111111-1111-4111-8111-111111111111';

function makeSummary(challengeId: string, title: string): SavedChallengeSummary {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    title,
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    maxScore: 1000,
    source: 'live_generated',
    version: 2,
    generatedAt: '2026-12-01T12:00:00.000Z',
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
    lastPlayedAt: '2026-12-01T12:05:00.000Z',
    completedAt: null,
    hasDraft: false,
  };
}

function mockLibraryWith(items: SavedChallengeSummary[], deletedIds: string[] = []) {
  return {
    items,
    totalFiltered: items.length,
    page: 1,
    pageSize: 12,
    totalPages: 1,
    summary: {
      total: items.length,
      unfinished: items.filter((i) => i.status === 'unfinished').length,
      completed: items.filter((i) => i.status === 'completed').length,
      favorites: items.filter((i) => i.favorite).length,
      limit: 50,
    },
    deletedIds,
  };
}

describe('Dynamic Challenge Deletion Consistency — Client Authority, Sync & Recovery', () => {
  beforeEach(() => {
    window.localStorage.clear();
    activeAuthUser = userA;
    vi.clearAllMocks();
    const item = makeSummary(CID_1, 'Edge Firewall SSH Incident');
    fetchLibraryMock.mockResolvedValue(mockLibraryWith([item]));
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [item],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });
    deleteServerMock.mockResolvedValue(undefined);
    deleteFirestoreMock.mockResolvedValue([CID_1]);
    deleteTutorThreadFirestoreMock.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
  });

  function renderWorkspace() {
    return render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        initialView="library"
      />
    );
  }

  async function waitForLibraryCard() {
    return screen.findByText('Edge Firewall SSH Incident');
  }

  async function clickDeleteAndConfirm(title = 'Edge Firewall SSH Incident') {
    const moreBtn = await screen.findByRole('button', { name: `More actions for ${title}` });
    fireEvent.click(moreBtn);
    const delBtn = await screen.findByRole('menuitem', { name: `Delete ${title}` });
    fireEvent.click(delBtn);
    const confirmBtn = await screen.findByRole('button', { name: /Confirm Delete/i });
    fireEvent.click(confirmBtn);
  }

  it('keeps challenge visible with Retry Delete on backend failure, then succeeds and persists local tombstone on retry', async () => {
    deleteServerMock.mockRejectedValueOnce(new Error('HTTP 500 backend failure'));

    renderWorkspace();
    await waitForLibraryCard();
    await clickDeleteAndConfirm();

    // Backend failed -> challenge MUST remain visible and Firestore delete MUST NOT run
    await screen.findByText(/HTTP 500 backend failure/i);
    expect(screen.getByText('Edge Firewall SSH Incident')).toBeTruthy();
    expect(deleteFirestoreMock).not.toHaveBeenCalled();

    // Retry succeeds -> backend called again, local tombstone recorded, Firestore & tutor cleanup run
    fireEvent.click(screen.getByTestId('dynamic-retry-delete-btn'));
    await waitFor(() => {
      expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();
    });
    expect(deleteServerMock).toHaveBeenCalledTimes(2);
    expect(deleteFirestoreMock).toHaveBeenCalledWith(userA, CID_1);
    expect(deleteTutorThreadFirestoreMock).toHaveBeenCalled();
    expect(loadLocalDeletedChallengeIds(userA.uid)).toContain(CID_1);
  });

  it('surfaces explicit error with Retry Delete when Firestore cleanup fails after backend confirmation', async () => {
    deleteFirestoreMock.mockRejectedValueOnce(new Error('Firestore unavailable'));

    renderWorkspace();
    await waitForLibraryCard();
    await clickDeleteAndConfirm();

    // Backend succeeded -> removed from UI + local tombstone persisted, but Firestore failure MUST be visible with Retry Delete
    await screen.findByText(/Challenge deleted on server, but cloud sync cleanup failed/i);
    expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();
    expect(loadLocalDeletedChallengeIds(userA.uid)).toContain(CID_1);
    expect(screen.getByTestId('dynamic-retry-delete-btn')).toBeTruthy();

    // Retry completes idempotently and clears error banner
    fireEvent.click(screen.getByTestId('dynamic-retry-delete-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('dynamic-retry-delete-btn')).toBeNull();
    });
    expect(deleteServerMock).toHaveBeenCalledTimes(2);
    expect(deleteFirestoreMock).toHaveBeenCalledTimes(2);
  });

  it('removes stale Firestore challenge when another device deleted it (backend deletedIds reconciliation)', async () => {
    const staleItem = makeSummary(CID_1, 'Edge Firewall SSH Incident');
    fetchLibraryMock.mockResolvedValue(mockLibraryWith([], [CID_1]));
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [staleItem],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });

    renderWorkspace();

    await waitFor(() => {
      expect(deleteFirestoreMock).toHaveBeenCalledWith(userA, CID_1);
    });
    expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();
    expect(loadLocalDeletedChallengeIds(userA.uid)).toContain(CID_1);
  });

  it('removes challenge immediately when another browser tab records deletion via storage event', async () => {
    renderWorkspace();
    await waitForLibraryCard();

    const key = getDynamicDeletedIdsStorageKey(userA.uid);
    const nextValue = JSON.stringify([CID_1]);
    window.localStorage.setItem(key, nextValue);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: nextValue }));

    await waitFor(() => {
      expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();
    });
  });

  it('does not leak deletion state into newly switched account when backend delete resolves after switch', async () => {
    let resolveDelete!: () => void;
    deleteServerMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDelete = resolve;
        })
    );

    const { rerender } = renderWorkspace();
    await waitForLibraryCard();
    await clickDeleteAndConfirm();
    await waitFor(() => {
      expect(deleteServerMock).toHaveBeenCalledTimes(1);
    });

    // Switch account while Alice's DELETE request is still in flight
    const bobItem = makeSummary(CID_1, 'Bob Own Scenario');
    activeAuthUser = userB;
    fetchLibraryMock.mockResolvedValue(mockLibraryWith([bobItem]));
    loadAllFirestoreMock.mockResolvedValue({
      summaries: [bobItem],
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

    const libraryTab = await screen.findByRole('button', { name: /Library/i });
    fireEvent.click(libraryTab);
    await screen.findByText('Bob Own Scenario');

    // Now Alice's delete resolves late
    resolveDelete();
    await waitFor(() => {
      expect(loadLocalDeletedChallengeIds(userA.uid)).toContain(CID_1);
    });

    // Bob's challenge and tombstone ledger MUST remain untouched
    expect(screen.getByText('Bob Own Scenario')).toBeTruthy();
    expect(loadLocalDeletedChallengeIds(userB.uid)).not.toContain(CID_1);
    expect(deleteFirestoreMock).not.toHaveBeenCalledWith(userB, CID_1);
  });

  it('prevents a slow in-flight library refresh error from overwriting the delete cloud-cleanup warning', async () => {
    const item = makeSummary(CID_1, 'Edge Firewall SSH Incident');
    // Initial render loads the item so the user can delete it
    fetchLibraryMock.mockResolvedValueOnce(mockLibraryWith([item]));
    loadAllFirestoreMock.mockResolvedValueOnce({
      summaries: [item],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    });

    renderWorkspace();
    await waitForLibraryCard();

    // Trigger a slow background refresh (simulating clicking Library right before Confirm Delete)
    // where both backend and Firestore fail slowly (matching the real WebChannel offline timeout race).
    let rejectSlowBackend!: (err: Error) => void;
    let rejectSlowFirestore!: (err: Error) => void;
    fetchLibraryMock.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSlowBackend = reject;
        })
    );
    loadAllFirestoreMock.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectSlowFirestore = reject;
        })
    );

    const libraryTab = await screen.findByRole('button', { name: /Library/i });
    fireEvent.click(libraryTab);
    await waitFor(() => {
      expect(loadAllFirestoreMock).toHaveBeenCalledTimes(2);
    });

    // Now user confirms delete while the slow refresh is still in flight; Firestore cleanup fails with 403
    deleteFirestoreMock.mockRejectedValueOnce(
      new Error('Cloud sync permission was denied while removing Challenge Library.')
    );
    await clickDeleteAndConfirm();

    await screen.findByText(/Challenge deleted on server, but cloud sync cleanup failed/i);
    expect(screen.getByTestId('dynamic-retry-delete-btn')).toBeTruthy();
    expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();

    // Now the stale pre-delete refresh settles with an offline/ledger error
    rejectSlowBackend(new Error('HTTP 401 Unauthorized'));
    rejectSlowFirestore(
      new Error('Unable to reach Cloud Firestore while loading deletion ledger. Check your network connection and click Retry Sync.')
    );

    // Wait a tick and verify the delete warning & Retry Delete button were NOT clobbered
    await waitFor(() => {
      expect(
        screen.getByText(/Challenge deleted on server, but cloud sync cleanup failed/i)
      ).toBeTruthy();
    });
    expect(
      screen.queryByText(/Unable to reach Cloud Firestore while loading deletion ledger/i)
    ).toBeNull();
    expect(screen.getByTestId('dynamic-retry-delete-btn')).toBeTruthy();
  });

  it('transitions cloud sync status back to synced after Retry Delete succeeds following Firestore cleanup failure', async () => {
    deleteFirestoreMock.mockRejectedValueOnce(
      new Error('Cloud sync permission was denied while removing Challenge Library.')
    );

    renderWorkspace();
    await waitForLibraryCard();
    await clickDeleteAndConfirm();

    await screen.findByText(/Challenge deleted on server, but cloud sync cleanup failed/i);
    expect(screen.getByText(/Cloud sync failed/i)).toBeTruthy();
    expect(screen.getByTestId('dynamic-retry-delete-btn')).toBeTruthy();

    // Retry Delete succeeds -> warning, Retry Delete, and failed sync badge must all clear cleanly
    fireEvent.click(screen.getByTestId('dynamic-retry-delete-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('dynamic-retry-delete-btn')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getAllByText(/Cloud synced/i).length).toBeGreaterThan(0);
    });
    expect(
      screen.queryByText(/Challenge deleted on server, but cloud sync cleanup failed/i)
    ).toBeNull();
  });

  it('completes queued Firestore delete cleanup and clears Retry Delete when Retry Sync is clicked', async () => {
    const item = makeSummary(CID_1, 'Edge Firewall SSH Incident');
    fetchLibraryMock
      .mockResolvedValueOnce(mockLibraryWith([item]))
      .mockResolvedValue(mockLibraryWith([], [CID_1]));
    loadAllFirestoreMock
      .mockResolvedValueOnce({
        summaries: [item],
        deletedIds: [],
        hasSealedById: {},
        hasCompletionProofById: {},
        rawDocsById: {},
      })
      .mockResolvedValue({
        summaries: [],
        deletedIds: [CID_1],
        hasSealedById: {},
        hasCompletionProofById: {},
        rawDocsById: {},
      });
    deleteFirestoreMock.mockRejectedValueOnce(
      new Error('Cloud sync permission was denied while removing Challenge Library.')
    );

    renderWorkspace();
    await waitForLibraryCard();
    await clickDeleteAndConfirm();

    await screen.findByText(/Challenge deleted on server, but cloud sync cleanup failed/i);
    expect(screen.getByTestId('dynamic-retry-delete-btn')).toBeTruthy();

    // Click Retry button in the cloud sync header indicator
    fireEvent.click(screen.getByRole('button', { name: /^Retry$/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('dynamic-retry-delete-btn')).toBeNull();
    });
    await waitFor(() => {
      expect(screen.getAllByText(/Cloud synced/i).length).toBeGreaterThan(0);
    });
    expect(deleteFirestoreMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Edge Firewall SSH Incident')).toBeNull();
  });
});
