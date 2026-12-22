// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import {
  ANONYMIZED_GUEST_CLAIM_UID,
  getAccountScopedStorageKeys,
  GUEST_MIGRATION_CLAIMS_KEY,
  resetAccountSessionFenceForTests,
} from '../src/utils/accountSessionCleanup';
import {
  ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
  ReauthenticationError,
} from '../src/utils/accountDeletionClient';

const mockState = vi.hoisted(() => ({
  currentUser: null as User | null,
  authListeners: new Set<(user: User | null) => void>(),
  reauthenticateWithPopup: vi.fn(),
  reauthenticateWithCredential: vi.fn(),
  signOut: vi.fn(),
  reload: vi.fn(),
  credentialMock: vi.fn((email: string, password: string) => ({
    providerId: 'password',
    email,
    password,
  })),
}));

vi.mock('../src/utils/firebase', () => ({
  auth: {
    get currentUser() {
      return mockState.currentUser;
    },
  },
}));

vi.mock('../src/utils/firestoreSync', () => ({
  loadAccountDisplayNameFromFirestore: vi.fn().mockResolvedValue(null),
  saveAccountDisplayNameToFirestore: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('firebase/auth', () => {
  class MockGoogleAuthProvider {
    params: Record<string, string> = {};
    setCustomParameters(p: Record<string, string>) {
      this.params = p;
    }
  }
  return {
    GoogleAuthProvider: MockGoogleAuthProvider,
    EmailAuthProvider: {
      credential: mockState.credentialMock,
    },
    createUserWithEmailAndPassword: vi.fn(),
    getAdditionalUserInfo: vi.fn(),
    onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: User | null) => void) => {
      mockState.authListeners.add(cb);
      cb(mockState.currentUser);
      return () => {
        mockState.authListeners.delete(cb);
      };
    }),
    reauthenticateWithCredential: mockState.reauthenticateWithCredential,
    reauthenticateWithPopup: mockState.reauthenticateWithPopup,
    reload: mockState.reload,
    sendEmailVerification: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    signInWithPopup: vi.fn(),
    signOut: mockState.signOut,
    updateProfile: vi.fn(),
  };
});

import { AuthProvider, useAuth, type AuthContextValue } from '../src/contexts/AuthContext';

function buildMockJwt(uid: string, authTimeSec: number = Math.floor(Date.now() / 1000)): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      sub: uid,
      user_id: uid,
      auth_time: authTimeSec,
      email_verified: true,
    })
  ).toString('base64url');
  return `${header}.${payload}.mock-sig`;
}

function makeFirebaseUser(uid: string, email: string, token?: string): User {
  const resolvedToken = token ?? buildMockJwt(uid);
  return {
    uid,
    email,
    displayName: uid,
    emailVerified: true,
    providerData: [
      {
        providerId: 'password',
        uid: email,
        displayName: uid,
        email,
        phoneNumber: null,
        photoURL: null,
      },
    ],
    getIdToken: vi.fn().mockResolvedValue(resolvedToken),
    getIdTokenResult: vi.fn().mockResolvedValue({
      token: resolvedToken,
      authTime: new Date().toISOString(),
      claims: { sub: uid, user_id: uid, auth_time: Math.floor(Date.now() / 1000), email_verified: true },
    }),
  } as unknown as User;
}

