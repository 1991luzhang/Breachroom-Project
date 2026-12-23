// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthState = vi.hoisted(() => ({
  authReady: true,
  user: null as User | null,
  idToken: null as string | null,
  getFreshToken: async () => mockAuthState.idToken,
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  registerWithEmail: async () => {},
  signOutUser: async () => {},
}));

const mockFirestoreSync = vi.hoisted(() => ({
  syncUserProfileToFirestore: vi.fn(async () => {}),
  syncCampaignSummaryToFirestore: vi.fn(async () => {}),
  syncRoomCompletionToFirestore: vi.fn(async () => {}),
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../src/utils/firestoreSync', () => mockFirestoreSync);

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    setMuted: vi.fn(),
    click: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    achievement: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
  },
}));

import App from '../src/App';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../src/types/game';
import { SAVE_STATUS_LABELS } from '../src/utils/saveStatus';
import { saveProgress } from '../src/utils/storage';
import {
  completeEligibilityInTest,
  createMockEligibilityFetchState,
  tryHandleEligibilityMockFetch,
} from './helpers/eligibilityTestHelper';

const MOCK_ENTITLEMENT = {
  authenticated: true,
  tier: 'free',
  status: 'none',
  dailyUsed: 0,
  dailyLimit: 5,
  monthlyUsed: 0,
  monthlyLimit: 30,
  allowedDifficulties: ['Easy', 'Medium', 'Hard'],
  currentPeriodEnd: null,
};

function makeUser(uid: string, email: string, displayName: string): User {
  return {
    uid,
    email,
    displayName,
    emailVerified: true,
    getIdToken: async () => `token-${uid}`,
  } as unknown as User;
}

function makeRoom(roomId: number, bestScore: number): RoomCompletionRecord {
  return {
    roomId,
    bestScore,
    bestTimeSeconds: 45,
    hintsUsed: 0,
    attempts: 1,
    evaluatedAttempts: 1,
    outcome: 'solved',
    firstAttemptSuccess: true,
    completedAt: '2026-12-20T10:00:00.000Z',
    verified: true,
  };
}

function makeProgress(uid: string, callsign = 'SyncTester'): PlayerProgress {
  return {
    playerId: `uid_${uid.slice(0, 12)}`,
    callsign,
    completedRooms: {
      1: makeRoom(1, 950),
    },
    unlockedAchievements: ['first_breach'],
    readIntelIds: ['intel-01'],
    leaderboardHidden: false,
    muted: false,
  };
}

