import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAdditionalUserInfo,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  extractGoogleProviderName,
  extractProviderDisplayName,
  loadStoredAccountProfile,
  normalizeProviderDisplayName,
  saveStoredAccountProfile,
  validateAccountDisplayName,
  type AccountDisplayNameSource,
} from '../utils/accountProfile';
import { auth } from '../utils/firebase';
import {
  loadAccountDisplayNameFromFirestore,
  saveAccountDisplayNameToFirestore,
} from '../utils/firestoreSync';
import {
  beginAuthenticatedSession,
  beginSignOutCleanup,
  cleanupAccountBrowserStorage,
  isFatalAuthSessionError,
  isUidStorageWriteAllowed,
  scrubDeletedUidFromGuestMigrationLedger,
  subscribeCrossTabSignOut,
  type AccountSignOutReason,
} from '../utils/accountSessionCleanup';
import {
  ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
  doesFirebaseTokenMatchUid,
  ReauthenticationError,
  type BoundReauthOptions,
  type DeletedAccountExitResult,
} from '../utils/accountDeletionClient';

export interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  idToken: string | null;
  accountDisplayName?: string | null;
  displayNameSource?: AccountDisplayNameSource;
  providerDisplayName?: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string) => Promise<void>;
  requestPasswordReset?: (email: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  getFreshToken: (forceRefresh?: boolean) => Promise<string | null>;
  getAuthSessionEpoch?: () => number;
  reauthenticateWithGoogle?: (options?: BoundReauthOptions) => Promise<string>;
  reauthenticateWithPassword?: (
    password: string,
    options?: BoundReauthOptions
  ) => Promise<string>;
  completeDeletedAccountSignOut?: (
    deletedUid: string,
    expectedEpoch?: number
  ) => Promise<DeletedAccountExitResult>;
  updateAccountDisplayName?: (nextDisplayName: string) => Promise<string>;
  resetAccountDisplayNameToProvider?: () => Promise<string>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function mapFirebaseAuthError(err: unknown): Error {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return new Error('Sign-in popup was closed before completing.');
    case 'auth/operation-not-allowed':
      return new Error(
        'Email/Password sign-in is not enabled in Firebase Console yet. Use Google Sign-In or enable Email/Password under Authentication > Sign-in method.'
      );
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return new Error('Invalid email or password.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Try signing in instead.');
    case 'auth/weak-password':
      return new Error('Choose a stronger password (at least 6 characters).');
    case 'auth/too-many-requests':
      return new Error('Too many authentication attempts. Please wait a moment and try again.');
    default:
      return err instanceof Error ? err : new Error('Authentication failed.');
  }
}

const PASSWORD_RESET_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Maps Firebase password reset errors without ever exposing whether an email is registered.
 * Returns null for `auth/user-not-found` so callers treat unregistered emails identically to success.
 */
function mapPasswordResetError(err: unknown): Error | null {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/user-not-found':
      return null;
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return new Error('Enter a valid email address.');
    case 'auth/too-many-requests':
      return new Error('Too many password reset requests. Please wait a moment and try again.');
    case 'auth/network-request-failed':
      return new Error('Network error while sending the reset link. Check your connection and try again.');
    case 'auth/operation-not-allowed':
      return new Error('Password reset is not currently enabled for this authentication configuration.');
    default: {
      const msg = err instanceof Error ? err.message : '';
      if (/network|failed to fetch|offline/i.test(msg)) {
        return new Error('Network error while sending the reset link. Check your connection and try again.');
      }
      return new Error('Unable to send a password reset link right now. Please try again.');
    }
  }
}

interface ScopedAccountProfile {
  uid: string;
  displayName: string | null;
  source: AccountDisplayNameSource;
  providerDisplayName: string | null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [accountProfile, setAccountProfile] = useState<ScopedAccountProfile | null>(null);

  const authEpochRef = useRef(0);
  const profileOpRef = useRef(0);
  const activeMountedRef = useRef(true);
  const lastAuthenticatedUidRef = useRef<string | null>(null);

  useEffect(() => {
    activeMountedRef.current = true;
    return () => {
      activeMountedRef.current = false;
    };
  }, []);

