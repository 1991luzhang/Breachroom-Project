// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  MINIMUM_AGE_REQUIREMENT,
} from '../shared/eligibility';
import {
  getAccountScopedStorageKeys,
  registerPendingSyncWarningProvider,
  resetAccountSessionFenceForTests,
} from '../src/utils/accountSessionCleanup';
import { writeGuestEligibilitySession } from '../src/utils/eligibilityTransport';
import { saveProgress } from '../src/utils/storage';
import { saveLocalTutorThread } from '../src/utils/tutorStorage';

const GUEST_ELIGIBILITY_KEY = 'breachroom_guest_eligibility_v1';

const firebaseAuthHarness = vi.hoisted(() => ({
  currentUser: null as User | null,
  listener: null as ((user: User | null) => void) | null,
  signOutMock: vi.fn(async () => {
    firebaseAuthHarness.currentUser = null;
    firebaseAuthHarness.listener?.(null);
  }),
  reloadMock: vi.fn(async () => {}),
}));

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  getAdditionalUserInfo: vi.fn(() => null),
  onAuthStateChanged: vi.fn((_auth: unknown, cb: (user: User | null) => void) => {
    firebaseAuthHarness.listener = cb;
    cb(firebaseAuthHarness.currentUser);
    return () => {
      if (firebaseAuthHarness.listener === cb) {
        firebaseAuthHarness.listener = null;
      }
    };
  }),
  reload: (...args: unknown[]) => firebaseAuthHarness.reloadMock(...(args as [])),
  sendEmailVerification: vi.fn(async () => {}),
  sendPasswordResetEmail: vi.fn(async () => {}),
  signInWithEmailAndPassword: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: (...args: unknown[]) => firebaseAuthHarness.signOutMock(...(args as [])),
  updateProfile: vi.fn(async () => {}),
}));

vi.mock('../src/utils/firebase', () => ({
  auth: {
    get currentUser() {
      return firebaseAuthHarness.currentUser;
    },
  },
  db: {},
  getFirebaseRuntimeIdentity: () => ({
    projectId: 'test-project',
    authDomain: 'test-project.firebaseapp.com',
    firestoreDatabaseId: '(default)',
  }),
  handleFirestoreError: vi.fn(),
  isFirestoreOfflineError: () => false,
  isFirestorePermissionError: () => false,
  OperationType: {
    GET: 'get',
    LIST: 'list',
    CREATE: 'create',
    UPDATE: 'update',
    WRITE: 'write',
    DELETE: 'delete',
  },
}));

vi.mock('../src/utils/firestoreSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/firestoreSync')>(
    '../src/utils/firestoreSync'
  );
  return {
    ...actual,
    loadAccountDisplayNameFromFirestore: vi.fn(async () => null),
    saveAccountDisplayNameToFirestore: vi.fn(async () => ({ persisted: true })),
    loadUserProgressFromFirestore: vi.fn(async () => null),
    syncUserProfileToFirestore: vi.fn(async () => {}),
    syncCampaignSummaryToFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
    syncRoomCompletionToFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
    loadTutorThreadFromFirestore: vi.fn(async () => ({ thread: null, messages: [] })),
    saveTutorTurnToFirestore: vi.fn(async () => {}),
  };
});

import App from '../src/App';
import { AuthProvider, useAuth } from '../src/contexts/AuthContext';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';

function makeMockUser(
  uid: string,
  email: string,
  displayName: string,
  options?: { tokenImpl?: (forceRefresh?: boolean) => Promise<string> }
): User {
  return {
    uid,
    email,
    displayName,
    emailVerified: true,
    providerData: [{ providerId: 'password', displayName, email, uid }],
    getIdToken: vi.fn(
      options?.tokenImpl ?? (async () => `token-${uid}`)
    ),
    getIdTokenResult: vi.fn(async () => ({
      claims: { email_verified: true },
    })),
  } as unknown as User;
}

function seedAccountALocalCaches(uid: string) {
  for (const key of getAccountScopedStorageKeys(uid)) {
    window.localStorage.setItem(key, JSON.stringify({ seededFor: uid, secret: `secret-${uid}` }));
  }
}