function makeProgressResponse(uid: string, progress: PlayerProgress) {
  return new Response(
    JSON.stringify({
      progress: {
        uid,
        callsign: progress.callsign,
        completedRooms: progress.completedRooms,
        unlockedAchievements: progress.unlockedAchievements,
        readIntelIds: progress.readIntelIds,
        migratedLocalAt: null,
        leaderboardHidden: false,
        updatedAt: '2026-12-20T12:00:00.000Z',
      },
      entitlement: MOCK_ENTITLEMENT,
      leaderboardRank: 8,
      totalRankedPlayers: 42,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

describe('Campaign Mode CloudSyncIndicator UI consistency', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    mockAuthState.authReady = true;
    mockAuthState.user = null;
    mockAuthState.idToken = null;
    mockFirestoreSync.syncUserProfileToFirestore.mockReset().mockResolvedValue(undefined);
    mockFirestoreSync.syncCampaignSummaryToFirestore.mockReset().mockResolvedValue(undefined);
    mockFirestoreSync.syncRoomCompletionToFirestore.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hides the CloudSyncIndicator completely for guest users in Campaign Mode and RoomWorkspace', async () => {
    const eligibilityState = createMockEligibilityFetchState();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState);
        if (eligRes) return eligRes;
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    render(<App />);
    await completeEligibilityInTest();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await screen.findByRole('heading', { name: /Campaign Mode · Prove Your Skills/i });

    expect(screen.queryByText(/Cloud Synced/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Cloud Syncing/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sync Failed/i)).not.toBeInTheDocument();

    // Also verify CampaignModeView hides indicator for guests even if a status prop is passed
    cleanup();
    render(
      <CampaignModeView
        progress={makeProgress('guest')}
        subView="rooms"
        onChangeSubView={vi.fn()}
        difficultyFilter="All"
        onChangeDifficultyFilter={vi.fn()}
        highestUnlockedRoom={1}
        onLaunchRoom={vi.fn()}
        onUpdateCallsign={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        cloudSyncStatus="synced"
      />
    );
    expect(screen.queryByText(/Cloud Synced/i)).not.toBeInTheDocument();
  });

  it('displays Cloud Syncing… in CampaignModeView and Syncing… in RoomWorkspace during loading state', () => {
    const uid = 'uid-campaign-loading';
    mockAuthState.user = makeUser(uid, 'loading@breachroom.test', 'LoadingOp');
    mockAuthState.idToken = `token-${uid}`;

    const { unmount } = render(
      <CampaignModeView
        progress={makeProgress(uid)}
        subView="rooms"
        onChangeSubView={vi.fn()}
        difficultyFilter="All"
        onChangeDifficultyFilter={vi.fn()}
        highestUnlockedRoom={2}
        onLaunchRoom={vi.fn()}
        onUpdateCallsign={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        cloudSyncStatus="syncing"
      />
    );

    const header = screen.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i }).closest('header');
    expect(header).not.toBeNull();
    expect(header).toHaveClass('flex-col', 'sm:flex-row');
    expect(within(header!).getByText('Cloud Syncing…')).toBeInTheDocument();
    expect(within(header!).queryByText('Cloud Synced')).not.toBeInTheDocument();
    expect(within(header!).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    unmount();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }))
    );

    render(
      <RoomWorkspace
        room={ROOMS[0]}
        callsign="LoadingOp"
        onBack={vi.fn()}
        onBackHome={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn(() => [])}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        cloudSyncStatus="syncing"
      />
    );

    const roomHeader = document.querySelector('[data-workspace-section="header"]');
    expect(roomHeader).not.toBeNull();
    expect(within(roomHeader as HTMLElement).getByText('Syncing…')).toBeInTheDocument();
  });

  it('shows Cloud Synced in Campaign header only on verified server sync without claiming Firestore mirror writes succeeded', async () => {
    const uid = 'uid-campaign-verified';
    const progress = makeProgress(uid, 'VerifiedOp');

    // Background Firestore mirror fails — server sync itself is authoritative and verified.
    mockFirestoreSync.syncCampaignSummaryToFirestore.mockRejectedValue(
      new Error('Firestore mirror unavailable')
    );

    const eligibilityState = createMockEligibilityFetchState();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState);
        if (eligRes) return eligRes;
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return makeProgressResponse(uid, progress);
        }
        if (url.includes('/api/campaign/session')) {
          return new Response(
            JSON.stringify({
              active: null,
              attemptsUsed: 0,
              maxAttempts: 3,
              hintsRevealed: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ entries: [], userRank: null }), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'verified@breachroom.test', 'VerifiedOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    fireEvent.click(await screen.findByRole('button', { name: 'Enter Campaign' }));
    const heading = await screen.findByRole('heading', { name: /Campaign Mode · Prove Your Skills/i });
    const header = heading.closest('header') as HTMLElement;

    const syncedBadge = within(header).getByText('Cloud Synced').closest('[role="status"]');
    expect(syncedBadge).toBeInTheDocument();
    expect(syncedBadge).toHaveAttribute('title', 'Campaign progress synced with server');
    expect(syncedBadge?.getAttribute('title')).not.toMatch(/firestore/i);
  });

  it('shows Sync Failed with working Retry in Campaign header during cached_readonly outage and never shows Cloud Synced', async () => {
    const uid = 'uid-campaign-cached-readonly';
    const cached = makeProgress(uid, 'CachedOp');
    saveProgress(cached, uid);
    let serverDown = true;

    const eligibilityState = createMockEligibilityFetchState();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState);
        if (eligRes) return eligRes;
        if (String(input).includes('/api/account/progress')) {
          if (serverDown) {
            return new Response(JSON.stringify({ error: 'Database unavailable' }), { status: 500 });
          }
          return makeProgressResponse(uid, cached);
        }
        return new Response(JSON.stringify({ entries: [], userRank: null }), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'cached@breachroom.test', 'CachedOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    const heading = await screen.findByRole('heading', { name: /Campaign Mode · Prove Your Skills/i });
    const header = heading.closest('header') as HTMLElement;

    // Must show Sync Failed + Retry, never Cloud Synced
    expect(within(header).getByText('Sync Failed')).toBeInTheDocument();
    expect(within(header).queryByText('Cloud Synced')).not.toBeInTheDocument();
    const retryBtn = within(header).getByRole('button', { name: 'Retry' });

    // Recover server and click header Retry button
    serverDown = false;
    fireEvent.click(retryBtn);

    await waitFor(() => {
      const updatedHeader = screen
        .getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
        .closest('header') as HTMLElement;
      expect(within(updatedHeader).getByText('Cloud Synced')).toBeInTheDocument();
      expect(within(updatedHeader).queryByText('Sync Failed')).not.toBeInTheDocument();
    });
  });

  it('shows Sync Failed with working Retry in Campaign header during error_no_cache outage', async () => {
    const uid = 'uid-campaign-nocache-err';
    const serverProgress = makeProgress(uid, 'NoCacheOp');
    let serverDown = true;

    const eligibilityState = createMockEligibilityFetchState();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState);
        if (eligRes) return eligRes;
        if (String(input).includes('/api/account/progress')) {
          if (serverDown) {
            return new Response(JSON.stringify({ error: 'Outage' }), { status: 503 });
          }
          return makeProgressResponse(uid, serverProgress);
        }
        return new Response(JSON.stringify({ entries: [], userRank: null }), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'nocache-err@breachroom.test', 'NoCacheOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    fireEvent.click(await screen.findByRole('button', { name: 'Enter Campaign' }));
    expect(await screen.findByTestId('campaign-progress-unavailable')).toBeInTheDocument();

    const header = screen
      .getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
      .closest('header') as HTMLElement;
    expect(within(header).getByText('Sync Failed')).toBeInTheDocument();
    expect(within(header).queryByText('Cloud Synced')).not.toBeInTheDocument();

    serverDown = false;
    fireEvent.click(within(header).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      const updatedHeader = screen
        .getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
        .closest('header') as HTMLElement;
      expect(within(updatedHeader).getByText('Cloud Synced')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('campaign-progress-unavailable')).not.toBeInTheDocument();
  });

  it('switches RoomWorkspace header indicator to Sync Failed when local save succeeds but server draft save fails, preserving Save Progress button', async () => {
    const uid = 'uid-room-save-fail';
    mockAuthState.user = makeUser(uid, 'roomfail@breachroom.test', 'RoomFailOp');
    mockAuthState.idToken = `token-${uid}`;

    let draftServerDown = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/campaign/rooms/') && url.includes('/draft') && init?.method === 'PUT') {
          if (draftServerDown) {
            return new Response(JSON.stringify({ error: 'Draft save failed' }), { status: 500 });
          }
          return new Response(
            JSON.stringify({ roomId: 1, drafts: { active: null, replay: null } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/campaign/session')) {
          return new Response(
            JSON.stringify({
              active: null,
              attemptsUsed: 0,
              maxAttempts: 3,
              hintsRevealed: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    render(
      <RoomWorkspace
        room={ROOMS[0]}
        callsign="RoomFailOp"
        onBack={vi.fn()}
        onBackHome={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn(() => [])}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        cloudSyncStatus="synced"
        cloudSyncTitle="Campaign progress synced with server"
        onRetryCloudSync={vi.fn()}
      />
    );

    const roomHeader = document.querySelector('[data-workspace-section="header"]') as HTMLElement;
    expect(within(roomHeader).getByText('Cloud Synced')).toBeInTheDocument();

    // Trigger Save Progress while server draft endpoint fails (localStorage still succeeds)
    const saveBtn = screen.getByTestId('campaign-save-progress-btn');
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(saveBtn).toHaveTextContent(SAVE_STATUS_LABELS.saved_local_pending_cloud);
    });
    // Must NEVER display Cloud Synced when only local storage succeeded
    expect(within(roomHeader).getByText('Sync Failed')).toBeInTheDocument();
    expect(within(roomHeader).queryByText('Cloud Synced')).not.toBeInTheDocument();

    // Retry from header recovers both the indicator and Save Progress state
    draftServerDown = false;
    fireEvent.click(within(roomHeader).getByRole('button', { name: 'Retry' }));

    await waitFor(() => {
      expect(saveBtn).toHaveTextContent(SAVE_STATUS_LABELS.saved);
      expect(within(roomHeader).getByText('Cloud Synced')).toBeInTheDocument();
    });
  });
});
