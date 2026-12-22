// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimeoutError } from '../src/utils/fetchWithTimeout';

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

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

vi.mock('../src/utils/firestoreSync', () => ({
  syncUserProfileToFirestore: vi.fn(async () => {}),
  syncCampaignSummaryToFirestore: vi.fn(async () => {}),
  syncRoomCompletionToFirestore: vi.fn(async () => {}),
  loadLegalAcceptanceFromFirestore: vi.fn(async () => null),
  saveLegalAcceptanceToFirestore: vi.fn(async () => {}),
}));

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
import type { PlayerProgress, RoomCompletionRecord } from '../src/types/game';
import {
  hasMeaningfulCampaignProgress,
  loadCachedProgress,
  loadCampaignRoomDraft,
  saveCampaignRoomDraft,
  saveProgress,
} from '../src/utils/storage';
import {
  completeEligibilityInTest,
  makeEligibilityAcceptJson,
  makeEligibilityStatusJson,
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

function makeRoom(roomId: number, bestScore: number, verified = true): RoomCompletionRecord {
  return {
    roomId,
    bestScore,
    bestTimeSeconds: 42,
    hintsUsed: 1,
    attempts: 1,
    evaluatedAttempts: 1,
    outcome: 'solved',
    firstAttemptSuccess: true,
    completedAt: '2026-12-18T10:00:00.000Z',
    verified,
  };
}

function makeReturningProgress(uid: string, callsign = 'ReturningOp'): PlayerProgress {
  return {
    playerId: `uid_${uid.slice(0, 12)}`,
    callsign,
    completedRooms: {
      1: makeRoom(1, 925, true),
      2: makeRoom(2, 1050, true),
    },
    unlockedAchievements: ['first_breach'],
    readIntelIds: ['intel-01', 'intel-02'],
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
        leaderboardHidden: progress.leaderboardHidden ?? false,
        updatedAt: '2026-12-19T12:00:00.000Z',
      },
      entitlement: MOCK_ENTITLEMENT,
      leaderboardRank: 12,
      totalRankedPlayers: 50,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
}

describe('Campaign Progress Recovery & Outage Resilience', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    mockAuthState.authReady = true;
    mockAuthState.user = null;
    mockAuthState.idToken = null;
  });

  afterEach(() => {
    cleanup();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('loadCachedProgress strictly isolates authenticated caches and never falls back to guest/corrupt data', () => {
    saveProgress(makeReturningProgress('guest-ignored'), null);
    window.localStorage.setItem('breachroom_progress_v2:user:uid-corrupt', '{bad-json');

    expect(loadCachedProgress('uid-empty')).toBeNull();
    expect(loadCachedProgress('uid-corrupt')).toBeNull();
    expect(hasMeaningfulCampaignProgress(null)).toBe(false);

    const own = makeReturningProgress('uid-alpha', 'AlphaOp');
    saveProgress(own, 'uid-alpha');
    expect(loadCachedProgress('uid-alpha')?.completedRooms[1]?.bestScore).toBe(925);
    expect(loadCachedProgress('uid-bravo')).toBeNull();
    expect(hasMeaningfulCampaignProgress(loadCachedProgress('uid-alpha'))).toBe(true);
  });

  it('returning player signs in during HTTP 500 outage: preserves cached progress & drafts, warns, enforces read-only, and never overwrites localStorage', async () => {
    const uid = 'uid-returning-500';
    const cached = makeReturningProgress(uid, 'AlphaVet');
    saveProgress(cached, uid);
    saveCampaignRoomDraft(
      3,
      {
        puzzleState: { rules: ['deny-ssh'] },
        notes: 'Saved firewall investigation draft',
        isReplay: false,
        updatedAt: '2026-12-19T11:30:00.000Z',
      },
      uid
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligibilityRes = tryHandleEligibilityMockFetch(input, init);
        if (eligibilityRes) return eligibilityRes;
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return new Response(JSON.stringify({ error: 'Database unavailable' }), { status: 500 });
        }
        return new Response(JSON.stringify({ entries: [], userRank: null }), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'alpha@breachroom.test', 'AlphaVet');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });

    // Cached localStorage MUST NOT be wiped or overwritten with empty progress
    const storedAfterFail = loadCachedProgress(uid);
    expect(Object.keys(storedAfterFail?.completedRooms ?? {})).toEqual(['1', '2']);
    expect(storedAfterFail?.completedRooms[1]?.bestScore).toBe(925);
    expect(storedAfterFail?.completedRooms[2]?.bestScore).toBe(1050);
    expect(loadCampaignRoomDraft(3, uid)?.notes).toBe('Saved firewall investigation draft');

    // Open Campaign view -> shows preserved scores (2 / 10, 1,975 pts) and disables ranked start button
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    const scorecard = await screen.findByRole('region', { name: 'Campaign Mode Scorecard' });
    expect(within(scorecard).getByText('2 / 10')).toBeInTheDocument();
    expect(within(scorecard).getByText('1,975')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Continue Campaign \(Room 03\)/i })
    ).toBeDisabled();
  });

  it('handles TimeoutError distinctly from AbortError and preserves cached progress on timeout', async () => {
    const uid = 'uid-timeout';
    saveProgress(makeReturningProgress(uid, 'TimeoutOp'), uid);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligibilityRes = tryHandleEligibilityMockFetch(input, init);
        if (eligibilityRes) return eligibilityRes;
        if (String(input).includes('/api/account/progress')) {
          throw new TimeoutError('Loading account progress timed out.', 15_000, 'headers');
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'timeout@breachroom.test', 'TimeoutOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });
    expect(loadCachedProgress(uid)?.completedRooms[2]?.bestScore).toBe(1050);
  });

  it('no cached progress during outage displays error card with Retry instead of showing zero progress', async () => {
    const uid = 'uid-nocache';
    let serverDown = true;
    const serverProgress = makeReturningProgress(uid, 'FreshServerOp');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligibilityRes = tryHandleEligibilityMockFetch(input, init);
        if (eligibilityRes) return eligibilityRes;
        if (String(input).includes('/api/account/progress')) {
          if (serverDown) {
            return new Response(JSON.stringify({ error: 'Outage' }), { status: 503 });
          }
          return makeProgressResponse(uid, serverProgress);
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'nocache@breachroom.test', 'FreshServerOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    fireEvent.click(await screen.findByRole('button', { name: 'Enter Campaign' }));

    const unavailable = await screen.findByTestId('campaign-progress-unavailable');
    expect(unavailable).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Campaign Mode Scorecard' })).toBeNull();

    // Retry succeeds -> displays authoritative server progress
    serverDown = false;
    fireEvent.click(within(unavailable).getByRole('button', { name: 'Retry' }));

    const scorecard = await screen.findByRole('region', { name: 'Campaign Mode Scorecard' });
    expect(within(scorecard).getByText('2 / 10')).toBeInTheDocument();
    expect(within(scorecard).getByText('1,975')).toBeInTheDocument();
    expect(
      screen.queryByText('Unable to sync progress. Showing last saved progress.')
    ).toBeNull();
  });

  it('automatically reconciles progress on online event without altering existing official scores', async () => {
    const uid = 'uid-online-reconcile';
    const initial = makeReturningProgress(uid, 'ReconnectOp');
    saveProgress(initial, uid);
    let serverOnline = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligibilityRes = tryHandleEligibilityMockFetch(input, init);
        if (eligibilityRes) return eligibilityRes;
        if (String(input).includes('/api/account/progress')) {
          if (!serverOnline) {
            return new Response(JSON.stringify({ error: 'Offline' }), { status: 500 });
          }
          return makeProgressResponse(uid, initial);
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'reconnect@breachroom.test', 'ReconnectOp');
    mockAuthState.idToken = `token-${uid}`;
    render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });

    serverOnline = true;
    await act(async () => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(
        screen.queryByText('Unable to sync progress. Showing last saved progress.')
      ).toBeNull();
    });

    const after = loadCachedProgress(uid);
    expect(after?.completedRooms[1]?.bestScore).toBe(925);
    expect(after?.completedRooms[2]?.bestScore).toBe(1050);

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    expect(
      await screen.findByRole('button', { name: /Continue Campaign \(Room 03\)/i })
    ).toBeEnabled();
  });

  it('browser refresh during server outage keeps valid cached progress intact', async () => {
    const uid = 'uid-refresh-outage';
    saveProgress(makeReturningProgress(uid, 'RefreshOp'), uid);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligibilityRes = tryHandleEligibilityMockFetch(input, init);
        if (eligibilityRes) return eligibilityRes;
        if (String(input).includes('/api/account/progress')) {
          return new Response(JSON.stringify({ error: 'Service down' }), { status: 500 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(uid, 'refresh@breachroom.test', 'RefreshOp');
    mockAuthState.idToken = `token-${uid}`;
    const first = render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });
    first.unmount();

    // Simulate page reload during continued server outage
    render(<App />);
    await completeEligibilityInTest();
    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    const scorecard = await screen.findByRole('region', { name: 'Campaign Mode Scorecard' });
    expect(within(scorecard).getByText('2 / 10')).toBeInTheDocument();
    expect(loadCachedProgress(uid)?.completedRooms[1]?.bestScore).toBe(925);
  });

  it('account switching during failed/pending sync never leaks or overwrites another user cache', async () => {
    const aliceUid = 'uid-alice-outage';
    const bobUid = 'uid-bob-clean';
    saveProgress(makeReturningProgress(aliceUid, 'AliceOp'), aliceUid);
    saveProgress(
      {
        playerId: `uid_${bobUid.slice(0, 12)}`,
        callsign: 'BobOp',
        completedRooms: { 1: makeRoom(1, 777, true) },
        unlockedAchievements: [],
        readIntelIds: ['intel-01'],
        leaderboardHidden: false,
        muted: false,
      },
      bobUid
    );

    let aliceAccepted = false;
    let rejectAlice!: (reason?: unknown) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const authHeader = (init?.headers as Record<string, string> | undefined)?.Authorization;
        if (url.includes('/api/eligibility/status')) {
          const eligible = authHeader?.includes(aliceUid) ? aliceAccepted : true;
          return new Response(
            JSON.stringify(makeEligibilityStatusJson({ eligible, scope: 'user' })),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/eligibility/accept')) {
          if (authHeader?.includes(aliceUid)) {
            aliceAccepted = true;
          }
          return new Response(JSON.stringify(makeEligibilityAcceptJson('user')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/account/progress')) {
          if (authHeader?.includes(aliceUid)) {
            return await new Promise<Response>((_, reject) => {
              rejectAlice = reject;
            });
          }
          return new Response(JSON.stringify({ error: 'Server unavailable' }), { status: 500 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    mockAuthState.user = makeUser(aliceUid, 'alice@breachroom.test', 'AliceOp');
    mockAuthState.idToken = `token-${aliceUid}`;
    const { rerender } = render(<App />);
    await completeEligibilityInTest();

    // Wait until Alice's fetch is actually in-flight, then switch to Bob
    await waitFor(() => {
      expect(typeof rejectAlice).toBe('function');
    });
    mockAuthState.user = makeUser(bobUid, 'bob@breachroom.test', 'BobOp');
    mockAuthState.idToken = `token-${bobUid}`;
    rerender(<App />);

    await waitFor(() => {
      expect(
        screen.getByText('Unable to sync progress. Showing last saved progress.')
      ).toBeInTheDocument();
    });

    // Late rejection for Alice must not affect Bob
    await act(async () => {
      rejectAlice(new Error('Alice server failure'));
      await Promise.resolve();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    const scorecard = await screen.findByRole('region', { name: 'Campaign Mode Scorecard' });
    expect(within(scorecard).getByText('1 / 10')).toBeInTheDocument();
    expect(within(scorecard).getByText('777')).toBeInTheDocument();
    // Alice's cache untouched
    expect(loadCachedProgress(aliceUid)?.completedRooms[2]?.bestScore).toBe(1050);
  });
});
