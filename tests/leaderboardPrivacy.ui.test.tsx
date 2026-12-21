// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { LeaderboardView } from '../src/components/LeaderboardView';
import type { LeaderboardEntry, PlayerProgress } from '../src/types/game';

const authMockState = vi.hoisted(() => ({
  user: {
    uid: 'uid-alpha',
    email: 'alpha@breachroom.test',
    emailVerified: true,
    displayName: 'Alpha',
  } as {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
  } | null,
  token: 'token-alpha',
}));

const getFreshTokenStable = async () => (authMockState.user ? authMockState.token : null);

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    firebaseConfigured: true,
    user: authMockState.user,
    getFreshToken: getFreshTokenStable,
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    resendVerificationEmail: vi.fn(),
    reloadUser: vi.fn(),
    signOutUser: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

function makeProgress(overrides: Partial<PlayerProgress> = {}): PlayerProgress {
  return {
    playerId: 'uid_alpha',
    callsign: 'AlphaWolf',
    completedRooms: {
      1: {
        roomId: 1,
        bestScore: 1000,
        bestTimeSeconds: 20,
        hintsUsed: 0,
        attempts: 1,
        evaluatedAttempts: 1,
        outcome: 'solved',
        firstAttemptSuccess: true,
        forfeited: false,
        completedAt: '2026-12-12T10:00:00.000Z',
        verified: true,
      },
      2: {
        roomId: 2,
        bestScore: 1100,
        bestTimeSeconds: 25,
        hintsUsed: 0,
        attempts: 1,
        evaluatedAttempts: 1,
        outcome: 'solved',
        firstAttemptSuccess: true,
        forfeited: false,
        completedAt: '2026-12-12T10:05:00.000Z',
        verified: true,
      },
    },
    unlockedAchievements: ['first_breach'],
    readIntelIds: ['intel-01'],
    leaderboardHidden: false,
    muted: true,
    ...overrides,
  };
}


vi.mock('../src/utils/eligibility', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/eligibility')>('../src/utils/eligibility');
  return {
    ...actual,
    fetchEligibilityStatusFromServer: vi.fn(async () => ({
      eligible: true,
      confirmedAt: '2026-12-20T00:00:00.000Z',
      policyVersion: '2026-12-20-v1',
      requiredPolicyVersion: '2026-12-20-v1',
      scope: 'guest' as const,
    })),
  };
});

