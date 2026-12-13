import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth } from '../utils/firebase';

interface AuthContextValue {
  authReady: boolean;
  user: User | null;
  idToken: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  getFreshToken: () => Promise<string | null>;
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const authEpochRef = useRef(0);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      const currentEpoch = ++authEpochRef.current;
      if (nextUser) {
        try {
          const token = await nextUser.getIdToken();
          if (!active || authEpochRef.current !== currentEpoch) return;
          setUser(nextUser);
          setIdToken(token);
        } catch {
          if (!active || authEpochRef.current !== currentEpoch) return;
          setUser(null);
          setIdToken(null);
        }
      } else {
        if (!active || authEpochRef.current !== currentEpoch) return;
        setUser(null);
        setIdToken(null);
      }
      if (active && authEpochRef.current === currentEpoch) {
        setAuthReady(true);
      }
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithGoogle = useCallback(async () => {
    try {
      const provider = new GoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      const currentEpoch = ++authEpochRef.current;
      const token = await cred.user.getIdToken();
      if (authEpochRef.current === currentEpoch && auth.currentUser?.uid === cred.user.uid) {
        setUser(cred.user);
        setIdToken(token);
        setAuthReady(true);
      }
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      const currentEpoch = ++authEpochRef.current;
      const token = await cred.user.getIdToken();
      if (authEpochRef.current === currentEpoch && auth.currentUser?.uid === cred.user.uid) {
        setUser(cred.user);
        setIdToken(token);
        setAuthReady(true);
      }
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
  }, []);

  const registerWithEmail = useCallback(async (email: string, password: string) => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await sendEmailVerification(cred.user).catch(() => {});
      const currentEpoch = ++authEpochRef.current;
      const token = await cred.user.getIdToken();
      if (authEpochRef.current === currentEpoch && auth.currentUser?.uid === cred.user.uid) {
        setUser(cred.user);
        setIdToken(token);
        setAuthReady(true);
      }
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    authEpochRef.current += 1;
    setUser(null);
    setIdToken(null);
    await signOut(auth);
  }, []);

  const getFreshToken = useCallback(async (): Promise<string | null> => {
    const activeUser = auth.currentUser;
    if (!activeUser) return null;
    const targetUid = activeUser.uid;
    const epochAtStart = authEpochRef.current;
    try {
      const token = await activeUser.getIdToken();
      if (authEpochRef.current !== epochAtStart || auth.currentUser?.uid !== targetUid) {
        return null;
      }
      setIdToken(token);
      return token;
    } catch {
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authReady,
        user,
        idToken,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        signOutUser,
        getFreshToken,
      }}
    >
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