  const isEpochCurrent = useCallback((epoch: number, expectedUid?: string): boolean => {
    if (!activeMountedRef.current || authEpochRef.current !== epoch) return false;
    if (expectedUid) {
      if (!isUidStorageWriteAllowed(expectedUid)) return false;
      if (auth.currentUser && auth.currentUser.uid !== expectedUid) return false;
    }
    return true;
  }, []);

  const clearAccountProfileState = useCallback(() => {
    setAccountProfile(null);
  }, []);

  const performLocalSessionExit = useCallback(
    (
      outgoingUid: string | null | undefined,
      reason: AccountSignOutReason,
      options?: { nextUid?: string | null; broadcast?: boolean }
    ) => {
      const resolvedOutgoingUid =
        (typeof outgoingUid === 'string' && outgoingUid.trim() ? outgoingUid.trim() : null) ??
        lastAuthenticatedUidRef.current;
      if (!options?.nextUid) {
        lastAuthenticatedUidRef.current = null;
      }
      const cleanup = beginSignOutCleanup(resolvedOutgoingUid, {
        reason,
        nextUid: options?.nextUid ?? null,
        broadcast: options?.broadcast,
      });
      if (!options?.nextUid) {
        setUser(null);
        setIdToken(null);
        clearAccountProfileState();
      }
      return cleanup;
    },
    [clearAccountProfileState]
  );