describe('Phase 1.7 UI Integration: AuthProvider + App Sign-Out Privacy & Race Guards', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetAccountSessionFenceForTests();
    firebaseAuthHarness.currentUser = null;
    firebaseAuthHarness.listener = null;
    firebaseAuthHarness.signOutMock = vi.fn(async () => {
      firebaseAuthHarness.currentUser = null;
      firebaseAuthHarness.listener?.(null);
    });
    firebaseAuthHarness.reloadMock = vi.fn(async () => {});

    // Pre-seed guest progress, guest eligibility token, global UI settings, and SDK key
    saveProgress(
      {
        playerId: 'guest-op',
        callsign: 'GuestSafe',
        completedRooms: {},
        unlockedAchievements: [],
        readIntelIds: ['intel-01'],
        muted: false,
      },
      null
    );
    window.localStorage.setItem(
      'breachroom_ui_settings_v1',
      JSON.stringify({ theme: 'light', muted: true })
    );
    window.localStorage.setItem('firebase:authUser:demo:[DEFAULT]', '{"uid":"sdk"}');
    writeGuestEligibilitySession({
      token: 'guest-elig-token-1234567890',
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: '2026-12-20T00:00:00.000Z',
      expiresAt: '2026-12-21T00:00:00.000Z',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetAccountSessionFenceForTests();
    vi.restoreAllMocks();
  });

  function installApiFetchMock(options?: {
    accountAProgressDelay?: Promise<Response>;
    tutorStreamAbortable?: {
      onStarted: () => void;
      onAborted: () => void;
    };
  }) {
    globalThis.fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const authHeader = new Headers(init?.headers).get('Authorization') || '';

      if (url.includes('/api/eligibility/status')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              eligible: true,
              requiresReacceptance: false,
              requiredTermsVersion: CURRENT_TERMS_VERSION,
              requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
              minimumAge: MINIMUM_AGE_REQUIREMENT,
              subjectType: authHeader ? 'authenticated' : 'guest',
              record: {
                termsVersion: CURRENT_TERMS_VERSION,
                privacyVersion: CURRENT_PRIVACY_VERSION,
                minimumAge: MINIMUM_AGE_REQUIREMENT,
                acceptedAt: '2026-12-20T00:00:00.000Z',
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url.endsWith('/api/account/progress')) {
        if (authHeader.includes('token-uid-a') && options?.accountAProgressDelay) {
          return options.accountAProgressDelay;
        }
        const uid = authHeader.includes('token-uid-b') ? 'uid-b' : 'uid-a';
        const callsign = uid === 'uid-b' ? 'BravoClean' : 'AlphaSaved';
        return Promise.resolve(
          new Response(
            JSON.stringify({
              progress: {
                uid,
                callsign,
                completedRooms:
                  uid === 'uid-a'
                    ? {
                        1: {
                          roomId: 1,
                          bestScore: 1200,
                          bestTimeSeconds: 30,
                          hintsUsed: 0,
                          attempts: 1,
                          evaluatedAttempts: 1,
                          outcome: 'solved',
                          firstAttemptSuccess: true,
                          forfeited: false,
                          completedAt: '2026-12-20T00:00:00.000Z',
                          verified: true,
                        },
                      }
                    : {},
                unlockedAchievements: [],
                readIntelIds: [],
                migratedLocalAt: null,
                updatedAt: '2026-12-20T00:00:00.000Z',
              },
              entitlement: {
                authenticated: true,
                emailVerified: true,
                tier: 'free',
                dailyLimit: 5,
                monthlyLimit: 30,
                dailyUsed: 0,
                monthlyUsed: 0,
                dailyRemaining: 5,
                monthlyRemaining: 30,
                unlimited: false,
              },
              leaderboardRank: null,
              totalRankedPlayers: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url.includes('/api/tutor/chat') && options?.tutorStreamAbortable) {
        options.tutorStreamAbortable.onStarted();
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const onAbort = () => {
            options.tutorStreamAbortable?.onAborted();
            reject(new DOMException('Aborted', 'AbortError'));
          };
          if (signal?.aborted) {
            onAbort();
          } else {
            signal?.addEventListener('abort', onAbort, { once: true });
          }
        });
      }

      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    });
  }

  it('clears all Account A caches on header Sign Out while preserving guest progress, global preferences, guest eligibility token, and Firebase SDK storage', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    installApiFetchMock();

    render(
      <UiSettingsProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Account profile: Alpha User' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    // All 10 Account A localStorage keys must be cleared
    for (const key of getAccountScopedStorageKeys('uid-a')) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }

    // Guest progress, guest eligibility token, global UI preferences, and SDK key remain intact
    expect(window.localStorage.getItem('breachroom_progress_v2:guest')).toContain('GuestSafe');
    expect(window.sessionStorage.getItem(GUEST_ELIGIBILITY_KEY)).toContain(
      'guest-elig-token-1234567890'
    );
    expect(JSON.parse(window.localStorage.getItem('breachroom_ui_settings_v1') || '{}')).toEqual({
      theme: 'light',
      muted: true,
    });
    expect(window.localStorage.getItem('firebase:authUser:demo:[DEFAULT]')).toBe('{"uid":"sdk"}');
  });

  it('warns honestly when unsynchronized changes exist on sign-out and never falsely reports them as saved', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    installApiFetchMock();

    const unregisterWarning = registerPendingSyncWarningProvider('mock-failed-sync', () => ({
      source: 'dynamic',
      detail: 'Dynamic Challenge cloud sync failed while offline.',
      failed: true,
    }));

    try {
      render(
        <UiSettingsProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </UiSettingsProvider>
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
      });

      // Clicking Sign out opens warning dialog instead of silently claiming work was saved
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

      const dialog = await screen.findByTestId('signout-unsynced-warning-dialog');
      expect(dialog).toHaveTextContent('Unsynchronized Changes Detected');
      expect(dialog).toHaveTextContent('Dynamic Challenge cloud sync failed while offline.');
      expect(dialog).toHaveTextContent('previously saved cloud progress will not be deleted');
      expect(dialog).not.toHaveTextContent(/successfully saved/i);

      // Cancel keeps user signed in
      fireEvent.click(screen.getByTestId('signout-warning-cancel-btn'));
      expect(screen.queryByTestId('signout-unsynced-warning-dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();

      // Confirm signs out and wipes local caches
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
      await screen.findByTestId('signout-unsynced-warning-dialog');
      fireEvent.click(screen.getByTestId('signout-warning-confirm-btn'));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
      });
      for (const key of getAccountScopedStorageKeys('uid-a')) {
        expect(window.localStorage.getItem(key)).toBeNull();
      }
    } finally {
      unregisterWarning();
    }
  });

  it('surfaces an error banner and still clears local account data when Firebase signOut fails', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    firebaseAuthHarness.signOutMock = vi.fn(async () => {
      throw new Error('Firebase Auth sign-out network error.');
    });
    installApiFetchMock();

    render(
      <UiSettingsProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    const errorBanner = await screen.findByTestId('signout-error-banner');
    expect(errorBanner).toHaveTextContent('Firebase Auth sign-out network error.');
    expect(screen.queryByRole('button', { name: 'Account profile: Alpha User' })).not.toBeInTheDocument();
    for (const key of getAccountScopedStorageKeys('uid-a')) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }
  });

  it('handles cross-tab sign-out events and fatal token revocation by immediately wiping outgoing user state and caches', async () => {
    let tokenShouldRevoke = false;
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User', {
      tokenImpl: async () => {
        if (tokenShouldRevoke) {
          throw { code: 'auth/id-token-revoked', message: 'Token revoked' };
        }
        return 'token-uid-a';
      },
    });
    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    installApiFetchMock();

    let capturedGetFreshToken: ((force?: boolean) => Promise<string | null>) | null = null;
    function TokenProbe() {
      const { getFreshToken } = useAuth();
      capturedGetFreshToken = getFreshToken;
      return null;
    }

    render(
      <UiSettingsProvider>
        <AuthProvider>
          <TokenProbe />
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    // 1. Cross-tab sign-out event clears Account A immediately
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'breachroom_auth_session_event_v1',
          newValue: JSON.stringify({
            type: 'sign_out',
            sourceTabId: 'sibling-tab-xyz',
            ts: Date.now(),
            nonce: 'n1',
          }),
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });
    for (const key of getAccountScopedStorageKeys('uid-a')) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }

    // 2. Sign back in, then trigger fatal token revocation -> automatic cleanup & sign-out
    seedAccountALocalCaches('uid-a');
    act(() => {
      firebaseAuthHarness.currentUser = userA;
      firebaseAuthHarness.listener?.(userA);
    });
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    tokenShouldRevoke = true;
    await act(async () => {
      const tok = await capturedGetFreshToken?.(true);
      expect(tok).toBeNull();
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });
    for (const key of getAccountScopedStorageKeys('uid-a')) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }
  });

  it('aborts an in-flight AI Assistant stream on sign-out and prevents closed-drawer or streamed messages from leaking', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    firebaseAuthHarness.currentUser = userA;
    let streamStarted = false;
    let streamAborted = false;
    installApiFetchMock({
      tutorStreamAbortable: {
        onStarted: () => {
          streamStarted = true;
        },
        onAborted: () => {
          streamAborted = true;
        },
      },
    });
    saveLocalTutorThread(
      'global:assistant',
      [
        {
          id: 'u-prev',
          role: 'user',
          text: 'Alpha confidential previous chat',
          createdAt: '2026-12-20T10:00:00.000Z',
          mode: 'active_learning',
        },
      ],
      'uid-a'
    );

    render(
      <UiSettingsProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    // Open AI Assistant drawer and verify Account A's thread loaded
    const aiTrigger = await screen.findByRole('button', { name: /AI Assistant/i });
    fireEvent.click(aiTrigger);
    await waitFor(() => {
      expect(screen.getByText('Alpha confidential previous chat')).toBeInTheDocument();
    });

    // Start an in-flight streaming question
    const composer = screen.getByLabelText(/Message AI Assistant/i);
    fireEvent.change(composer, { target: { value: 'Alpha secret streaming prompt' } });
    fireEvent.submit(composer.closest('form')!);

    await waitFor(() => {
      expect(streamStarted).toBe(true);
    });

    // Sign out while stream is still active
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    await waitFor(() => {
      expect(streamAborted).toBe(true);
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    // Account A's tutor storage must be completely wiped (not repopulated by abort handler)
    expect(window.localStorage.getItem('breachroom_tutor_threads_v1:uid-a')).toBeNull();

    // Re-open AI Assistant as Guest -> must NEVER display Account A's prompt or previous chat
    const guestAiTrigger = await screen.findByRole('button', { name: /AI Assistant/i });
    fireEvent.click(guestAiTrigger);
    await waitFor(() => {
      expect(screen.getByLabelText(/Message AI Assistant/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('Alpha confidential previous chat')).not.toBeInTheDocument();
    expect(screen.queryByText('Alpha secret streaming prompt')).not.toBeInTheDocument();
  });

  it('prevents stale Account A progress responses from repopulating caches or contaminating Account B on rapid switch', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    const userB = makeMockUser('uid-b', 'bravo@example.com', 'Bravo User');
    firebaseAuthHarness.currentUser = userA;

    let resolveAlpha!: (res: Response) => void;
    const delayedAlpha = new Promise<Response>((resolve) => {
      resolveAlpha = resolve;
    });
    installApiFetchMock({ accountAProgressDelay: delayedAlpha });

    render(
      <UiSettingsProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Alpha User' })).toBeInTheDocument();
    });

    // Rapid switch directly to Account B while Account A's progress fetch is still in flight
    act(() => {
      firebaseAuthHarness.currentUser = userB;
      firebaseAuthHarness.listener?.(userB);
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Account profile: Bravo User' })).toBeInTheDocument();
    });

    // Resolve Account A's stale response AFTER Account B is active
    await act(async () => {
      resolveAlpha(
        new Response(
          JSON.stringify({
            progress: {
              uid: 'uid-a',
              callsign: 'StaleAlphaLeak',
              completedRooms: {
                1: {
                  roomId: 1,
                  bestScore: 1400,
                  bestTimeSeconds: 20,
                  hintsUsed: 0,
                  attempts: 1,
                  evaluatedAttempts: 1,
                  outcome: 'solved',
                  firstAttemptSuccess: true,
                  forfeited: false,
                  completedAt: '2026-12-20T00:00:00.000Z',
                  verified: true,
                },
              },
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: '2026-12-20T00:00:00.000Z',
            },
            entitlement: {
              authenticated: true,
              emailVerified: true,
              tier: 'free',
              dailyLimit: 5,
              monthlyLimit: 30,
              dailyUsed: 0,
              monthlyUsed: 0,
              dailyRemaining: 5,
              monthlyRemaining: 30,
              unlimited: false,
            },
            leaderboardRank: null,
            totalRankedPlayers: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await Promise.resolve();
    });

    // Account A's local cache must remain cleared and Bravo's cache must not contain Alpha's data
    expect(window.localStorage.getItem('breachroom_progress_v2:user:uid-a')).toBeNull();
    expect(window.localStorage.getItem('breachroom_progress_v2:user:uid-b') || '').not.toContain(
      'StaleAlphaLeak'
    );
  });

  it('ignores delayed fatal token errors from Account A after switching to Account B, while still cleaning up genuine fatal errors for the active account', async () => {
    const pendingAlphaRejectors: Array<(err: unknown) => void> = [];
    let alphaRefreshHold = false;

    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User', {
      tokenImpl: async () => {
        if (alphaRefreshHold) {
          return new Promise<string>((_resolve, reject) => {
            pendingAlphaRejectors.push(reject);
          });
        }
        return 'token-uid-a';
      },
    });

    let bravoShouldRevoke = false;
    const userB = makeMockUser('uid-b', 'bravo@example.com', 'Bravo User', {
      tokenImpl: async () => {
        if (bravoShouldRevoke) {
          throw { code: 'auth/id-token-revoked', message: 'Bravo token revoked' };
        }
        return 'token-uid-b';
      },
    });

    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    installApiFetchMock();

    let capturedGetFreshToken: ((force?: boolean) => Promise<string | null>) | null = null;
    function TokenProbe() {
      const { getFreshToken } = useAuth();
      capturedGetFreshToken = getFreshToken;
      return null;
    }

    const broadcastEvents: string[] = [];
    const OriginalBroadcastChannel = globalThis.BroadcastChannel;
    class SpyBroadcastChannel {
      name: string;
      onmessage: ((ev: MessageEvent) => void) | null = null;
      constructor(name: string) {
        this.name = name;
      }
      postMessage(data: unknown) {
        broadcastEvents.push(JSON.stringify(data));
      }
      close() {}
    }
    globalThis.BroadcastChannel = SpyBroadcastChannel as unknown as typeof BroadcastChannel;

    try {
      render(
        <UiSettingsProvider>
          <AuthProvider>
            <TokenProbe />
            <App />
          </AuthProvider>
        </UiSettingsProvider>
      );

      // Wait until Account A's initial session + eligibility hydration have fully completed
      await screen.findByRole('button', { name: 'Account profile: Alpha User' });
      await screen.findByRole('button', { name: /AI Assistant/i });

      // 1. Start an asynchronous token refresh as Account A that stays pending
      alphaRefreshHold = true;
      const staleAlphaPromise = capturedGetFreshToken!(true);
      await waitFor(() => {
        expect(pendingAlphaRejectors.length).toBeGreaterThan(0);
      });

      // 2. Switch to Account B before Account A's token request completes
      act(() => {
        firebaseAuthHarness.currentUser = userB;
        firebaseAuthHarness.listener?.(userB);
      });

      await screen.findByRole('button', { name: 'Account profile: Bravo User' });
      await screen.findByRole('button', { name: /AI Assistant/i });

      // Seed all 10 browser cache keys for Account B and reset spy counters
      seedAccountALocalCaches('uid-b');
      firebaseAuthHarness.signOutMock.mockClear();
      broadcastEvents.length = 0;

      // 3. Reject Account A's delayed token request with a fatal authentication error
      let staleResult: string | null = 'unset';
      await act(async () => {
        for (const rejectFn of pendingAlphaRejectors.splice(0)) {
          rejectFn({
            code: 'auth/id-token-revoked',
            message: 'Delayed Account A token revocation',
          });
        }
        staleResult = await staleAlphaPromise;
      });
      expect(staleResult).toBeNull();

      // Account B must remain signed in, signOut must NOT be called, no cross-tab broadcast, and all 10 Account B caches remain intact
      expect(firebaseAuthHarness.signOutMock).not.toHaveBeenCalled();
      expect(broadcastEvents).toEqual([]);
      expect(screen.getByRole('button', { name: 'Account profile: Bravo User' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();
      for (const key of getAccountScopedStorageKeys('uid-b')) {
        expect(window.localStorage.getItem(key)).not.toBeNull();
      }

      // 4. Genuine fatal error for currently active Account B still triggers full cleanup & sign-out
      bravoShouldRevoke = true;
      let activeResult: string | null = 'unset';
      await act(async () => {
        activeResult = await capturedGetFreshToken!(true);
      });
      expect(activeResult).toBeNull();

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
      });
      expect(firebaseAuthHarness.signOutMock).toHaveBeenCalledTimes(1);
      expect(broadcastEvents.length).toBeGreaterThanOrEqual(1);
      for (const key of getAccountScopedStorageKeys('uid-b')) {
        expect(window.localStorage.getItem(key)).toBeNull();
      }
    } finally {
      globalThis.BroadcastChannel = OriginalBroadcastChannel;
    }
  });

  it('clears auth state, shows accurate cleanup failure feedback, and avoids crashes when window.localStorage throws SecurityError or removeItem throws', async () => {
    const userA = makeMockUser('uid-a', 'alpha@example.com', 'Alpha User');
    firebaseAuthHarness.currentUser = userA;
    seedAccountALocalCaches('uid-a');
    installApiFetchMock();

    const localStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

    const { unmount } = render(
      <UiSettingsProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
      </UiSettingsProvider>
    );

    // Wait until Account A's initial session + eligibility hydration have completed
    await screen.findByRole('button', { name: 'Account profile: Alpha User' });
    await screen.findByRole('button', { name: /AI Assistant/i });

    // Case A: Accessing window.localStorage itself throws SecurityError during sign-out
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });

    try {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

      const errorBanner = await screen.findByTestId('signout-error-banner');
      expect(errorBanner).toHaveTextContent(
        'Signed out, but some browser storage entries could not be cleared automatically.'
      );
      expect(firebaseAuthHarness.signOutMock).toHaveBeenCalledTimes(1);
      expect(
        screen.queryByRole('button', { name: 'Account profile: Alpha User' })
      ).not.toBeInTheDocument();
      // Application shell remains interactive (no crash or blank screen)
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Breachroom' })).toBeInTheDocument();
    } finally {
      if (localStorageDescriptor) {
        Object.defineProperty(window, 'localStorage', localStorageDescriptor);
      }
      unmount();
    }

    // Case B: Storage.prototype.removeItem throws an exception during sign-out (and .clear() is never called)
    resetAccountSessionFenceForTests();
    firebaseAuthHarness.currentUser = userA;
    firebaseAuthHarness.signOutMock.mockClear();
    seedAccountALocalCaches('uid-a');

    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Blocked removeItem', 'SecurityError');
    });

    try {
      render(
        <UiSettingsProvider>
          <AuthProvider>
            <App />
          </AuthProvider>
        </UiSettingsProvider>
      );

      await screen.findByRole('button', { name: 'Account profile: Alpha User' });
      await screen.findByRole('button', { name: /AI Assistant/i });

      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));

      const errorBanner = await screen.findByTestId('signout-error-banner');
      expect(errorBanner).toHaveTextContent(
        'Signed out, but some browser storage entries could not be cleared automatically.'
      );
      expect(firebaseAuthHarness.signOutMock).toHaveBeenCalledTimes(1);
      expect(clearSpy).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Breachroom' })).toBeInTheDocument();
    } finally {
      removeSpy.mockRestore();
      clearSpy.mockRestore();
    }
  });
});

