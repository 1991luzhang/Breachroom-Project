import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockGetDoc, mockGetDocs, mockAuthState, mockHandleFirestoreError } = vi.hoisted(() => ({
  mockGetDoc: vi.fn(),
  mockGetDocs: vi.fn(),
  mockAuthState: { currentUser: null as User | null },
  mockHandleFirestoreError: vi.fn((err: unknown, op: string, path: string | null) => {
    throw new Error(JSON.stringify({ error: String(err), operationType: op, path }));
  }),
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...actual,
    doc: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    collection: vi.fn((_db: unknown, ...segments: string[]) => ({ path: segments.join('/') })),
    query: vi.fn((ref: unknown) => ref),
    where: vi.fn(),
    limit: vi.fn(),
    orderBy: vi.fn(),
    getDoc: mockGetDoc,
    getDocs: mockGetDocs,
  };
});

vi.mock('../src/utils/firebase', () => ({
  auth: mockAuthState,
  db: {},
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  isFirestoreOfflineError: () => false,
  isFirestorePermissionError: (err: unknown) =>
    Boolean(
      err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code?: unknown }).code === 'permission-denied'
    ),
  handleFirestoreError: mockHandleFirestoreError,
}));

import { loadUserProgressFromFirestore, syncUserProfileToFirestore } from '../src/utils/firestoreSync';

function makeMockUser(uid: string, emailVerified = true): User {
  return {
    uid,
    email: 'operator@example.com',
    displayName: 'Operator',
    emailVerified,
  } as unknown as User;
}

describe('firestoreSync auth readiness & sign-out race protection', () => {
  beforeEach(() => {
    mockGetDoc.mockReset();
    mockGetDocs.mockReset();
    mockHandleFirestoreError.mockClear();
    mockAuthState.currentUser = null;
  });

  it('skips Firestore reads and writes when auth.currentUser is null or mismatched', async () => {
    const staleUser = makeMockUser('OxWhZQZVLCUMH03dKfeBw6zxZlR2');
    mockAuthState.currentUser = null;

    const progress = await loadUserProgressFromFirestore(staleUser);
    expect(progress).toBeNull();
    expect(mockGetDoc).not.toHaveBeenCalled();
    expect(mockHandleFirestoreError).not.toHaveBeenCalled();

    await syncUserProfileToFirestore(staleUser, 'Analyst');
    expect(mockGetDoc).not.toHaveBeenCalled();
    expect(mockHandleFirestoreError).not.toHaveBeenCalled();

    // Also blocks mismatched active user UID
    mockAuthState.currentUser = makeMockUser('different-user-uid');
    expect(await loadUserProgressFromFirestore(staleUser)).toBeNull();
    expect(mockGetDoc).not.toHaveBeenCalled();
  });

  it('silently aborts without handleFirestoreError when sign-out occurs mid-flight during a read', async () => {
    const user = makeMockUser('OxWhZQZVLCUMH03dKfeBw6zxZlR2');
    mockAuthState.currentUser = user;

    mockGetDoc.mockImplementationOnce(async () => {
      // Simulate user signing out before the Firestore response returns
      mockAuthState.currentUser = null;
      const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
      err.code = 'permission-denied';
      throw err;
    });

    const progress = await loadUserProgressFromFirestore(user);
    expect(progress).toBeNull();
    expect(mockGetDoc).toHaveBeenCalledTimes(1);
    expect(mockHandleFirestoreError).not.toHaveBeenCalled();
  });

  it('still calls handleFirestoreError when a permission error occurs for an actively signed-in user', async () => {
    const user = makeMockUser('OxWhZQZVLCUMH03dKfeBw6zxZlR2');
    mockAuthState.currentUser = user;

    mockGetDoc.mockImplementationOnce(async () => {
      const err = new Error('Missing or insufficient permissions.') as Error & { code: string };
      err.code = 'permission-denied';
      throw err;
    });

    await expect(loadUserProgressFromFirestore(user)).rejects.toThrow(/users\/OxWhZQZVLCUMH03dKfeBw6zxZlR2/);
    expect(mockHandleFirestoreError).toHaveBeenCalledWith(
      expect.any(Error),
      'get',
      'users/OxWhZQZVLCUMH03dKfeBw6zxZlR2'
    );
  });
});