  /**
   * Refreshes the authenticated Firebase user profile (reload), resolves UID-scoped
   * display name from Firestore + Firebase Auth / Google provider without inheriting
   * any data from another account, and persists provider updates when not overridden.
   */
  const syncAuthenticatedUserSession = useCallback(
    async (
      targetUser: User,
      epoch: number,
      options?: { oauthProfileName?: unknown; forceTokenRefresh?: boolean }
    ): Promise<void> => {
      const targetUid = targetUser.uid;
      const previousUid = lastAuthenticatedUidRef.current;
      if (previousUid && previousUid !== targetUid) {
        performLocalSessionExit(previousUid, 'account_switch', {
          nextUid: targetUid,
          broadcast: false,
        });
      }
      lastAuthenticatedUidRef.current = targetUid;
      beginAuthenticatedSession(targetUid);

      // Immediately isolate in-memory profile state to this UID (never retain previous account's name)
      const localCached = loadStoredAccountProfile(targetUid);
      const initialGoogleName = extractGoogleProviderName(targetUser, options?.oauthProfileName);
      const initialProviderName =
        initialGoogleName ?? extractProviderDisplayName(targetUser, options?.oauthProfileName);
      const provisionalName =
        localCached?.displayNameSource === 'custom'
          ? localCached.displayName
          : initialProviderName ?? localCached?.displayName ?? null;
      const provisionalSource: AccountDisplayNameSource =
        localCached?.displayNameSource === 'custom' ? 'custom' : 'provider';

      setUser(targetUser);
      setAccountProfile({
        uid: targetUid,
        displayName: provisionalName,
        source: provisionalSource,
        providerDisplayName: initialProviderName,
      });

      // 1. Refresh Firebase Auth user profile to pull latest Google/Auth profile updates
      try {
        await reload(targetUser);
      } catch {
        // Offline or transient network error — fall back cleanly to current auth user snapshot
      }
      if (!isEpochCurrent(epoch, targetUid)) return;

      const activeUser =
        auth.currentUser && auth.currentUser.uid === targetUid ? auth.currentUser : targetUser;

      let token: string;
      try {
        let shouldForceRefresh = Boolean(options?.forceTokenRefresh);
        if (!shouldForceRefresh && activeUser.emailVerified && typeof activeUser.getIdTokenResult === 'function') {
          try {
            const cachedResult = await activeUser.getIdTokenResult(false);
            if (cachedResult?.claims?.email_verified !== true) {
              // User verified email after the cached JWT was issued; force-refresh so Firestore receives email_verified=true
              shouldForceRefresh = true;
            }
          } catch {
            // Fall through to standard getIdToken
          }
        }
        token = await activeUser.getIdToken(shouldForceRefresh);
      } catch (tokenErr) {
        if (!isEpochCurrent(epoch)) return;
        performLocalSessionExit(
          targetUid,
          isFatalAuthSessionError(tokenErr) ? 'auth_expired' : 'auth_state_cleared',
          { broadcast: isFatalAuthSessionError(tokenErr) }
        );
        if (isFatalAuthSessionError(tokenErr)) {
          await signOut(auth).catch(() => {});
          cleanupAccountBrowserStorage(targetUid);
        }
        setAuthReady(true);
        return;
      }
      if (!isEpochCurrent(epoch, targetUid)) return;

      const freshGoogleName = extractGoogleProviderName(activeUser, options?.oauthProfileName);
      const freshProviderName =
        freshGoogleName ?? extractProviderDisplayName(activeUser, options?.oauthProfileName);

      setUser(activeUser);
      setIdToken(token);
      setAccountProfile((prev) => ({
        uid: targetUid,
        displayName:
          provisionalSource !== 'custom' && freshProviderName
            ? freshProviderName
            : prev?.uid === targetUid
              ? prev.displayName
              : provisionalName,
        source: prev?.uid === targetUid ? prev.source : provisionalSource,
        providerDisplayName: freshProviderName,
      }));
      setAuthReady(true);

      // 2. Load UID-scoped persisted account display name from Firestore
      const firestoreRecord = await loadAccountDisplayNameFromFirestore(activeUser);
      if (!isEpochCurrent(epoch, targetUid)) return;

      let resolvedName: string | null = null;
      let resolvedSource: AccountDisplayNameSource = 'provider';

      if (firestoreRecord?.displayNameSource === 'custom' && firestoreRecord.displayName) {
        resolvedName = firestoreRecord.displayName;
        resolvedSource = 'custom';
      } else if (!firestoreRecord && localCached?.displayNameSource === 'custom') {
        resolvedName = localCached.displayName;
        resolvedSource = 'custom';
      } else {
        resolvedName =
          freshProviderName ??
          firestoreRecord?.displayName ??
          localCached?.displayName ??
          null;
        resolvedSource = 'provider';
      }

      setAccountProfile({
        uid: targetUid,
        displayName: resolvedName,
        source: resolvedSource,
        providerDisplayName: freshProviderName,
      });

      if (resolvedName) {
        saveStoredAccountProfile(targetUid, resolvedName, resolvedSource);

        // Keep Firebase Auth user.displayName aligned with fresh Google name or custom display name
        const currentAuthName = normalizeProviderDisplayName(activeUser.displayName);
        if (
          (resolvedSource === 'custom' && currentAuthName !== resolvedName) ||
          (resolvedSource === 'provider' && freshGoogleName && currentAuthName !== freshGoogleName)
        ) {
          const authSyncTarget =
            resolvedSource === 'custom' ? resolvedName : freshGoogleName ?? resolvedName;
          await updateProfile(activeUser, { displayName: authSyncTarget }).catch(() => {});
          if (!isEpochCurrent(epoch, targetUid)) return;
        }

        // Persist UID-scoped display name to Firestore (skips no-op writes internally)
        if (activeUser.emailVerified) {
          await saveAccountDisplayNameToFirestore(activeUser, {
            displayName: resolvedName,
            displayNameSource: resolvedSource,
          }).catch(() => {});
        }
      }
    },
    [isEpochCurrent, performLocalSessionExit]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      const currentEpoch = ++authEpochRef.current;
      profileOpRef.current += 1;
      const previousUid = lastAuthenticatedUidRef.current;

      if (nextUser) {
        if (previousUid && previousUid !== nextUser.uid) {
          performLocalSessionExit(previousUid, 'account_switch', {
            nextUid: nextUser.uid,
            broadcast: false,
          });
        }
        void syncAuthenticatedUserSession(nextUser, currentEpoch);
      } else {
        if (!isEpochCurrent(currentEpoch)) return;
        if (previousUid) {
          performLocalSessionExit(previousUid, 'auth_state_cleared', { broadcast: false });
        } else {
          setUser(null);
          setIdToken(null);
          clearAccountProfileState();
        }
        setAuthReady(true);
      }
    });
    return () => {
      unsubscribe();
    };
  }, [clearAccountProfileState, isEpochCurrent, performLocalSessionExit, syncAuthenticatedUserSession]);

  useEffect(() => {
    const unsubscribeCrossTab = subscribeCrossTabSignOut(() => {
      const outgoingUid = auth.currentUser?.uid ?? lastAuthenticatedUidRef.current;
      authEpochRef.current += 1;
      profileOpRef.current += 1;
      performLocalSessionExit(outgoingUid, 'cross_tab_sign_out', { broadcast: false });
      if (auth.currentUser) {
        void signOut(auth)
          .catch(() => {})
          .finally(() => {
            if (outgoingUid) {
              cleanupAccountBrowserStorage(outgoingUid);
            }
          });
      }
    });
    return () => {
      unsubscribeCrossTab();
    };
  }, [performLocalSessionExit]);

  const signInWithGoogle = useCallback(async () => {
    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      const currentEpoch = ++authEpochRef.current;
      profileOpRef.current += 1;
      const additionalInfo = getAdditionalUserInfo(cred);
      const oauthProfileName =
        additionalInfo?.profile && typeof additionalInfo.profile === 'object'
          ? (additionalInfo.profile as Record<string, unknown>).name
          : undefined;
      await syncAuthenticatedUserSession(cred.user, currentEpoch, {
        oauthProfileName,
        forceTokenRefresh: true,
      });
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
  }, [syncAuthenticatedUserSession]);

  const signInWithEmail = useCallback(
    async (email: string, password: string) => {
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        const currentEpoch = ++authEpochRef.current;
        profileOpRef.current += 1;
        await syncAuthenticatedUserSession(cred.user, currentEpoch);
      } catch (err) {
        throw mapFirebaseAuthError(err);
      }
    },
    [syncAuthenticatedUserSession]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string) => {
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await sendEmailVerification(cred.user).catch(() => {});
        const currentEpoch = ++authEpochRef.current;
        profileOpRef.current += 1;
        await syncAuthenticatedUserSession(cred.user, currentEpoch);
      } catch (err) {
        throw mapFirebaseAuthError(err);
      }
    },
    [syncAuthenticatedUserSession]
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    const trimmedEmail = email.trim();
    if (!PASSWORD_RESET_EMAIL_PATTERN.test(trimmedEmail)) {
      throw new Error('Enter a valid email address.');
    }
    try {
      await sendPasswordResetEmail(auth, trimmedEmail);
    } catch (err) {
      const mapped = mapPasswordResetError(err);
      if (mapped) {
        throw mapped;
      }
      // Anti-enumeration: treat unregistered email addresses identically to success.
    }
  }, []);

  const signOutUser = useCallback(async () => {
    const outgoingUid =
      auth.currentUser?.uid ?? user?.uid ?? lastAuthenticatedUidRef.current;
    authEpochRef.current += 1;
    profileOpRef.current += 1;
    const cleanupResult = performLocalSessionExit(outgoingUid, 'user_sign_out', {
      broadcast: true,
    });
    let signOutErr: unknown = null;
    let postSignOutCleanupOk = true;
    try {
      await signOut(auth);
    } catch (err) {
      signOutErr = err;
    } finally {
      // Secondary targeted sweep after Firebase Auth teardown and React unmount effects
      if (outgoingUid) {
        const secondaryResult = cleanupAccountBrowserStorage(outgoingUid);
        if (!secondaryResult.ok) {
          postSignOutCleanupOk = false;
        }
        queueMicrotask(() => {
          if (!isUidStorageWriteAllowed(outgoingUid)) {
            cleanupAccountBrowserStorage(outgoingUid);
          }
        });
      }
    }
    const allCleanupsSucceeded = cleanupResult.ok && postSignOutCleanupOk;
    if (signOutErr) {
      throw signOutErr instanceof Error
        ? signOutErr
        : new Error(
            allCleanupsSucceeded
              ? 'Sign-out did not complete cleanly. Local browser caches were cleared.'
              : 'Sign-out did not complete cleanly, and some browser storage entries could not be cleared automatically.'
          );
    }
    if (!allCleanupsSucceeded) {
      throw new Error(
        'Signed out, but some browser storage entries could not be cleared automatically. Clear site data if you are on a shared device.'
      );
    }
  }, [performLocalSessionExit, user?.uid]);

  const getAuthSessionEpoch = useCallback(() => authEpochRef.current, []);

  const mapReauthenticationError = useCallback(
    (err: unknown, mode: 'google' | 'password'): ReauthenticationError => {
      if (err instanceof ReauthenticationError) {
        return err;
      }
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      switch (code) {
        case 'auth/popup-closed-by-user':
        case 'auth/cancelled-popup-request':
          return new ReauthenticationError(
            'cancelled',
            'Verification was cancelled. No account data was deleted.'
          );
        case 'auth/popup-blocked':
          return new ReauthenticationError(
            'popup_blocked',
            'Your browser blocked the Google verification popup. Allow popups for Breachroom and try again.'
          );
        case 'auth/wrong-password':
        case 'auth/invalid-credential':
        case 'auth/invalid-login-credentials':
          return new ReauthenticationError(
            'invalid_credential',
            mode === 'password'
              ? 'Incorrect password. Please try again.'
              : 'Google verification could not be confirmed. Please try again.'
          );
        case 'auth/user-mismatch':
          return new ReauthenticationError(
            'user_mismatch',
            mode === 'google'
              ? 'You selected a different Google account. Verify using the currently signed-in account.'
              : 'The credentials entered do not match the currently signed-in account.'
          );
        case 'auth/network-request-failed':
          return new ReauthenticationError(
            'network',
            'Network error during identity verification. Check your connection and try again.'
          );
        case 'auth/too-many-requests':
          return new ReauthenticationError(
            'too_many_requests',
            'Too many verification attempts. Please wait a moment and try again.'
          );
        case 'auth/user-token-expired':
        case 'auth/id-token-revoked':
        case 'auth/invalid-user-token':
        case 'auth/user-disabled':
        case 'auth/user-not-found':
          return new ReauthenticationError(
            'session_expired',
            'Your sign-in session is no longer valid. Please sign in again.'
          );
        default: {
          const msg = err instanceof Error ? err.message : '';
          if (/network|failed to fetch|offline/i.test(msg)) {
            return new ReauthenticationError(
              'network',
              'Network error during identity verification. Check your connection and try again.'
            );
          }
          return new ReauthenticationError(
            'unknown',
            mode === 'google'
              ? 'Unable to verify your Google account right now. Please try again.'
              : 'Unable to verify your password right now. Please try again.'
          );
        }
      }
    },
    []
  );

  const reauthenticateWithGoogle = useCallback(
    async (options?: BoundReauthOptions): Promise<string> => {
      const requestedUid =
        typeof options?.expectedUid === 'string' && options.expectedUid.trim()
          ? options.expectedUid.trim()
          : null;
      const requestedEpoch =
        typeof options?.expectedEpoch === 'number' ? options.expectedEpoch : undefined;

      if (typeof requestedEpoch === 'number' && authEpochRef.current !== requestedEpoch) {
        throw new ReauthenticationError(
          'account_changed',
          ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
        );
      }

      const activeUser = auth.currentUser;
      const boundUser = options?.targetUser ?? activeUser;
      if (!activeUser || !boundUser) {
        if (requestedUid) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        throw new ReauthenticationError(
          'session_expired',
          'Your sign-in session has expired. Sign in again to continue.'
        );
      }

      const confirmedUid = requestedUid ?? boundUser.uid;
      if (activeUser.uid !== confirmedUid || boundUser.uid !== confirmedUid) {
        throw new ReauthenticationError(
          'account_changed',
          ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
        );
      }

      const epochAtStart = requestedEpoch ?? authEpochRef.current;

      const provider = new GoogleAuthProvider();
      const customParams: Record<string, string> = { prompt: 'select_account' };
      if (boundUser.email) {
        customParams.login_hint = boundUser.email;
      }
      provider.setCustomParameters(customParams);

      try {
        const credResult = await reauthenticateWithPopup(boundUser, provider);
        if (
          authEpochRef.current !== epochAtStart ||
          auth.currentUser?.uid !== confirmedUid ||
          boundUser.uid !== confirmedUid ||
          (credResult?.user && credResult.user.uid !== confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        const freshToken = await boundUser.getIdToken(true);
        if (
          authEpochRef.current !== epochAtStart ||
          auth.currentUser?.uid !== confirmedUid ||
          boundUser.uid !== confirmedUid ||
          !doesFirebaseTokenMatchUid(freshToken, confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        setUser(boundUser);
        setIdToken(freshToken);
        return freshToken;
      } catch (err) {
        if (
          !(err instanceof ReauthenticationError) &&
          (authEpochRef.current !== epochAtStart || auth.currentUser?.uid !== confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        throw mapReauthenticationError(err, 'google');
      }
    },
    [mapReauthenticationError]
  );

  const reauthenticateWithPassword = useCallback(
    async (password: string, options?: BoundReauthOptions): Promise<string> => {
      const requestedUid =
        typeof options?.expectedUid === 'string' && options.expectedUid.trim()
          ? options.expectedUid.trim()
          : null;
      const requestedEpoch =
        typeof options?.expectedEpoch === 'number' ? options.expectedEpoch : undefined;

      if (typeof requestedEpoch === 'number' && authEpochRef.current !== requestedEpoch) {
        throw new ReauthenticationError(
          'account_changed',
          ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
        );
      }

      const activeUser = auth.currentUser;
      const boundUser = options?.targetUser ?? activeUser;
      if (!activeUser || !boundUser) {
        if (requestedUid) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        throw new ReauthenticationError(
          'session_expired',
          'Your sign-in session has expired. Sign in again to continue.'
        );
      }

      const confirmedUid = requestedUid ?? boundUser.uid;
      if (activeUser.uid !== confirmedUid || boundUser.uid !== confirmedUid) {
        throw new ReauthenticationError(
          'account_changed',
          ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
        );
      }

      if (!boundUser.email) {
        throw new ReauthenticationError(
          'unsupported_provider',
          'Password verification is not available for this account.'
        );
      }
      if (!password) {
        throw new ReauthenticationError(
          'invalid_credential',
          'Enter your current password to verify your identity.'
        );
      }

      const epochAtStart = requestedEpoch ?? authEpochRef.current;

      try {
        const credential = EmailAuthProvider.credential(boundUser.email, password);
        const credResult = await reauthenticateWithCredential(boundUser, credential);
        if (
          authEpochRef.current !== epochAtStart ||
          auth.currentUser?.uid !== confirmedUid ||
          boundUser.uid !== confirmedUid ||
          (credResult?.user && credResult.user.uid !== confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        const freshToken = await boundUser.getIdToken(true);
        if (
          authEpochRef.current !== epochAtStart ||
          auth.currentUser?.uid !== confirmedUid ||
          boundUser.uid !== confirmedUid ||
          !doesFirebaseTokenMatchUid(freshToken, confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        setUser(boundUser);
        setIdToken(freshToken);
        return freshToken;
      } catch (err) {
        if (
          !(err instanceof ReauthenticationError) &&
          (authEpochRef.current !== epochAtStart || auth.currentUser?.uid !== confirmedUid)
        ) {
          throw new ReauthenticationError(
            'account_changed',
            ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE
          );
        }
        throw mapReauthenticationError(err, 'password');
      }
    },
    [mapReauthenticationError]
  );

  const completeDeletedAccountSignOut = useCallback(
    async (
      deletedUid: string,
      expectedEpoch?: number
    ): Promise<DeletedAccountExitResult> => {
      const cleanDeletedUid = typeof deletedUid === 'string' ? deletedUid.trim() : '';
      const currentActiveUid =
        auth.currentUser?.uid ?? user?.uid ?? lastAuthenticatedUidRef.current;

      const epochChanged =
        typeof expectedEpoch === 'number' && authEpochRef.current !== expectedEpoch;
      const differentUserActive = Boolean(
        currentActiveUid && cleanDeletedUid && currentActiveUid !== cleanDeletedUid
      );

      if (epochChanged || differentUserActive) {
        // Never sign out or clear a newer authenticated session when a stale deletion finishes.
        let staleLocalCleanupOk = true;
        if (cleanDeletedUid && cleanDeletedUid !== currentActiveUid) {
          const storageSweep = cleanupAccountBrowserStorage(cleanDeletedUid);
          const ledgerSweep = scrubDeletedUidFromGuestMigrationLedger(cleanDeletedUid);
          staleLocalCleanupOk = storageSweep.ok && ledgerSweep.ok;
        }
        return {
          skippedStale: true,
          signOutOk: true,
          localCleanupOk: staleLocalCleanupOk,
        };
      }

      const targetUid = cleanDeletedUid || currentActiveUid;
      authEpochRef.current += 1;
      profileOpRef.current += 1;

      const cleanupResult = performLocalSessionExit(targetUid, 'account_deleted', {
        broadcast: true,
      });

      let signOutOk = true;
      let postSignOutCleanupOk = true;
      try {
        await signOut(auth);
      } catch (err) {
        // After server-side Firebase Auth deletion, user-not-found / token-expired indicates
        // the account is already invalidated; only unexpected local sign-out failures warn.
        if (!isFatalAuthSessionError(err)) {
          signOutOk = false;
        }
      } finally {
        if (targetUid) {
          const secondaryResult = cleanupAccountBrowserStorage(targetUid);
          const secondaryLedgerResult = scrubDeletedUidFromGuestMigrationLedger(targetUid);
          if (!secondaryResult.ok || !secondaryLedgerResult.ok) {
            postSignOutCleanupOk = false;
          }
          queueMicrotask(() => {
            if (!isUidStorageWriteAllowed(targetUid)) {
              cleanupAccountBrowserStorage(targetUid);
              scrubDeletedUidFromGuestMigrationLedger(targetUid);
            }
          });
        }
      }

      const localCleanupOk = cleanupResult.ok && postSignOutCleanupOk;
      let warning: string | undefined;
      if (!signOutOk && !localCleanupOk) {
        warning =
          'Your account was permanently deleted on our servers, but local sign-out and browser cache cleanup did not finish cleanly. Refresh or clear site data if you are on a shared device.';
      } else if (!signOutOk) {
        warning =
          'Your account was permanently deleted on our servers, and local browser caches were cleared, but local session sign-out reported an error. Please refresh the page.';
      } else if (!localCleanupOk) {
        warning =
          'Your account was permanently deleted on our servers, but some browser storage entries could not be cleared automatically. Clear site data if you are on a shared device.';
      }

      return {
        skippedStale: false,
        signOutOk,
        localCleanupOk,
        warning,
      };
    },
    [performLocalSessionExit, user?.uid]
  );

  const getFreshToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    const activeUser = auth.currentUser;
    if (!activeUser) return null;
    const targetUid = activeUser.uid;
    const epochAtStart = authEpochRef.current;
    const isStaleTokenOp = (): boolean =>
      authEpochRef.current !== epochAtStart || auth.currentUser?.uid !== targetUid;

    try {
      let shouldForceRefresh = Boolean(forceRefresh);
      if (shouldForceRefresh) {
        try {
          await reload(activeUser);
        } catch (reloadErr) {
          if (isFatalAuthSessionError(reloadErr)) {
            throw reloadErr;
          }
          // Proceed with forced token refresh even if reload fails transiently
        }
        if (isStaleTokenOp()) {
          return null;
        }
      }
      const currentUser =
        auth.currentUser && auth.currentUser.uid === targetUid ? auth.currentUser : activeUser;
      if (
        !shouldForceRefresh &&
        currentUser.emailVerified &&
        typeof currentUser.getIdTokenResult === 'function'
      ) {
        try {
          const cachedResult = await currentUser.getIdTokenResult(false);
          if (cachedResult?.claims?.email_verified !== true) {
            shouldForceRefresh = true;
          }
        } catch (resultErr) {
          if (isFatalAuthSessionError(resultErr)) {
            throw resultErr;
          }
          // Ignore and continue with normal token fetch
        }
        if (isStaleTokenOp()) {
          return null;
        }
      }
      const token = await currentUser.getIdToken(shouldForceRefresh);
      if (isStaleTokenOp()) {
        return null;
      }
      if (shouldForceRefresh) {
        setUser(currentUser);
      }
      setIdToken(token);
      return token;
    } catch (err) {
      if (isStaleTokenOp()) {
        return null;
      }
      if (isFatalAuthSessionError(err)) {
        const expiredEpoch = ++authEpochRef.current;
        profileOpRef.current += 1;
        performLocalSessionExit(targetUid, 'auth_expired', { broadcast: true });
        if (auth.currentUser?.uid === targetUid) {
          await signOut(auth).catch(() => {});
        }
        if (authEpochRef.current === expiredEpoch || !isUidStorageWriteAllowed(targetUid)) {
          cleanupAccountBrowserStorage(targetUid);
        }
      }
      return null;
    }
  }, [performLocalSessionExit]);

  const updateAccountDisplayName = useCallback(
    async (rawDisplayName: string): Promise<string> => {
      const activeUser = auth.currentUser ?? user;
      if (!activeUser) {
        throw new Error('You must be signed in to update your account display name.');
      }
      const validation = validateAccountDisplayName(rawDisplayName);
      if (!validation.valid) {
        throw new Error(validation.error || 'Invalid account display name.');
      }

      const targetUid = activeUser.uid;
      const opEpoch = authEpochRef.current;
      const opId = ++profileOpRef.current;
      const nextName = validation.value;

      // Update Firebase Auth profile keyed to this UID
      await updateProfile(activeUser, { displayName: nextName });
      if (!isEpochCurrent(opEpoch, targetUid) || profileOpRef.current !== opId) {
        return nextName;
      }

      // Persist strictly by Firebase UID in local cache and Firestore private/info
      saveStoredAccountProfile(targetUid, nextName, 'custom');
      if (activeUser.emailVerified) {
        await saveAccountDisplayNameToFirestore(activeUser, {
          displayName: nextName,
          displayNameSource: 'custom',
        });
      }

      if (!isEpochCurrent(opEpoch, targetUid) || profileOpRef.current !== opId) {
        return nextName;
      }

      setAccountProfile((prev) => ({
        uid: targetUid,
        displayName: nextName,
        source: 'custom',
        providerDisplayName: prev?.uid === targetUid ? prev.providerDisplayName : null,
      }));
      return nextName;
    },
    [isEpochCurrent, user]
  );

  const scopedProfile = user && accountProfile?.uid === user.uid ? accountProfile : null;

  const resetAccountDisplayNameToProvider = useCallback(async (): Promise<string> => {
    const activeUser = auth.currentUser ?? user;
    if (!activeUser) {
      throw new Error('You must be signed in to reset your account display name.');
    }

    const targetUid = activeUser.uid;
    const opEpoch = authEpochRef.current;
    const opId = ++profileOpRef.current;
    const currentProviderFallback =
      accountProfile?.uid === targetUid ? accountProfile.providerDisplayName : null;

    try {
      await reload(activeUser);
    } catch {
      // Fall back to existing provider metadata if offline
    }
    if (!isEpochCurrent(opEpoch, targetUid) || profileOpRef.current !== opId) {
      return currentProviderFallback || '';
    }

    const refreshedUser =
      auth.currentUser && auth.currentUser.uid === targetUid ? auth.currentUser : activeUser;
    const nextProviderName =
      extractGoogleProviderName(refreshedUser) ??
      currentProviderFallback ??
      extractProviderDisplayName(refreshedUser);

    if (!nextProviderName) {
      throw new Error('No provider profile display name is available for this account.');
    }

    await updateProfile(refreshedUser, { displayName: nextProviderName });
    if (!isEpochCurrent(opEpoch, targetUid) || profileOpRef.current !== opId) {
      return nextProviderName;
    }

    saveStoredAccountProfile(targetUid, nextProviderName, 'provider');
    if (refreshedUser.emailVerified) {
      await saveAccountDisplayNameToFirestore(refreshedUser, {
        displayName: nextProviderName,
        displayNameSource: 'provider',
      });
    }

    if (!isEpochCurrent(opEpoch, targetUid) || profileOpRef.current !== opId) {
      return nextProviderName;
    }

    setAccountProfile({
      uid: targetUid,
      displayName: nextProviderName,
      source: 'provider',
      providerDisplayName: nextProviderName,
    });
    return nextProviderName;
  }, [accountProfile, isEpochCurrent, user]);

  const contextValue = useMemo<AuthContextValue>(
    () => ({
      authReady,
      user,
      idToken,
      accountDisplayName: scopedProfile?.displayName ?? null,
      displayNameSource: scopedProfile?.source ?? 'provider',
      providerDisplayName: scopedProfile?.providerDisplayName ?? null,
      signInWithGoogle,
      signInWithEmail,
      registerWithEmail,
      requestPasswordReset,
      signOutUser,
      getFreshToken,
      getAuthSessionEpoch,
      reauthenticateWithGoogle,
      reauthenticateWithPassword,
      completeDeletedAccountSignOut,
      updateAccountDisplayName,
      resetAccountDisplayNameToProvider,
    }),
    [
      authReady,
      user,
      idToken,
      scopedProfile?.displayName,
      scopedProfile?.source,
      scopedProfile?.providerDisplayName,
      signInWithGoogle,
      signInWithEmail,
      registerWithEmail,
      requestPasswordReset,
      signOutUser,
      getFreshToken,
      getAuthSessionEpoch,
      reauthenticateWithGoogle,
      reauthenticateWithPassword,
      completeDeletedAccountSignOut,
      updateAccountDisplayName,
      resetAccountDisplayNameToProvider,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider.');
  }
  return ctx;
}
