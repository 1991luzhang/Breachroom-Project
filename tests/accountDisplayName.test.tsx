// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type AuthStateListener = (user: User | null) => void;

const firebaseMocks = vi.hoisted(() => ({
  auth: { currentUser: null as User | null },
  listeners: new Set<AuthStateListener>(),
  reload: vi.fn<(user: User) => Promise<void>>(),
  updateProfile: vi.fn<(user: User, profile: { displayName?: string | null }) => Promise<void>>(),
  signInWithPopup: vi.fn(),
  getAdditionalUserInfo: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  sendEmailVerification: vi.fn(),
  signOut: vi.fn(),
  loadAccountDisplayNameFromFirestore: vi.fn(),
  saveAccountDisplayNameToFirestore: vi.fn(),
  syncUserProfileToFirestore: vi.fn(async (..._args: unknown[]) => {}),
  syncCampaignSummaryToFirestore: vi.fn(async (..._args: unknown[]) => {}),
  syncRoomCompletionToFirestore: vi.fn(async (..._args: unknown[]) => {}),
}));

vi.mock('firebase/auth', () => {
  class MockGoogleAuthProvider {}
  return {
    GoogleAuthProvider: MockGoogleAuthProvider,
    onAuthStateChanged: (_auth: unknown, cb: AuthStateListener) => {
      firebaseMocks.listeners.add(cb);
      return () => {
        firebaseMocks.listeners.delete(cb);
      };
    },
    reload: (user: User) => firebaseMocks.reload(user),
    updateProfile: (user: User, profile: { displayName?: string | null }) =>
      firebaseMocks.updateProfile(user, profile),
    signInWithPopup: (...args: unknown[]) => firebaseMocks.signInWithPopup(...args),
    getAdditionalUserInfo: (...args: unknown[]) => firebaseMocks.getAdditionalUserInfo(...args),
    signInWithEmailAndPassword: (...args: unknown[]) =>
      firebaseMocks.signInWithEmailAndPassword(...args),
    createUserWithEmailAndPassword: (...args: unknown[]) =>
      firebaseMocks.createUserWithEmailAndPassword(...args),
    sendEmailVerification: (...args: unknown[]) => firebaseMocks.sendEmailVerification(...args),
    signOut: (...args: unknown[]) => firebaseMocks.signOut(...args),
  };
});

vi.mock('../src/utils/firebase', () => ({
  auth: firebaseMocks.auth,
}));

vi.mock('../src/utils/firestoreSync', () => ({
  loadAccountDisplayNameFromFirestore: (user: User) =>
    firebaseMocks.loadAccountDisplayNameFromFirestore(user),
  saveAccountDisplayNameToFirestore: (
    user: User,
    record: { displayName: string; displayNameSource: 'provider' | 'custom' }
  ) => firebaseMocks.saveAccountDisplayNameToFirestore(user, record),
  syncUserProfileToFirestore: (...args: unknown[]) =>
    firebaseMocks.syncUserProfileToFirestore(...args),
  syncCampaignSummaryToFirestore: (...args: unknown[]) =>
    firebaseMocks.syncCampaignSummaryToFirestore(...args),
  syncRoomCompletionToFirestore: (...args: unknown[]) =>
    firebaseMocks.syncRoomCompletionToFirestore(...args),
  loadEligibilityFromFirestore: vi.fn(async () => null),
  saveEligibilityToFirestore: vi.fn(async () => {}),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    setMuted: vi.fn(),
    click: vi.fn(),
    error: vi.fn(),
    achievement: vi.fn(),
  },
}));

import App from '../src/App';
import { AuthProvider, useAuth } from '../src/contexts/AuthContext';
import {
  loadStoredAccountProfile,
  resolveAccountNavDisplayName,
  saveStoredAccountProfile,
  validateAccountDisplayName,
} from '../src/utils/accountProfile';

function makeMockUser(params: {
  uid: string;
  email: string;
  displayName: string | null;
  googleProviderName?: string | null;
  emailVerified?: boolean;
}): User {
  const providerData =
    params.googleProviderName !== undefined
      ? [{ providerId: 'google.com', displayName: params.googleProviderName }]
      : [];
  return {
    uid: params.uid,
    email: params.email,
    displayName: params.displayName,
    emailVerified: params.emailVerified ?? true,
    providerData,
    getIdToken: vi.fn(async () => `token-${params.uid}`),
  } as unknown as User;
}

