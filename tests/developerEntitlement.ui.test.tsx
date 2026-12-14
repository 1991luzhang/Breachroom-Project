// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { uid: 'dev-uid-1', email: 'dev.lead@breachroom.dev', displayName: 'Lead Dev' },
    loading: false,
    authAvailable: true,
    getFreshToken: vi.fn(async () => 'mock-firebase-token'),
    signInWithGoogle: vi.fn(),
    signInWithEmail: vi.fn(),
    signUpWithEmail: vi.fn(),
    signOut: vi.fn(),
  }),
}));

describe('DynamicChallengeWorkspace — Developer Unlimited Quota UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('displays Unlimited quota and unlocks all difficulties for verified developer accounts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'developer',
              status: 'active',
              unlimitedQuota: true,
              isDeveloper: true,
              dailyUsed: 0,
              dailyLimit: null,
              monthlyUsed: 0,
              monthlyLimit: null,
              allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
              currentPeriodEnd: null,
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
        };
      })
    );

    render(
      <DynamicChallengeWorkspace
        muted={false}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/DEVELOPER Quota:/i)).toBeTruthy();
      expect(screen.getByText('Unlimited')).toBeTruthy();
    });

    expect(screen.queryByText(/available today/i)).toBeNull();

    // Selecting Expert difficulty is unlocked and keeps Generate New Challenge enabled
    const expertBtn = screen.getByRole('button', { name: 'Expert' });
    fireEvent.click(expertBtn);
    const generateBtn = screen.getByRole('button', { name: /Generate New Challenge/i });
    expect((generateBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('preserves numeric daily quota display for standard free accounts', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'free',
              status: 'active',
              unlimitedQuota: false,
              isDeveloper: false,
              dailyUsed: 2,
              dailyLimit: 5,
              monthlyUsed: 7,
              monthlyLimit: 40,
              allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
              currentPeriodEnd: null,
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
        };
      })
    );

    render(
      <DynamicChallengeWorkspace
        muted={false}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/FREE Quota:\s*3 \/ 5 available today/i)).toBeTruthy();
    });
    expect(screen.queryByText('Unlimited')).toBeNull();
  });
});