describe('Leaderboard Privacy Controls UI', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    authMockState.user = {
      uid: 'uid-alpha',
      email: 'alpha@breachroom.test',
      emailVerified: true,
      displayName: 'Alpha',
    };
    authMockState.token = 'token-alpha';
  });

  it('displays confirmation dialog near user entry, removes score while preserving private stats, and allows voluntary republishing', async () => {
    const entryAlpha: LeaderboardEntry = {
      uid: 'uid-alpha',
      callsign: 'AlphaWolf',
      score: 2100,
      roomsCleared: 2,
      hintsUsed: 0,
      achievementsUnlocked: 1,
      verified: true,
      updatedAt: '2026-12-12T10:05:00.000Z',
    };
    const entryBravo: LeaderboardEntry = {
      uid: 'uid-bravo',
      callsign: 'BravoFox',
      score: 1000,
      roomsCleared: 1,
      hintsUsed: 0,
      achievementsUnlocked: 1,
      verified: true,
      updatedAt: '2026-12-12T10:06:00.000Z',
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method || 'GET').toUpperCase();

      if (url === '/api/leaderboard' && method === 'GET') {
        return {
          ok: true,
          json: async () => ({
            entries: [entryAlpha, entryBravo],
            userRank: 1,
            totalRankedPlayers: 2,
            userWithdrawn: false,
            hasCallsign: true,
          }),
        } as Response;
      }

      if (url === '/api/leaderboard' && method === 'DELETE') {
        return {
          ok: true,
          json: async () => ({
            entries: [entryBravo],
            rank: null,
            totalRankedPlayers: 1,
            withdrawn: true,
            progress: {
              uid: 'uid-alpha',
              callsign: 'AlphaWolf',
              completedRooms: makeProgress().completedRooms,
              unlockedAchievements: ['first_breach'],
              readIntelIds: ['intel-01'],
              migratedLocalAt: null,
              leaderboardHidden: true,
              updatedAt: '2026-12-12T10:10:00.000Z',
            },
          }),
        } as Response;
      }

      if (url === '/api/leaderboard' && method === 'POST') {
        return {
          ok: true,
          json: async () => ({
            entries: [entryAlpha, entryBravo],
            rank: 1,
            totalRankedPlayers: 2,
            progress: {
              uid: 'uid-alpha',
              callsign: 'AlphaWolf',
              completedRooms: makeProgress().completedRooms,
              unlockedAchievements: ['first_breach'],
              readIntelIds: ['intel-01'],
              migratedLocalAt: null,
              leaderboardHidden: false,
              updatedAt: '2026-12-12T10:12:00.000Z',
            },
          }),
        } as Response;
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const onPrivacyChange = vi.fn();
    render(
      <LeaderboardView
        progress={makeProgress()}
        onUpdateCallsign={vi.fn()}
        onLeaderboardPrivacyChange={onPrivacyChange}
        onRequestSignIn={vi.fn()}
      />
    );

    // Wait for leaderboard entry & Remove My Score button
    const removeBtn = await screen.findByRole('button', { name: 'Remove My Score' });
    expect(screen.getByText('AlphaWolf')).toBeInTheDocument();
    expect(screen.getAllByText('#1').length).toBeGreaterThanOrEqual(2);

    // Open confirmation modal and verify exact prompt message
    fireEvent.click(removeBtn);
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(
      'Remove your score from the global leaderboard? Your campaign progress, completed rooms, and earned scores will be preserved. You can publish your score again at any time.'
    );

    // Cancel keeps entry intact
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByText('AlphaWolf')).toBeInTheDocument();

    // Confirm removal
    fireEvent.click(screen.getByRole('button', { name: 'Remove My Score' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Score' }));

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByText('Hidden')).toBeInTheDocument();
    });

    expect(onPrivacyChange).toHaveBeenCalledWith(true, 'AlphaWolf');
    // User Alpha removed, Bravo remains at #1, private verified summary preserved
    expect(screen.queryByText('AlphaWolf')).not.toBeInTheDocument();
    expect(screen.getByText('BravoFox')).toBeInTheDocument();
    expect(screen.getByText('2 / 10')).toBeInTheDocument();
    expect(screen.getByText('2,100')).toBeInTheDocument();

    // Privacy banner & Publish My Score button visible
    expect(
      screen.getByRole('region', { name: 'Leaderboard privacy status' })
    ).toBeInTheDocument();
    const publishBtn = screen.getByRole('button', { name: 'Publish My Score' });

    // Republish voluntarily
    fireEvent.click(publishBtn);
    await waitFor(() => {
      expect(screen.getByText('AlphaWolf')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Remove My Score' })).toBeInTheDocument();
    });
    expect(onPrivacyChange).toHaveBeenCalledWith(false, 'AlphaWolf');
  });

  it('resets open withdrawal modal and privacy state cleanly when switching authenticated accounts', async () => {
    const entryAlpha: LeaderboardEntry = {
      uid: 'uid-alpha',
      callsign: 'AlphaWolf',
      score: 2100,
      roomsCleared: 2,
      hintsUsed: 0,
      achievementsUnlocked: 1,
      verified: true,
      updatedAt: '2026-12-12T10:05:00.000Z',
    };
    const entryBravo: LeaderboardEntry = {
      uid: 'uid-bravo',
      callsign: 'BravoFox',
      score: 1000,
      roomsCleared: 1,
      hintsUsed: 0,
      achievementsUnlocked: 1,
      verified: true,
      updatedAt: '2026-12-12T10:06:00.000Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
        const isBravo = auth === 'Bearer token-bravo';
        return {
          ok: true,
          json: async () => ({
            entries: isBravo ? [entryBravo] : [entryAlpha, entryBravo],
            userRank: isBravo ? 1 : 1,
            totalRankedPlayers: isBravo ? 1 : 2,
            userWithdrawn: false,
            hasCallsign: true,
          }),
        } as Response;
      })
    );

    const { rerender } = render(
      <LeaderboardView
        progress={makeProgress()}
        onUpdateCallsign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Remove My Score' }));
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    // Switch active account to User B
    authMockState.user = {
      uid: 'uid-bravo',
      email: 'bravo@breachroom.test',
      emailVerified: true,
      displayName: 'Bravo',
    };
    authMockState.token = 'token-bravo';

    rerender(
      <LeaderboardView
        progress={makeProgress({ playerId: 'uid_bravo', callsign: 'BravoFox' })}
        onUpdateCallsign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByText('BravoFox')).toBeInTheDocument();
      expect(screen.queryByText('AlphaWolf')).not.toBeInTheDocument();
    });
  });

  it('removes Performance Profile across App navigation, Home copy, and CampaignModeView while preserving scorecards and Leaderboard', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.endsWith('/api/account/progress')) {
          return {
            ok: true,
            json: async () => ({
              progress: {
                uid: 'uid-alpha',
                callsign: 'AlphaWolf',
                completedRooms: makeProgress().completedRooms,
                unlockedAchievements: ['first_breach'],
                readIntelIds: ['intel-01'],
                migratedLocalAt: null,
                leaderboardHidden: false,
                updatedAt: '2026-12-12T10:05:00.000Z',
              },
              entitlement: {
                uid: 'uid-alpha',
                tier: 'free',
                status: 'active',
                source: 'default',
                features: {},
              },
              leaderboardRank: 1,
              totalRankedPlayers: 1,
            }),
          } as Response;
        }
        if (url.endsWith('/api/dynamic-challenges/stats')) {
          return {
            ok: true,
            json: async () => ({
              challengesAttempted: 0,
              challengesSolved: 0,
              totalPoints: 0,
              averageScorePercent: 0,
              updatedAt: '2026-12-12T10:05:00.000Z',
            }),
          } as Response;
        }
        if (url.startsWith('/api/leaderboard')) {
          return {
            ok: true,
            json: async () => ({
              entries: [],
              userRank: null,
              totalRankedPlayers: 0,
              userWithdrawn: false,
              hasCallsign: true,
            }),
          } as Response;
        }
        return { ok: true, json: async () => ({}) } as Response;
      })
    );

    render(<App />);

    expect(await screen.findByText(/Think Like a Defender\./i)).toBeInTheDocument();
    expect(screen.queryByText(/Performance Profile/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Enter Campaign/i }));

    expect(await screen.findByRole('region', { name: 'Campaign Mode Scorecard' })).toBeInTheDocument();
    expect(screen.getByText('2 / 10')).toBeInTheDocument();
    expect(screen.getByText('2,100')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Performance Profile/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Campaign Leaderboard/i })).toBeInTheDocument();
  });
});