describe('Phase 1.12 — AuthContext reauthentication & deleted-account exit safeguards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    resetAccountSessionFenceForTests();
    mockState.currentUser = null;
    mockState.authListeners.clear();
    mockState.reload.mockResolvedValue(undefined);
    mockState.signOut.mockImplementation(async () => {
      mockState.currentUser = null;
      for (const cb of mockState.authListeners) cb(null);
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    sessionStorage.clear();
    resetAccountSessionFenceForTests();
  });

  it('reauthenticates with Google and Password bound to the confirmed user, verifies JWT subject UID, and maps errors cleanly', async () => {
    const freshJwtA = buildMockJwt('uid-reauth-a');
    const userA = makeFirebaseUser('uid-reauth-a', 'alpha@breachroom.test', freshJwtA);
    mockState.currentUser = userA;

    let ctx!: AuthContextValue;
    function Probe() {
      ctx = useAuth();
      return null;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(ctx.user?.uid).toBe('uid-reauth-a');
    });

    const epochA = ctx.getAuthSessionEpoch!();

    // Google reauth success -> binds to userA and verifies token subject claim
    mockState.reauthenticateWithPopup.mockResolvedValueOnce({ user: userA });
    const gToken = await ctx.reauthenticateWithGoogle!({
      expectedUid: userA.uid,
      expectedEpoch: epochA,
      targetUser: userA,
    });
    expect(gToken).toBe(freshJwtA);
    expect(userA.getIdToken).toHaveBeenCalledWith(true);

    // Google popup closed -> ReauthenticationError('cancelled')
    mockState.reauthenticateWithPopup.mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' });
    await expect(
      ctx.reauthenticateWithGoogle!({
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'cancelled',
    });

    // Google popup blocked -> ReauthenticationError('popup_blocked')
    mockState.reauthenticateWithPopup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    await expect(
      ctx.reauthenticateWithGoogle!({
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'popup_blocked',
    });

    // Password reauth success -> uses EmailAuthProvider.credential on boundUser and verifies JWT subject
    mockState.reauthenticateWithCredential.mockResolvedValueOnce({ user: userA });
    const pToken = await ctx.reauthenticateWithPassword!('CorrectHorseBatteryStaple!', {
      expectedUid: userA.uid,
      expectedEpoch: epochA,
      targetUser: userA,
    });
    expect(pToken).toBe(freshJwtA);
    expect(mockState.credentialMock).toHaveBeenCalledWith(
      'alpha@breachroom.test',
      'CorrectHorseBatteryStaple!'
    );

    // Wrong password -> ReauthenticationError('invalid_credential')
    mockState.reauthenticateWithCredential.mockRejectedValueOnce({ code: 'auth/wrong-password' });
    await expect(
      ctx.reauthenticateWithPassword!('wrong', {
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'invalid_credential',
    });
    expect(new ReauthenticationError('cancelled', 'x')).toBeInstanceOf(Error);
  });

  it('rejects reauthentication when the acquired token belongs to another UID or the active account changes mid-reauthentication', async () => {
    const userA = makeFirebaseUser('uid-reauth-alpha', 'alpha@breachroom.test');
    const userB = makeFirebaseUser('uid-reauth-bravo', 'bravo@breachroom.test');
    mockState.currentUser = userA;

    let ctx!: AuthContextValue;
    function Probe() {
      ctx = useAuth();
      return null;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(ctx.user?.uid).toBe(userA.uid);
    });

    const epochA = ctx.getAuthSessionEpoch!();

    // 1) Mismatched JWT subject claim returned by getIdToken(true) after Google reauth -> rejected with account_changed
    mockState.reauthenticateWithPopup.mockResolvedValueOnce({ user: userA });
    (userA.getIdToken as ReturnType<typeof vi.fn>).mockResolvedValueOnce(buildMockJwt(userB.uid));

    await expect(
      ctx.reauthenticateWithGoogle!({
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    });

    // 2) Account switches from A to B while password reauthentication is awaiting Firebase response
    mockState.reauthenticateWithCredential.mockImplementationOnce(async () => {
      mockState.currentUser = userB;
      for (const cb of mockState.authListeners) cb(userB);
      return { user: userA };
    });

    await expect(
      ctx.reauthenticateWithPassword!('CorrectPass123!', {
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    });

    await waitFor(() => {
      expect(ctx.user?.uid).toBe(userB.uid);
    });

    // 3) Calling reauthentication still bound to Account A after Account B is active rejects before touching Firebase reauth
    mockState.reauthenticateWithPopup.mockClear();
    await expect(
      ctx.reauthenticateWithGoogle!({
        expectedUid: userA.uid,
        expectedEpoch: epochA,
        targetUser: userA,
      })
    ).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'account_changed',
    });
    expect(mockState.reauthenticateWithPopup).not.toHaveBeenCalled();
  });

  it('skips sign-out for stale deleted-account exit when Account B is now active while scrubbing Account A storage & migration ledger, and leaves ledger intact on normal sign-out', async () => {
    const userA = makeFirebaseUser('uid-alpha-del', 'alpha@breachroom.test');
    const userB = makeFirebaseUser('uid-bravo-keep', 'bravo@breachroom.test');
    mockState.currentUser = userA;

    for (const key of getAccountScopedStorageKeys(userA.uid)) {
      localStorage.setItem(key, '{"a":1}');
    }
    for (const key of getAccountScopedStorageKeys(userB.uid)) {
      localStorage.setItem(key, '{"b":2}');
    }
    localStorage.setItem(
      GUEST_MIGRATION_CLAIMS_KEY,
      JSON.stringify({
        snapshotId: 'gs_shared_ledger_1',
        claimedByUid: userA.uid,
        claimedAt: '2026-12-20T10:00:00.000Z',
        dismissedByUids: [userA.uid, userB.uid],
      })
    );

    let ctx!: AuthContextValue;
    function Probe() {
      ctx = useAuth();
      return null;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(ctx.user?.uid).toBe(userA.uid);
    });

    const epochA = ctx.getAuthSessionEpoch!();

    // Switch active session to Account B before stale deletion exit fires for Account A
    await act(async () => {
      mockState.currentUser = userB;
      for (const cb of mockState.authListeners) cb(userB);
    });

    await waitFor(() => {
      expect(ctx.user?.uid).toBe(userB.uid);
    });

    // Stale Account A deletion response MUST NOT sign out Account B or remove Account B's storage,
    // while still scrubbing deleted Account A from local caches and the migration ledger.
    const staleResult = await ctx.completeDeletedAccountSignOut!(userA.uid, epochA);
    expect(staleResult.skippedStale).toBe(true);
    expect(mockState.signOut).not.toHaveBeenCalled();
    expect(ctx.user?.uid).toBe(userB.uid);

    const ledgerAfterStaleDeleteA = JSON.parse(
      localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY) || '{}'
    );
    expect(ledgerAfterStaleDeleteA).toEqual({
      snapshotId: 'gs_shared_ledger_1',
      claimedByUid: ANONYMIZED_GUEST_CLAIM_UID,
      claimedAt: '2026-12-20T10:00:00.000Z',
      dismissedByUids: [userB.uid],
    });

    for (const key of getAccountScopedStorageKeys(userB.uid)) {
      if (key.startsWith('breachroom_account_profile_v1:')) {
        expect(localStorage.getItem(key)).toContain(userB.uid);
      } else {
        expect(localStorage.getItem(key)).toBe('{"b":2}');
      }
    }

    // Normal sign-out of Account B MUST NOT modify the guest migration ledger!
    await act(async () => {
      await ctx.signOutUser();
    });
    expect(ctx.user).toBeNull();
    const ledgerAfterNormalSignOut = JSON.parse(
      localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY) || '{}'
    );
    expect(ledgerAfterNormalSignOut).toEqual({
      snapshotId: 'gs_shared_ledger_1',
      claimedByUid: ANONYMIZED_GUEST_CLAIM_UID,
      claimedAt: '2026-12-20T10:00:00.000Z',
      dismissedByUids: [userB.uid],
    });
  });

  it('surfaces malformed migration ledger or local sign-out failures in completeDeletedAccountSignOut warning without crashing', async () => {
    const userB = makeFirebaseUser('uid-bravo-del', 'bravo@breachroom.test');
    mockState.currentUser = userB;
    localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, '{malformed-json');

    let ctx!: AuthContextValue;
    function Probe() {
      ctx = useAuth();
      return null;
    }

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(ctx.user?.uid).toBe(userB.uid);
    });

    const epochB = ctx.getAuthSessionEpoch!();
    const malformedResult = await act(async () =>
      ctx.completeDeletedAccountSignOut!(userB.uid, epochB)
    );
    expect(malformedResult.skippedStale).toBe(false);
    expect(malformedResult.signOutOk).toBe(true);
    expect(malformedResult.localCleanupOk).toBe(false);
    expect(malformedResult.warning).toContain(
      'some browser storage entries could not be cleared automatically'
    );
    expect(ctx.user).toBeNull();
  });
});
