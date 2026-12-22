// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import {
  getAccountScopedStorageKeys,
  resetAccountSessionFenceForTests,
} from '../src/utils/accountSessionCleanup';
import { ReauthenticationError } from '../src/utils/accountDeletionClient';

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

function makeFirebaseUser(uid: string, email: string, token: string): User {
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
    getIdToken: vi.fn().mockResolvedValue(token),
    getIdTokenResult: vi.fn().mockResolvedValue({
      token,
      authTime: new Date().toISOString(),
      claims: { auth_time: Math.floor(Date.now() / 1000), email_verified: true },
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

  it('reauthenticates with Google and Password using Firebase SDK, returns fresh token, and maps errors cleanly', async () => {
    const userA = makeFirebaseUser('uid-reauth-a', 'alpha@breachroom.test', 'fresh-token-1');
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

    // Google reauth success -> force-refreshes token
    mockState.reauthenticateWithPopup.mockResolvedValueOnce({ user: userA });
    const gToken = await ctx.reauthenticateWithGoogle!();
    expect(gToken).toBe('fresh-token-1');
    expect(userA.getIdToken).toHaveBeenCalledWith(true);

    // Google popup closed -> ReauthenticationError('cancelled')
    mockState.reauthenticateWithPopup.mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' });
    await expect(ctx.reauthenticateWithGoogle!()).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'cancelled',
    });

    // Google popup blocked -> ReauthenticationError('popup_blocked')
    mockState.reauthenticateWithPopup.mockRejectedValueOnce({ code: 'auth/popup-blocked' });
    await expect(ctx.reauthenticateWithGoogle!()).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'popup_blocked',
    });

    // Password reauth success -> uses EmailAuthProvider.credential and force-refreshes token
    mockState.reauthenticateWithCredential.mockResolvedValueOnce({ user: userA });
    const pToken = await ctx.reauthenticateWithPassword!('CorrectHorseBatteryStaple!');
    expect(pToken).toBe('fresh-token-1');
    expect(mockState.credentialMock).toHaveBeenCalledWith(
      'alpha@breachroom.test',
      'CorrectHorseBatteryStaple!'
    );

    // Wrong password -> ReauthenticationError('invalid_credential')
    mockState.reauthenticateWithCredential.mockRejectedValueOnce({ code: 'auth/wrong-password' });
    await expect(ctx.reauthenticateWithPassword!('wrong')).rejects.toMatchObject({
      name: 'ReauthenticationError',
      code: 'invalid_credential',
    });
    expect(new ReauthenticationError('cancelled', 'x')).toBeInstanceOf(Error);
  });

  it('skips sign-out for stale deleted-account exit when Account B is now active, and reports local sign-out/cleanup failure separately without denying server deletion', async () => {
    const userA = makeFirebaseUser('uid-alpha-del', 'alpha@breachroom.test', 'tok-a');
    const userB = makeFirebaseUser('uid-bravo-keep', 'bravo@breachroom.test', 'tok-b');
    mockState.currentUser = userA;

    for (const key of getAccountScopedStorageKeys(userA.uid)) {
      localStorage.setItem(key, '{"a":1}');
    }
    for (const key of getAccountScopedStorageKeys(userB.uid)) {
      localStorage.setItem(key, '{"b":2}');
    }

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

    // Stale Account A deletion response MUST NOT sign out Account B or remove Account B's storage
    const staleResult = await ctx.completeDeletedAccountSignOut!(userA.uid, epochA);
    expect(staleResult.skippedStale).toBe(true);
    expect(mockState.signOut).not.toHaveBeenCalled();
    expect(ctx.user?.uid).toBe(userB.uid);
    for (const key of getAccountScopedStorageKeys(userB.uid)) {
      if (key.startsWith('breachroom_account_profile_v1:')) {
        expect(localStorage.getItem(key)).toContain(userB.uid);
      } else {
        expect(localStorage.getItem(key)).toBe('{"b":2}');
      }
    }

    // Now simulate deleting Account B where server confirmed 200, but local signOut fails unexpectedly
    const epochB = ctx.getAuthSessionEpoch!();
    mockState.signOut.mockRejectedValueOnce(new Error('IndexedDB signOut error'));
    const failLocalResult = await act(async () =>
      ctx.completeDeletedAccountSignOut!(userB.uid, epochB)
    );
    expect(failLocalResult.skippedStale).toBe(false);
    expect(failLocalResult.signOutOk).toBe(false);
    expect(failLocalResult.localCleanupOk).toBe(true);
    expect(failLocalResult.warning).toContain('permanently deleted on our servers');
    expect(ctx.user).toBeNull();
    for (const key of getAccountScopedStorageKeys(userB.uid)) {
      expect(localStorage.getItem(key)).toBeNull();
    }
  });
});
