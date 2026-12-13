import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  type Firestore,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';

const envConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
  firestoreDatabaseId: import.meta.env.VITE_FIREBASE_DATABASE_ID as string | undefined,
};

const firebaseConfig = {
  apiKey: envConfig.apiKey?.trim() || appletConfig.apiKey,
  authDomain: envConfig.authDomain?.trim() || appletConfig.authDomain,
  projectId: envConfig.projectId?.trim() || appletConfig.projectId,
  appId: envConfig.appId?.trim() || appletConfig.appId,
  storageBucket: appletConfig.storageBucket,
  messagingSenderId: appletConfig.messagingSenderId,
  firestoreDatabaseId: envConfig.firestoreDatabaseId?.trim() || appletConfig.firestoreDatabaseId,
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

function createFirestoreInstance(): Firestore {
  const databaseId =
    firebaseConfig.firestoreDatabaseId && firebaseConfig.firestoreDatabaseId !== '(default)'
      ? firebaseConfig.firestoreDatabaseId
      : undefined;

  if (typeof window !== 'undefined' && import.meta.env.MODE !== 'test') {
    try {
      return initializeFirestore(
        app,
        {
          experimentalForceLongPolling: true,
          experimentalLongPollingOptions: { timeoutSeconds: 20 },
        },
        databaseId
      );
    } catch {
      // Fallback if Firestore was already initialized for this app/database
      return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
    }
  }

  return databaseId ? getFirestore(app, databaseId) : getFirestore(app);
}

export const db = createFirestoreInstance();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    authenticated: boolean;
    emailVerified: boolean | null;
  };
}

export function getFirebaseRuntimeIdentity(): {
  projectId: string;
  firestoreDatabaseId: string;
  authDomain: string;
} {
  return {
    projectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
    authDomain: firebaseConfig.authDomain,
  };
}

export function isFirestorePermissionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code) : '';
  const message =
    error instanceof Error
      ? error.message
      : 'message' in error
      ? String((error as { message?: unknown }).message)
      : '';
  return code === 'permission-denied' || /missing or insufficient permissions/i.test(message);
}

export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code) : '';
  const message =
    error instanceof Error
      ? error.message
      : 'message' in error
      ? String((error as { message?: unknown }).message)
      : '';
  return (
    code === 'unavailable' ||
    /client is offline|could not reach cloud firestore backend/i.test(message)
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      authenticated: Boolean(auth.currentUser),
      emailVerified: auth.currentUser?.emailVerified ?? null,
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined' && import.meta.env.MODE !== 'test') {
  void testConnection();
}
