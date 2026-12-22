// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockAuthState {
  authReady: boolean;
  user: User | null;
  idToken: string | null;
  getFreshToken: () => Promise<string | null>;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: () => Promise<void>;
  registerWithEmail: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const mockAuthState: MockAuthState = {
  authReady: true,
  user: null,
  idToken: null,
  getFreshToken: async () => mockAuthState.idToken,
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  registerWithEmail: async () => {},
  signOutUser: async () => {},
};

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
  },
}));

import App from '../src/App';
import { saveProgress } from '../src/utils/storage';
import {
  completeEligibilityInTest,
  makeEligibilityAcceptJson,
  makeEligibilityStatusJson,
} from './helpers/eligibilityTestHelper';

function makeUser(uid: string, email: string, displayName: string): User {
  return {
    uid,
    email,
    displayName,
    emailVerified: true,
    getIdToken: async () => `token-${uid}`,
  } as unknown as User;
}

function makeServerRoom(roomId: number, score: number, verified = true) {
  return {
    roomId,
    bestScore: score,
    bestTimeSeconds: 40,
    hintsUsed: 0,
    attempts: 1,
    evaluatedAttempts: 1,
    outcome: 'solved' as const,
    firstAttemptSuccess: true,
    forfeited: false,
    completedAt: '2026-12-12T10:00:00.000Z',
    verified,
  };
}

const mockEntitlement = {
  authenticated: true,
  tier: 'free',
  status: 'active',
  unlimitedQuota: false,
  dailyUsed: 0,
  dailyLimit: 5,
  monthlyUsed: 0,
  monthlyLimit: 50,
  allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
};