function emitAuthState(nextUser: User | null) {
  firebaseMocks.auth.currentUser = nextUser;
  for (const listener of firebaseMocks.listeners) {
    listener(nextUser);
  }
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

function makeServerRoom(roomId: number, score: number) {
  return {
    roomId,
    bestScore: score,
    bestTimeSeconds: 38,
    hintsUsed: 0,
    attempts: 1,
    evaluatedAttempts: 1,
    outcome: 'solved' as const,
    firstAttemptSuccess: true,
    forfeited: false,
    completedAt: '2026-12-13T10:00:00.000Z',
    verified: true,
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

describe('Account Display Name Synchronization, Editing & UID Isolation', () => {
  const originalFetch = globalThis.fetch;
  let firestoreDisplayNames: Record<
    string,
    { displayName: string; displayNameSource: 'provider' | 'custom' }
  >;

  beforeEach(() => {
    window.localStorage.clear();
    firebaseMocks.auth.currentUser = null;
    firebaseMocks.listeners.clear();
    firestoreDisplayNames = {};

    firebaseMocks.reload.mockImplementation(async () => {});
    firebaseMocks.updateProfile.mockImplementation(async (user, profile) => {
      if (profile.displayName !== undefined) {
        (user as { displayName: string | null }).displayName = profile.displayName;
      }
    });
    firebaseMocks.signOut.mockImplementation(async () => {
      emitAuthState(null);
    });
    firebaseMocks.loadAccountDisplayNameFromFirestore.mockImplementation(async (user: User) => {
      return firestoreDisplayNames[user.uid] ?? null;
    });
    firebaseMocks.saveAccountDisplayNameToFirestore.mockImplementation(
      async (
        user: User,
        record: { displayName: string; displayNameSource: 'provider' | 'custom' }
      ) => {
        firestoreDisplayNames[user.uid] = { ...record };
      }
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.clearAllMocks();
  });

  it('validates display names and never inherits stored profiles across different UIDs', () => {
    expect(validateAccountDisplayName('A').valid).toBe(false);
    expect(validateAccountDisplayName('   ').valid).toBe(false);
    expect(validateAccountDisplayName('A'.repeat(41)).valid).toBe(false);
    expect(validateAccountDisplayName('  Maya   Lin  ')).toEqual({
      valid: true,
      value: 'Maya Lin',
    });

    saveStoredAccountProfile('uid-alice', 'Alice Custom', 'custom');
    expect(loadStoredAccountProfile('uid-alice')?.displayName).toBe('Alice Custom');
    expect(loadStoredAccountProfile('uid-bob')).toBeNull();

    // Tampered storage entry whose uid does not match requested key is rejected
    window.localStorage.setItem(
      'breachroom_account_profile_v1:user:uid-bob',
      JSON.stringify({
        uid: 'uid-alice',
        displayName: 'Leaked Name',
        displayNameSource: 'custom',
        updatedAt: '2026-12-13T12:00:00.000Z',
      })
    );
    expect(loadStoredAccountProfile('uid-bob')).toBeNull();

    expect(
      resolveAccountNavDisplayName({
        accountDisplayName: null,
        user: makeMockUser({ uid: 'uid-x', email: 'jordan@example.com', displayName: null }),
      })
    ).toBe('jordan');
  });

  it('refreshes user profile on login via reload() and syncs updated Google profile names immediately', async () => {
    const aliceUser = makeMockUser({
      uid: 'uid-alice',
      email: 'alice@example.com',
      displayName: 'Old Google Name',
      googleProviderName: 'Old Google Name',
    });

    // Simulate reload() pulling a renamed Google profile from Firebase Auth
    firebaseMocks.reload.mockImplementation(async (u: User) => {
      (u as { displayName: string | null }).displayName = 'New Google Name';
      (u as { providerData: Array<{ providerId: string; displayName: string }> }).providerData = [
        { providerId: 'google.com', displayName: 'New Google Name' },
      ];
    });

    function Probe() {
      const { accountDisplayName, displayNameSource, providerDisplayName } = useAuth();
      return (
        <div>
          <span data-testid="nav-name">{accountDisplayName ?? 'none'}</span>
          <span data-testid="name-source">{displayNameSource ?? 'none'}</span>
          <span data-testid="provider-name">{providerDisplayName ?? 'none'}</span>
        </div>
      );
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    act(() => {
      emitAuthState(aliceUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('nav-name')).toHaveTextContent('New Google Name');
      expect(screen.getByTestId('provider-name')).toHaveTextContent('New Google Name');
      expect(screen.getByTestId('name-source')).toHaveTextContent('provider');
    });

    expect(firebaseMocks.reload).toHaveBeenCalledWith(aliceUser);
    expect(firestoreDisplayNames['uid-alice']).toEqual({
      displayName: 'New Google Name',
      displayNameSource: 'provider',
    });
  });

  it('captures updated Google profile name from OAuth signInWithGoogle even if user.displayName is stale', async () => {
    const googleUser = makeMockUser({
      uid: 'uid-google',
      email: 'sam@example.com',
      displayName: 'Stale Top-Level Name',
      googleProviderName: 'Stale Top-Level Name',
    });

    firebaseMocks.signInWithPopup.mockResolvedValue({ user: googleUser });
    firebaseMocks.getAdditionalUserInfo.mockReturnValue({
      profile: { name: 'Updated Google Profile' },
    });

    function SignInProbe() {
      const { accountDisplayName, signInWithGoogle } = useAuth();
      return (
        <div>
          <span data-testid="google-name">{accountDisplayName ?? 'none'}</span>
          <button type="button" onClick={() => void signInWithGoogle()}>
            Google Login
          </button>
        </div>
      );
    }

    render(
      <AuthProvider>
        <SignInProbe />
      </AuthProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Google Login' }));

    await waitFor(() => {
      expect(screen.getByTestId('google-name')).toHaveTextContent('Updated Google Profile');
    });

    expect(firebaseMocks.reload).toHaveBeenCalledWith(googleUser);
    expect(firebaseMocks.updateProfile).toHaveBeenCalledWith(googleUser, {
      displayName: 'Updated Google Profile',
    });
    expect(firestoreDisplayNames['uid-google']).toEqual({
      displayName: 'Updated Google Profile',
      displayNameSource: 'provider',
    });
  });

  it('separates account display name from Campaign callsign, supports editing and reset, preserves existing progress, and isolates across account switches', async () => {
    const aliceUser = makeMockUser({
      uid: 'uid-alice',
      email: 'alice@example.com',
      displayName: 'Alice Chen',
      googleProviderName: 'Alice Chen',
    });
    const bobUser = makeMockUser({
      uid: 'uid-bob',
      email: 'bob@example.com',
      displayName: 'Bob Patel',
      googleProviderName: 'Bob Patel',
    });

    const serverProgressByUid: Record<string, unknown> = {
      'uid-alice': {
        progress: {
          uid: 'uid-alice',
          callsign: 'ShadowPacket',
          completedRooms: {
            1: makeServerRoom(1, 1000),
            2: makeServerRoom(2, 1150),
          },
          unlockedAchievements: ['first_breach', 'packet_surgeon'],
          readIntelIds: ['intel-01'],
          migratedLocalAt: null,
          updatedAt: '2026-12-13T12:00:00.000Z',
        },
        entitlement: mockEntitlement,
        leaderboardRank: 1,
        totalRankedPlayers: 4,
      },
      'uid-bob': {
        progress: {
          uid: 'uid-bob',
          callsign: 'BlueTeamBob',
          completedRooms: {
            1: makeServerRoom(1, 900),
          },
          unlockedAchievements: ['first_breach'],
          readIntelIds: [],
          migratedLocalAt: null,
          updatedAt: '2026-12-13T12:00:00.000Z',
        },
        entitlement: mockEntitlement,
        leaderboardRank: 2,
        totalRankedPlayers: 4,
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const token = new Headers(init?.headers).get('Authorization')?.replace(/^Bearer\s+/i, '') || '';
      const uid = token.replace(/^token-/, '');

      if (url.endsWith('/api/account/progress')) {
        return new Response(JSON.stringify(serverProgressByUid[uid]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: uid === 'uid-alice' ? 5 : 1,
            challengesSolved: uid === 'uid-alice' ? 4 : 1,
            totalPoints: uid === 'uid-alice' ? 3600 : 800,
            averageScorePercent: uid === 'uid-alice' ? 88 : 80,
            updatedAt: '2026-12-13T12:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    // 1. Alice signs in — top nav displays Google display name ("Alice Chen"), NOT Campaign callsign ("ShadowPacket")
    act(() => {
      emitAuthState(aliceUser);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alice Chen' })).toBeInTheDocument();
    });
    expect(screen.queryByText('ShadowPacket')).not.toBeInTheDocument();

    // 2. Open Account Profile modal: verify Campaign callsign is shown separately & edit Account Display Name
    fireEvent.click(screen.getByRole('button', { name: 'Account profile: Alice Chen' }));
    const dialog = await screen.findByRole('dialog', { name: 'Account Profile' });
    await waitFor(() => {
      expect(within(dialog).getByText('ShadowPacket')).toBeInTheDocument();
    });

    const input = within(dialog).getByLabelText('Account Display Name') as HTMLInputElement;
    expect(input.value).toBe('Alice Chen');
    fireEvent.change(input, { target: { value: 'Alice IR Lead' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Display Name' }));

    await waitFor(() => {
      expect(within(dialog).getByText('Account display name updated.')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Account profile: Alice IR Lead' })
      ).toBeInTheDocument();
    });

    // Persisted strictly by Alice's Firebase UID without touching Campaign callsign/rooms/achievements
    expect(firestoreDisplayNames['uid-alice']).toEqual({
      displayName: 'Alice IR Lead',
      displayNameSource: 'custom',
    });
    expect(loadStoredAccountProfile('uid-alice')?.displayName).toBe('Alice IR Lead');
    expect(loadStoredAccountProfile('uid-bob')).toBeNull();

    const aliceCampaignStored = JSON.parse(
      window.localStorage.getItem('breachroom_progress_v2:user:uid-alice') || '{}'
    );
    expect(aliceCampaignStored.callsign).toBe('ShadowPacket');
    expect(Object.keys(aliceCampaignStored.completedRooms || {})).toEqual(['1', '2']);
    expect(aliceCampaignStored.unlockedAchievements).toEqual(
      expect.arrayContaining(['first_breach', 'packet_surgeon'])
    );

    // 3. Switch to Bob — modal closes, header immediately displays Bob Patel (never Alice IR Lead or BlueTeamBob)
    act(() => {
      emitAuthState(bobUser);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Bob Patel' })).toBeInTheDocument();
    });
    expect(screen.queryByRole('dialog', { name: 'Account Profile' })).not.toBeInTheDocument();
    expect(screen.queryByText('Alice IR Lead')).not.toBeInTheDocument();
    expect(screen.queryByText('ShadowPacket')).not.toBeInTheDocument();
    expect(firestoreDisplayNames['uid-bob']).toEqual({
      displayName: 'Bob Patel',
      displayNameSource: 'provider',
    });

    // 4. Switch back to Alice — Alice's custom display name & Campaign data are intact; reset back to Google profile name
    act(() => {
      emitAuthState(aliceUser);
    });

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Account profile: Alice IR Lead' })
      ).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Account profile: Alice IR Lead' }));
    const aliceDialogAgain = screen.getByRole('dialog', { name: 'Account Profile' });
    fireEvent.click(within(aliceDialogAgain).getByRole('button', { name: 'Use Profile Name' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alice Chen' })).toBeInTheDocument();
    });
    expect(firestoreDisplayNames['uid-alice']).toEqual({
      displayName: 'Alice Chen',
      displayNameSource: 'provider',
    });

    // 5. Sign out — header switches to Sign In, Alice's data stays safely cached under uid-alice only
    fireEvent.click(within(aliceDialogAgain).getByRole('button', { name: 'Sign Out' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });
    expect(screen.queryByText('Alice Chen')).not.toBeInTheDocument();
    expect(screen.queryByText('Bob Patel')).not.toBeInTheDocument();
  });

  it('ignores delayed Firestore profile responses from Account A after rapidly switching to Account B', async () => {
    const aliceUser = makeMockUser({
      uid: 'uid-alice',
      email: 'alice@example.com',
      displayName: 'Alice Provider',
      googleProviderName: 'Alice Provider',
    });
    const bobUser = makeMockUser({
      uid: 'uid-bob',
      email: 'bob@example.com',
      displayName: 'Bob Provider',
      googleProviderName: 'Bob Provider',
    });

    let resolveAliceProfile!: (
      val: { displayName: string; displayNameSource: 'provider' | 'custom' } | null
    ) => void;
    const delayedAliceProfile = new Promise<{
      displayName: string;
      displayNameSource: 'provider' | 'custom';
    } | null>((resolve) => {
      resolveAliceProfile = resolve;
    });

    firebaseMocks.loadAccountDisplayNameFromFirestore.mockImplementation(async (user: User) => {
      if (user.uid === 'uid-alice') {
        return delayedAliceProfile;
      }
      return { displayName: 'Bob Custom', displayNameSource: 'custom' };
    });

    function Probe() {
      const { user, accountDisplayName } = useAuth();
      return (
        <div>
          <span data-testid="active-uid">{user?.uid ?? 'guest'}</span>
          <span data-testid="active-name">{accountDisplayName ?? 'none'}</span>
        </div>
      );
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    act(() => {
      emitAuthState(aliceUser);
    });

    // Rapidly switch to Bob while Alice's Firestore profile read is still pending
    act(() => {
      emitAuthState(bobUser);
    });

    await waitFor(() => {
      expect(screen.getByTestId('active-uid')).toHaveTextContent('uid-bob');
      expect(screen.getByTestId('active-name')).toHaveTextContent('Bob Custom');
    });

    // Now Alice's delayed custom display name resolves late — MUST NOT contaminate Bob
    await act(async () => {
      resolveAliceProfile({ displayName: 'Alice Delayed Leak', displayNameSource: 'custom' });
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(screen.getByTestId('active-uid')).toHaveTextContent('uid-bob');
    expect(screen.getByTestId('active-name')).toHaveTextContent('Bob Custom');
    expect(loadStoredAccountProfile('uid-bob')?.displayName).toBe('Bob Custom');
  });
});