describe('UI Account Data Isolation Across 3 Accounts, Race Protection & Opt-In Guest Migration', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockAuthState.authReady = true;
    mockAuthState.user = null;
    mockAuthState.idToken = null;
    mockAuthState.getFreshToken = async () => mockAuthState.idToken;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.sessionStorage.clear();
    vi.clearAllMocks();
  });

  it('strictly isolates Campaign rooms, callsigns, and UID-scoped localStorage across 3 accounts and sign-out in the same browser', async () => {
    const aliceUser = makeUser('uid-alice', 'alice@example.com', 'Alice');
    const bobUser = makeUser('uid-bob', 'bob@example.com', 'Bob');
    const carolUser = makeUser('uid-carol', 'carol@example.com', 'Carol');

    const serverProfiles: Record<string, unknown> = {
      'uid-alice': {
        progress: {
          uid: 'uid-alice',
          callsign: 'AliceSec',
          completedRooms: {
            1: makeServerRoom(1, 1000, true),
            2: makeServerRoom(2, 1100, true),
            3: makeServerRoom(3, 1200, true),
            4: makeServerRoom(4, 1350, true),
          },
          unlockedAchievements: ['first_breach', 'packet_surgeon'],
          readIntelIds: ['intel-01', 'intel-02'],
          migratedLocalAt: null,
          updatedAt: '2026-12-12T12:00:00.000Z',
        },
        entitlement: mockEntitlement,
        leaderboardRank: 1,
        totalRankedPlayers: 5,
      },
      'uid-bob': {
        progress: {
          uid: 'uid-bob',
          callsign: '',
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          migratedLocalAt: null,
          updatedAt: '2026-12-12T12:00:00.000Z',
        },
        entitlement: mockEntitlement,
        leaderboardRank: null,
        totalRankedPlayers: 5,
      },
      'uid-carol': {
        progress: {
          uid: 'uid-carol',
          callsign: 'CarolOps',
          completedRooms: {
            1: makeServerRoom(1, 925, true),
          },
          unlockedAchievements: ['first_breach'],
          readIntelIds: ['intel-01'],
          migratedLocalAt: null,
          updatedAt: '2026-12-12T12:00:00.000Z',
        },
        entitlement: mockEntitlement,
        leaderboardRank: 2,
        totalRankedPlayers: 5,
      },
    };

    const dynamicStatsByToken: Record<string, { challengesAttempted: number; challengesSolved: number; totalPoints: number; averageScorePercent: number; updatedAt: string }> = {
      'token-uid-alice': {
        challengesAttempted: 7,
        challengesSolved: 6,
        totalPoints: 5200,
        averageScorePercent: 89,
        updatedAt: '2026-12-12T12:00:00.000Z',
      },
      'token-uid-bob': {
        challengesAttempted: 0,
        challengesSolved: 0,
        totalPoints: 0,
        averageScorePercent: 0,
        updatedAt: '2026-12-12T12:00:00.000Z',
      },
      'token-uid-carol': {
        challengesAttempted: 2,
        challengesSolved: 1,
        totalPoints: 900,
        averageScorePercent: 75,
        updatedAt: '2026-12-12T12:00:00.000Z',
      },
    };

    let aliceAccepted = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = new Headers(init?.headers);
      const authHeader = headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '');

      if (url.includes('/api/eligibility/status')) {
        const isAlice = token === 'token-uid-alice';
        const eligible = isAlice ? aliceAccepted : true;
        return new Response(
          JSON.stringify(
            makeEligibilityStatusJson({
              eligible,
              scope: token ? 'user' : 'guest',
            })
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/eligibility/accept')) {
        if (token === 'token-uid-alice') {
          aliceAccepted = true;
        }
        return new Response(
          JSON.stringify(makeEligibilityAcceptJson(token ? 'user' : 'guest')),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/account/progress')) {
        const uid = token.replace(/^token-/, '');
        return new Response(JSON.stringify(serverProfiles[uid]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/dynamic-challenges/stats')) {
        const stats = dynamicStatsByToken[token] ?? {
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
          updatedAt: '2026-12-12T12:00:00.000Z',
        };
        return new Response(JSON.stringify(stats), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    // 1. Account A (Alice) signs in and navigates to Campaign Mode
    mockAuthState.user = aliceUser;
    mockAuthState.idToken = 'token-uid-alice';
    const { rerender } = render(<App />);
    await completeEligibilityInTest();

    // Account navigation shows Firebase display name ("Alice"), not Campaign callsign ("AliceSec")
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alice' })).toBeInTheDocument();
    });
    expect(screen.queryByText('AliceSec')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    const scorecardAlice = await screen.findByRole('region', { name: 'Campaign Mode Scorecard' });
    expect(within(scorecardAlice).getByText('4 / 10')).toBeInTheDocument();
    expect(within(scorecardAlice).getByText('4,650')).toBeInTheDocument();

    await waitFor(() => {
      const aliceStored = JSON.parse(
        window.localStorage.getItem('breachroom_progress_v2:user:uid-alice') || '{}'
      );
      expect(aliceStored.callsign).toBe('AliceSec');
      expect(Object.keys(aliceStored.completedRooms || {})).toEqual(['1', '2', '3', '4']);
    });

    // 2. Account B (Bob) signs in through the same browser
    mockAuthState.user = bobUser;
    mockAuthState.idToken = 'token-uid-bob';
    rerender(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Bob' })).toBeInTheDocument();
      const scorecardBob = screen.getByRole('region', { name: 'Campaign Mode Scorecard' });
      expect(within(scorecardBob).getByText('0 / 10')).toBeInTheDocument();
      expect(within(scorecardBob).getAllByText('0').length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByText('AliceSec')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Account profile: Alice' })).not.toBeInTheDocument();

    const bobStored = JSON.parse(
      window.localStorage.getItem('breachroom_progress_v2:user:uid-bob') || '{}'
    );
    expect(Object.keys(bobStored.completedRooms || {})).toEqual([]);
    expect(bobStored.callsign).toBe('');

    // 3. Account C (Carol) signs in through the same browser
    mockAuthState.user = carolUser;
    mockAuthState.idToken = 'token-uid-carol';
    rerender(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Carol' })).toBeInTheDocument();
      const scorecardCarol = screen.getByRole('region', { name: 'Campaign Mode Scorecard' });
      expect(within(scorecardCarol).getByText('1 / 10')).toBeInTheDocument();
      expect(within(scorecardCarol).getByText('925')).toBeInTheDocument();
    });
    expect(screen.queryByText('CarolOps')).not.toBeInTheDocument();

    // 4. Sign out back to Guest -> clean guest namespace (0 rooms), Alice & Carol's caches untouched
    mockAuthState.user = null;
    mockAuthState.idToken = null;
    rerender(<App />);

    await waitFor(() => {
      const scorecardGuest = screen.getByRole('region', { name: 'Campaign Mode Scorecard' });
      expect(within(scorecardGuest).getByText('0 / 10')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: /Account profile:/i })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('breachroom_progress_v2:user:uid-alice')).toContain('AliceSec');
    expect(window.localStorage.getItem('breachroom_progress_v2:user:uid-carol')).toContain('CarolOps');
  });

  it('ignores stale in-flight Account A responses after rapid switch to Account B', async () => {
    const aliceUser = makeUser('uid-alice', 'alice@example.com', 'Alice');
    const bobUser = makeUser('uid-bob', 'bob@example.com', 'Bob');

    let resolveAliceProgress!: (value: Response) => void;
    const deferredAliceProgress = new Promise<Response>((resolve) => {
      resolveAliceProgress = resolve;
    });

    let aliceAccepted = false;
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const token = new Headers(init?.headers).get('Authorization') || '';

      if (url.includes('/api/eligibility/status')) {
        const eligible = token.includes('uid-alice') ? aliceAccepted : true;
        return Promise.resolve(
          new Response(JSON.stringify(makeEligibilityStatusJson({ eligible, scope: 'user' })), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (url.includes('/api/eligibility/accept')) {
        if (token.includes('uid-alice')) {
          aliceAccepted = true;
        }
        return Promise.resolve(
          new Response(JSON.stringify(makeEligibilityAcceptJson('user')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (url.endsWith('/api/account/progress')) {
        if (token.includes('uid-alice')) {
          return deferredAliceProgress;
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              progress: {
                uid: 'uid-bob',
                callsign: 'BobClean',
                completedRooms: {},
                unlockedAchievements: [],
                readIntelIds: [],
                migratedLocalAt: null,
                updatedAt: '2026-12-12T12:00:00.000Z',
              },
              entitlement: mockEntitlement,
              leaderboardRank: null,
              totalRankedPlayers: 2,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
            updatedAt: '2026-12-12T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    }) as typeof fetch;

    mockAuthState.user = aliceUser;
    mockAuthState.idToken = 'token-uid-alice';
    const { rerender } = render(<App />);
    await completeEligibilityInTest();

    // Loading state shows while Alice's sync is in-flight
    expect(screen.getByText('Initializing account workspace...')).toBeInTheDocument();

    // Immediately switch to Bob before Alice resolves
    mockAuthState.user = bobUser;
    mockAuthState.idToken = 'token-uid-bob';
    rerender(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Bob' })).toBeInTheDocument();
      const stored = JSON.parse(
        window.localStorage.getItem('breachroom_progress_v2:user:uid-bob') || '{}'
      );
      expect(stored.callsign).toBe('BobClean');
    });

    // Now Alice's stale response arrives late
    resolveAliceProgress(
      new Response(
        JSON.stringify({
          progress: {
            uid: 'uid-alice',
            callsign: 'AliceStaleLeak',
            completedRooms: {
              1: makeServerRoom(1, 1000, true),
              2: makeServerRoom(2, 1100, true),
            },
            unlockedAchievements: ['first_breach'],
            readIntelIds: ['intel-01'],
            migratedLocalAt: null,
            updatedAt: '2026-12-12T12:00:00.000Z',
          },
          entitlement: mockEntitlement,
          leaderboardRank: 1,
          totalRankedPlayers: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await new Promise((r) => setTimeout(r, 25));

    // Bob's session and cache MUST NOT be contaminated by Alice's stale response
    expect(screen.getByRole('button', { name: 'Account profile: Bob' })).toBeInTheDocument();
    expect(screen.queryByText('AliceStaleLeak')).not.toBeInTheDocument();
    const bobStored = JSON.parse(
      window.localStorage.getItem('breachroom_progress_v2:user:uid-bob') || '{}'
    );
    expect(bobStored.callsign).toBe('BobClean');
    expect(Object.keys(bobStored.completedRooms || {})).toEqual([]);
  });

  it('requires explicit opt-in to import guest progress and prevents a claimed guest snapshot from repeating on Account B', async () => {
    const aliceUser = makeUser('uid-alice', 'alice@example.com', 'Alice');
    const bobUser = makeUser('uid-bob', 'bob@example.com', 'Bob');

    // Seed genuine guest progress in the guest namespace
    saveProgress(
      {
        playerId: 'guest-op-1',
        callsign: '',
        completedRooms: {
          1: {
            roomId: 1,
            bestScore: 1000,
            bestTimeSeconds: 45,
            hintsUsed: 0,
            attempts: 1,
            evaluatedAttempts: 1,
            outcome: 'solved',
            firstAttemptSuccess: true,
            forfeited: false,
            completedAt: '2026-12-12T10:00:00.000Z',
          },
        },
        unlockedAchievements: ['first_breach'],
        readIntelIds: ['intel-01'],
        muted: false,
      },
      null
    );

    const migrateBodies: Array<{ guestSnapshotId?: string; rooms: string[] }> = [];

    let aliceAccepted = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const token = new Headers(init?.headers).get('Authorization') || '';

      if (url.includes('/api/eligibility/status')) {
        const eligible = token.includes('uid-alice') ? aliceAccepted : true;
        return new Response(
          JSON.stringify(makeEligibilityStatusJson({ eligible, scope: 'user' })),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/eligibility/accept')) {
        if (token.includes('uid-alice')) {
          aliceAccepted = true;
        }
        return new Response(
          JSON.stringify(makeEligibilityAcceptJson('user')),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/api/account/progress')) {
        const uid = token.includes('uid-alice') ? 'uid-alice' : 'uid-bob';
        return new Response(
          JSON.stringify({
            progress: {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: '2026-12-12T12:00:00.000Z',
            },
            entitlement: mockEntitlement,
            leaderboardRank: null,
            totalRankedPlayers: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/api/account/migrate-progress')) {
        const parsed = JSON.parse(String(init?.body || '{}'));
        migrateBodies.push({
          guestSnapshotId: parsed.guestSnapshotId,
          rooms: Object.keys(parsed.completedRooms || {}),
        });
        return new Response(
          JSON.stringify({
            progress: {
              uid: 'uid-alice',
              callsign: '',
              completedRooms: { 1: makeServerRoom(1, 1000, false) },
              unlockedAchievements: ['first_breach'],
              readIntelIds: ['intel-01'],
              migratedLocalAt: '2026-12-12T12:05:00.000Z',
              updatedAt: '2026-12-12T12:05:00.000Z',
            },
            importedRoomsCount: 1,
            skippedRoomsCount: 0,
            alreadyMigrated: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
          updatedAt: '2026-12-12T12:00:00.000Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    // Sign in as Alice: guest progress MUST NOT auto-merge; explicit banner must appear
    mockAuthState.user = aliceUser;
    mockAuthState.idToken = 'token-uid-alice';
    const { rerender } = render(<App />);
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Guest Progress Import Option' })).toBeInTheDocument();
    });
    expect(migrateBodies).toHaveLength(0);

    // Click explicit opt-in import
    fireEvent.click(screen.getByRole('button', { name: 'Import Guest Progress' }));

    await waitFor(() => {
      expect(screen.getByText(/Imported 1 unranked guest room record/i)).toBeInTheDocument();
    });
    expect(migrateBodies).toHaveLength(1);
    expect(migrateBodies[0].guestSnapshotId).toMatch(/^gs_/);
    expect(migrateBodies[0].rooms).toEqual(['1']);

    // Switch to Bob: claimed guest snapshot is NOT offered again and never auto-imported
    mockAuthState.user = bobUser;
    mockAuthState.idToken = 'token-uid-bob';
    rerender(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Enter Campaign' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('region', { name: 'Guest Progress Import Option' })).not.toBeInTheDocument();
    expect(migrateBodies).toHaveLength(1);

    const bobStored = JSON.parse(
      window.localStorage.getItem('breachroom_progress_v2:user:uid-bob') || '{}'
    );
    expect(Object.keys(bobStored.completedRooms || {})).toEqual([]);
  });
});
