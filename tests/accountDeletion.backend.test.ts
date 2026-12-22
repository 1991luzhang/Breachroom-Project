import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_DELETION_COMPLETED_TTL_MS,
  ACCOUNT_DELETION_LEASE_TTL_MS,
  AccountDeletionAuthFailureError,
  AccountDeletionBlockedError,
  AccountDeletionLeaseLostError,
  AccountDeletionUnavailableError,
  type AccountDeletionAuthAdmin,
  buildUserRateLimitBucketKeys,
  createFirebaseAccountDeletionAuthAdmin,
  FIRESTORE_DELETE_BATCH_SIZE,
} from '../server/accountDeletion';
import { createApp } from '../server/app';
import type { AuthenticatedUser, TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  createPersistenceStore,
  LocalAtomicStore,
  type PersistenceStore,
  type SavedScenarioRecord,
} from '../server/store';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
} from '../shared/eligibility';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

// ---------------------------------------------------------------------------
// Hoisted mocks for firebase-admin/app, firebase-admin/firestore, and
// firebase-admin/auth so both FirestorePersistenceStore and
// createFirebaseAccountDeletionAuthAdmin run deterministically in-process.
// ---------------------------------------------------------------------------
const fakeAdminState = vi.hoisted(() => ({
  firestore: null as unknown,
  authGetUser: vi.fn<(uid: string) => Promise<unknown>>(),
  authDeleteUser: vi.fn<(uid: string) => Promise<void>>(),
}));

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'mock-app-account-deletion' }],
  getApp: () => ({ name: 'mock-app-account-deletion' }),
  initializeApp: () => ({ name: 'mock-app-account-deletion' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => ({
      toDate: () => new Date('2026-12-22T12:00:00.000Z'),
    }),
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  },
  getFirestore: () => fakeAdminState.firestore,
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({
    getUser: (uid: string) => fakeAdminState.authGetUser(uid),
    deleteUser: (uid: string) => fakeAdminState.authDeleteUser(uid),
  }),
}));

interface FakeDocSnapshot {
  exists: boolean;
  id: string;
  ref: FakeDocRef;
  data: () => Record<string, unknown> | undefined;
}

interface FakeQueryDocSnapshot {
  id: string;
  ref: FakeDocRef;
  data: () => Record<string, unknown>;
}

interface FakeQuerySnapshot {
  empty: boolean;
  size: number;
  docs: FakeQueryDocSnapshot[];
}

interface FakeDocRef {
  path: string;
  id: string;
  collection: (subCol: string) => FakeCollectionRef;
  get: () => Promise<FakeDocSnapshot>;
  set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
  update: (data: Record<string, unknown>) => Promise<void>;
  delete: () => Promise<void>;
}

interface FakeQuery {
  __colPath: string;
  where: (field: string, op: string, value: unknown) => FakeQuery;
  orderBy: (field: string, dir?: string) => FakeQuery;
  limit: (n: number) => FakeQuery;
  get: () => Promise<FakeQuerySnapshot>;
}

interface FakeCollectionRef {
  __colPath: string;
  doc: (id: string) => FakeDocRef;
  where: (field: string, op: string, value: unknown) => FakeQuery;
  orderBy: (field: string, dir?: string) => FakeQuery;
  limit: (n: number) => FakeQuery;
  get: () => Promise<FakeQuerySnapshot>;
  listDocuments: () => Promise<FakeDocRef[]>;
}

interface FakeTransactionCommitContext {
  attempt: number;
  opCount: number;
  hasDeleteOp: boolean;
  paths: string[];
}

function makeFakeAdminFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const docVersions = new Map<string, number>();
  const colVersions = new Map<string, number>();
  const committedBatchSizes: number[] = [];
  let failReadsPrefix: string | null = null;
  let failWritesPrefix: string | null = null;
  let failDeletesPrefix: string | null = null;
  let failNextBatchCommitError: Error | null = null;
  let onBeforeBatchCommit: ((opCount: number, paths: string[]) => Promise<void>) | null = null;
  let onBeforeTransactionCommit: ((ctx: FakeTransactionCommitContext) => Promise<void>) | null =
    null;

  const bumpVersion = (fullPath: string) => {
    docVersions.set(fullPath, (docVersions.get(fullPath) ?? 0) + 1);
    const slashIdx = fullPath.lastIndexOf('/');
    if (slashIdx > 0) {
      const colPath = fullPath.slice(0, slashIdx);
      colVersions.set(colPath, (colVersions.get(colPath) ?? 0) + 1);
    }
  };

  const setDocInternal = (fullPath: string, value: Record<string, unknown>) => {
    docs.set(fullPath, value);
    bumpVersion(fullPath);
  };

  const deleteDocInternal = (fullPath: string) => {
    docs.delete(fullPath);
    bumpVersion(fullPath);
  };

  const assertNoUndefined = (obj: unknown, trail = ''): void => {
    if (obj === undefined) {
      throw new Error(`Firestore undefined value at ${trail}`);
    }
    if (obj === null || typeof obj !== 'object' || obj instanceof Date) return;
    if (typeof (obj as { toDate?: unknown }).toDate === 'function') return;
    if (Array.isArray(obj)) {
      obj.forEach((v, idx) => assertNoUndefined(v, `${trail}[${idx}]`));
      return;
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      assertNoUndefined(v, trail ? `${trail}.${k}` : k);
    }
  };

  const applyMerge = (
    existing: Record<string, unknown> | undefined,
    incoming: Record<string, unknown>,
    merge?: boolean
  ): Record<string, unknown> => {
    const base = merge && existing ? { ...existing } : {};
    for (const [k, v] of Object.entries(incoming)) {
      if (
        v &&
        typeof v === 'object' &&
        '__arrayUnion' in (v as Record<string, unknown>) &&
        Array.isArray((v as { __arrayUnion?: unknown[] }).__arrayUnion)
      ) {
        const prev = Array.isArray(base[k]) ? (base[k] as unknown[]) : [];
        const next = [...prev];
        for (const item of (v as { __arrayUnion: unknown[] }).__arrayUnion) {
          if (!next.includes(item)) next.push(item);
        }
        base[k] = next;
      } else {
        base[k] = v;
      }
    }
    return base;
  };

  const makePermissionDeniedError = (op: string, targetPath: string): Error => {
    const err = new Error(`7 PERMISSION_DENIED (${op}) on ${targetPath}`) as Error & {
      code?: string;
    };
    err.code = '7';
    return err;
  };

  const checkReadFail = (targetPath: string) => {
    if (failReadsPrefix !== null && targetPath.startsWith(failReadsPrefix)) {
      throw makePermissionDeniedError('read', targetPath);
    }
  };

  const checkWriteFail = (targetPath: string) => {
    if (failWritesPrefix !== null && targetPath.startsWith(failWritesPrefix)) {
      throw makePermissionDeniedError('write', targetPath);
    }
  };

  const checkDeleteFail = (targetPath: string) => {
    if (failDeletesPrefix !== null && targetPath.startsWith(failDeletesPrefix)) {
      throw makePermissionDeniedError('delete', targetPath);
    }
  };

  function makeDocRef(fullPath: string): FakeDocRef {
    const id = fullPath.split('/').pop() ?? '';
    const ref: FakeDocRef = {
      path: fullPath,
      id,
      collection(subCol: string): FakeCollectionRef {
        return makeCollection(`${fullPath}/${subCol}`);
      },
      async get(): Promise<FakeDocSnapshot> {
        checkReadFail(fullPath);
        const data = docs.get(fullPath);
        return {
          exists: data !== undefined,
          id,
          ref,
          data: () => (data ? { ...data } : undefined),
        };
      },
      async set(data: Record<string, unknown>, opts?: { merge?: boolean }): Promise<void> {
        checkWriteFail(fullPath);
        assertNoUndefined(data, fullPath);
        setDocInternal(fullPath, applyMerge(docs.get(fullPath), data, opts?.merge));
      },
      async update(data: Record<string, unknown>): Promise<void> {
        checkWriteFail(fullPath);
        assertNoUndefined(data, fullPath);
        setDocInternal(fullPath, applyMerge(docs.get(fullPath) ?? {}, data, true));
      },
      async delete(): Promise<void> {
        checkDeleteFail(fullPath);
        deleteDocInternal(fullPath);
      },
    };
    return ref;
  }

  function buildQuery(
    colPath: string,
    filters: Array<{ field: string; op: string; value: unknown }>,
    orderSpecs: Array<{ field: string; dir: string }>,
    limitCount?: number
  ): FakeQuery {
    return {
      __colPath: colPath,
      where(field: string, op: string, value: unknown): FakeQuery {
        return buildQuery(colPath, [...filters, { field, op, value }], orderSpecs, limitCount);
      },
      orderBy(field: string, dir = 'asc'): FakeQuery {
        return buildQuery(colPath, filters, [...orderSpecs, { field, dir }], limitCount);
      },
      limit(n: number): FakeQuery {
        return buildQuery(colPath, filters, orderSpecs, n);
      },
      async get(): Promise<FakeQuerySnapshot> {
        checkReadFail(colPath);
        const prefix = `${colPath}/`;
        let matched: FakeQueryDocSnapshot[] = [];
        for (const [k, v] of docs.entries()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          if (rest.includes('/')) continue;
          const ok = filters.every((f) => {
            const actual = f.field === '__name__' ? rest : v[f.field];
            if (f.op === '==') return actual === f.value;
            if (f.op === '<=') {
              if (actual instanceof Date && f.value instanceof Date) {
                return actual.getTime() <= f.value.getTime();
              }
              return typeof actual === 'number' && typeof f.value === 'number' && actual <= f.value;
            }
            return false;
          });
          if (ok) {
            matched.push({ id: rest, ref: makeDocRef(k), data: () => ({ ...v }) });
          }
        }
        if (orderSpecs.length > 0) {
          matched = matched.sort((a, b) => {
            for (const spec of orderSpecs) {
              const av = spec.field === '__name__' ? a.id : a.data()[spec.field];
              const bv = spec.field === '__name__' ? b.id : b.data()[spec.field];
              const cmp =
                typeof av === 'number' && typeof bv === 'number'
                  ? av - bv
                  : String(av ?? '').localeCompare(String(bv ?? ''));
              if (cmp !== 0) return spec.dir === 'desc' ? -cmp : cmp;
            }
            return 0;
          });
        }
        if (typeof limitCount === 'number') {
          matched = matched.slice(0, limitCount);
        }
        return {
          empty: matched.length === 0,
          size: matched.length,
          docs: matched,
        };
      },
    };
  }

  function makeCollection(colPath: string): FakeCollectionRef {
    return {
      __colPath: colPath,
      doc(id: string): FakeDocRef {
        return makeDocRef(`${colPath}/${id}`);
      },
      where(field: string, op: string, value: unknown): FakeQuery {
        return buildQuery(colPath, [{ field, op, value }], []);
      },
      orderBy(field: string, dir = 'asc'): FakeQuery {
        return buildQuery(colPath, [], [{ field, dir }]);
      },
      limit(n: number): FakeQuery {
        return buildQuery(colPath, [], [], n);
      },
      async get(): Promise<FakeQuerySnapshot> {
        return buildQuery(colPath, [], []).get();
      },
      async listDocuments(): Promise<FakeDocRef[]> {
        checkReadFail(colPath);
        const prefix = `${colPath}/`;
        const directChildIds = new Set<string>();
        for (const k of docs.keys()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          const childId = rest.split('/')[0];
          if (childId) {
            directChildIds.add(childId);
          }
        }
        return Array.from(directChildIds)
          .sort()
          .map((childId) => makeDocRef(`${colPath}/${childId}`));
      },
    };
  }

  const db = {
    settings() {
      // no-op
    },
    collection(name: string): FakeCollectionRef {
      return makeCollection(name);
    },
    batch() {
      const ops: Array<{ kind: 'write' | 'delete'; path: string; run: () => void }> = [];
      return {
        set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertNoUndefined(data, ref.path);
          ops.push({
            kind: 'write',
            path: ref.path,
            run: () => {
              setDocInternal(ref.path, applyMerge(docs.get(ref.path), data, opts?.merge));
            },
          });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          assertNoUndefined(data, ref.path);
          ops.push({
            kind: 'write',
            path: ref.path,
            run: () => {
              setDocInternal(ref.path, applyMerge(docs.get(ref.path) ?? {}, data, true));
            },
          });
        },
        delete(ref: { path: string }) {
          ops.push({
            kind: 'delete',
            path: ref.path,
            run: () => {
              deleteDocInternal(ref.path);
            },
          });
        },
        async commit() {
          if (ops.length > 500) {
            throw new Error(`Firestore 500-operation batch limit exceeded (${ops.length})`);
          }
          if (onBeforeBatchCommit) {
            await onBeforeBatchCommit(
              ops.length,
              ops.map((o) => o.path)
            );
          }
          if (failNextBatchCommitError) {
            const err = failNextBatchCommitError;
            failNextBatchCommitError = null;
            throw err;
          }
          for (const op of ops) {
            if (op.kind === 'delete') checkDeleteFail(op.path);
            else checkWriteFail(op.path);
          }
          committedBatchSizes.push(ops.length);
          for (const op of ops) {
            op.run();
          }
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (target: {
          path?: string;
          __colPath?: string;
          get: () => Promise<unknown>;
        }) => Promise<unknown>;
        set: (
          ref: { path: string },
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => void;
        update: (ref: { path: string }, data: Record<string, unknown>) => void;
        delete: (ref: { path: string }) => void;
      }) => Promise<T>
    ): Promise<T> {
      const maxAttempts = 5;
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const readDocVersions = new Map<string, number>();
        const readColVersions = new Map<string, number>();
        const pending: Array<{ kind: 'write' | 'delete'; path: string; run: () => void }> = [];
        let hasWritten = false;

        const tx = {
          async get(target: { path?: string; __colPath?: string; get: () => Promise<unknown> }) {
            if (hasWritten) {
              throw new Error(
                'Firestore transactions require all reads to be executed before all writes.'
              );
            }
            if (typeof target.path === 'string') {
              const v = docVersions.get(target.path) ?? 0;
              const res = await target.get();
              if (!readDocVersions.has(target.path)) {
                readDocVersions.set(target.path, v);
              }
              return res;
            }
            if (typeof target.__colPath === 'string') {
              const cv = colVersions.get(target.__colPath) ?? 0;
              const res = await target.get();
              if (!readColVersions.has(target.__colPath)) {
                readColVersions.set(target.__colPath, cv);
              }
              return res;
            }
            return target.get();
          },
          set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
            hasWritten = true;
            assertNoUndefined(data, ref.path);
            pending.push({
              kind: 'write',
              path: ref.path,
              run: () => {
                setDocInternal(ref.path, applyMerge(docs.get(ref.path), data, opts?.merge));
              },
            });
          },
          update(ref: { path: string }, data: Record<string, unknown>) {
            hasWritten = true;
            assertNoUndefined(data, ref.path);
            pending.push({
              kind: 'write',
              path: ref.path,
              run: () => {
                setDocInternal(ref.path, applyMerge(docs.get(ref.path) ?? {}, data, true));
              },
            });
          },
          delete(ref: { path: string }) {
            hasWritten = true;
            pending.push({
              kind: 'delete',
              path: ref.path,
              run: () => {
                deleteDocInternal(ref.path);
              },
            });
          },
        };

        const result = await fn(tx);

        if (pending.length > 500) {
          throw new Error(
            `Firestore 500-operation transaction limit exceeded (${pending.length})`
          );
        }

        const hasDeleteOp = pending.some((p) => p.kind === 'delete');
        const paths = pending.map((p) => p.path);

        if (onBeforeTransactionCommit && pending.length > 0) {
          await onBeforeTransactionCommit({
            attempt,
            opCount: pending.length,
            hasDeleteOp,
            paths,
          });
        }

        if (hasDeleteOp && onBeforeBatchCommit) {
          await onBeforeBatchCommit(pending.length, paths);
        }

        let hasConflict = false;
        for (const [docPath, seenVersion] of readDocVersions.entries()) {
          if ((docVersions.get(docPath) ?? 0) !== seenVersion) {
            hasConflict = true;
            break;
          }
        }
        if (!hasConflict) {
          for (const [colPath, seenColVersion] of readColVersions.entries()) {
            if ((colVersions.get(colPath) ?? 0) !== seenColVersion) {
              hasConflict = true;
              break;
            }
          }
        }

        if (hasConflict) {
          if (attempt === maxAttempts) {
            const abortErr = new Error('10 ABORTED: Transaction contention.') as Error & {
              code?: string;
            };
            abortErr.code = '10';
            throw abortErr;
          }
          continue;
        }

        if (hasDeleteOp && failNextBatchCommitError) {
          const err = failNextBatchCommitError;
          failNextBatchCommitError = null;
          throw err;
        }

        for (const op of pending) {
          if (op.kind === 'delete') checkDeleteFail(op.path);
          else checkWriteFail(op.path);
        }

        if (hasDeleteOp) {
          committedBatchSizes.push(pending.length);
        }

        for (const op of pending) {
          op.run();
        }
        return result;
      }
      throw new Error('Unreachable transaction loop exit');
    },
  };

  return {
    db,
    docs,
    committedBatchSizes,
    setFailReadsPrefix(prefix: string | null) {
      failReadsPrefix = prefix;
    },
    setFailWritesPrefix(prefix: string | null) {
      failWritesPrefix = prefix;
    },
    setFailDeletesPrefix(prefix: string | null) {
      failDeletesPrefix = prefix;
    },
    setFailNextBatchCommit(err: Error | null) {
      failNextBatchCommitError = err;
    },
    setOnBeforeBatchCommit(
      hook: ((opCount: number, paths: string[]) => Promise<void>) | null
    ) {
      onBeforeBatchCommit = hook;
    },
    setOnBeforeTransactionCommit(
      hook: ((ctx: FakeTransactionCommitContext) => Promise<void>) | null
    ) {
      onBeforeTransactionCommit = hook;
    },
  };
}

function buildSavedScenario(uid: string, challengeId: string, nowIso: string): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 8).toUpperCase()}`,
    ownerUid: uid,
    version: 1,
    generatedAt: nowIso,
    source: 'live_generated',
    title: 'Suspicious OAuth Consent Phishing Investigation',
    domain: 'Identity & Access Management (IAM)',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Corporate Identity Federation',
    briefing: 'Investigate suspicious OAuth consent grant activity.',
    objective: 'Identify the malicious application and containment step.',
    evidence: [
      {
        id: 'ev-1',
        category: 'IdP Audit Log',
        label: 'oauth_grants.log',
        content: '2026-12-22T10:00:00Z grant app=evil-sync scope=Mail.ReadWrite',
      },
    ],
    topology: null,
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    maxScore: 1350,
    hints: ['Inspect oauth_grants.log', 'Check OAuth scopes', 'Revoke evil-sync grant'],
    expectedAnswer: 'evil-sync OAuth application',
    evaluationCriteria: ['Identify evil-sync'],
    explanation: 'evil-sync obtained unauthorized OAuth consent.',
    stepByStepExplanation: ['Review IdP log', 'Revoke consent token'],
    keyEvidenceSupportingSolution: ['ev-1'],
    cybersecurityConcepts: ['Illicit Consent Grant'],
    defensiveRecommendations: ['Restrict user consent to verified publishers'],
  };
}

describe('Phase 1.11 — Secure Account Deletion Backend (POST /api/account/delete)', () => {
  const tempDirs: string[] = [];
  let nowMs = Math.floor(Date.now() / 1000) * 1000;
  let nowSec = Math.floor(nowMs / 1000);

  const stubGemini: GeminiGateway = {
    async generateScenario() {
      throw new Error('Unexpected Gemini scenario generation call in account deletion test');
    },
    async askTutorStream() {
      return {
        reply: 'Check the authentication timestamps in the evidence panel.',
        tokensUsed: 35,
        promptTokens: 20,
        candidateTokens: 15,
        model: 'stub-tutor',
      };
    },
  };

  const makeTempDir = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase111-'));
    tempDirs.push(dir);
    return dir;
  };

  beforeEach(() => {
    nowMs = Math.floor(Date.now() / 1000) * 1000;
    nowSec = Math.floor(nowMs / 1000);
    fakeAdminState.firestore = null;
    fakeAdminState.authGetUser.mockReset();
    fakeAdminState.authDeleteUser.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  function createFakeAuthAdmin(initialUsers: string[] = []): {
    authAdmin: AccountDeletionAuthAdmin;
    existingAuthUsers: Set<string>;
    deletedCalls: string[];
    verifyCalls: string[];
    setVerifyError: (err: Error | null) => void;
    setDeleteErrorOnce: (err: Error | null) => void;
  } {
    const existingAuthUsers = new Set<string>(initialUsers);
    const deletedCalls: string[] = [];
    const verifyCalls: string[] = [];
    let verifyError: Error | null = null;
    let deleteErrorOnce: Error | null = null;

    const authAdmin: AccountDeletionAuthAdmin = {
      async verifyCapability(uid: string) {
        verifyCalls.push(uid);
        if (verifyError) throw verifyError;
        return { available: true as const, userExists: existingAuthUsers.has(uid) };
      },
      async deleteUser(uid: string) {
        deletedCalls.push(uid);
        if (deleteErrorOnce) {
          const err = deleteErrorOnce;
          deleteErrorOnce = null;
          throw err;
        }
        const existed = existingAuthUsers.delete(uid);
        return { deleted: existed, alreadyDeleted: !existed };
      },
    };

    return {
      authAdmin,
      existingAuthUsers,
      deletedCalls,
      verifyCalls,
      setVerifyError(err) {
        verifyError = err;
      },
      setDeleteErrorOnce(err) {
        deleteErrorOnce = err;
      },
    };
  }

  function buildTokenVerifier(customUsers?: Record<string, AuthenticatedUser>): TokenVerifier {
    const users: Record<string, AuthenticatedUser> = {
      'token-alice-fresh': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: nowSec - 15,
        signInProvider: 'google.com',
      },
      'token-alice-5m-exact': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: nowSec - 300,
        signInProvider: 'google.com',
      },
      'token-alice-stale': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: nowSec - 301,
        signInProvider: 'google.com',
      },
      'token-alice-future': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: nowSec + 5,
        signInProvider: 'google.com',
      },
      'token-alice-missing-authtime': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: null,
        signInProvider: 'google.com',
      },
      'token-alice-zero-authtime': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: 0,
        signInProvider: 'google.com',
      },
      'token-alice-negative-authtime': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: -42,
        signInProvider: 'google.com',
      },
      'token-alice-nan-authtime': {
        uid: 'uid-alice',
        email: 'alice.secret@example.com',
        emailVerified: true,
        name: 'Alice Analyst',
        authTimeSeconds: Number.NaN,
        signInProvider: 'google.com',
      },
      'token-anon': {
        uid: 'uid-anon-guest',
        email: null,
        emailVerified: false,
        name: null,
        authTimeSeconds: nowSec - 5,
        signInProvider: 'anonymous',
      },
      'token-bob-fresh': {
        uid: 'uid-bob',
        email: 'bob@example.com',
        emailVerified: true,
        name: 'Bob Defender',
        authTimeSeconds: nowSec - 10,
        signInProvider: 'google.com',
      },
      'token-admin-fresh': {
        uid: 'uid-admin-operator',
        email: '1991luzhang@gmail.com',
        emailVerified: true,
        name: 'Bootstrapped Admin',
        authTimeSeconds: nowSec - 10,
        signInProvider: 'google.com',
      },
      'token-dev-fresh': {
        uid: 'uid-dev-operator',
        email: 'dev@breachroom.internal',
        emailVerified: true,
        name: 'Developer Account',
        authTimeSeconds: nowSec - 10,
        signInProvider: 'google.com',
      },
      ...(customUsers ?? {}),
    };

    return async (token: string): Promise<AuthenticatedUser> => {
      const found = users[token];
      if (!found) {
        throw new Error('Invalid or expired Firebase ID token');
      }
      return { ...found };
    };
  }

  async function buildFirestoreAppHarness(opts?: {
    initialAuthUsers?: string[];
    customUsers?: Record<string, AuthenticatedUser>;
    existingFakeFs?: ReturnType<typeof makeFakeAdminFirestore>;
    existingStore?: PersistenceStore;
    existingAuthHarness?: ReturnType<typeof createFakeAuthAdmin>;
    accountDeletionEnabled?: boolean;
  }) {
    const tmpDir = makeTempDir();
    const fakeFs = opts?.existingFakeFs ?? makeFakeAdminFirestore();
    fakeAdminState.firestore = fakeFs.db;

    const config = loadServerConfig({
      dataDir: tmpDir,
      firestoreAdminEnabled: true,
      accountDeletionEnabled: opts?.accountDeletionEnabled ?? true,
      firebaseProjectId: 'ringed-bus-f6t0w',
      firebaseDatabaseId: 'ai-studio-breachroom-test',
      geminiApiKey: 'super-secret-gemini-api-key-999111',
      scenarioSealSecret: 'super-secret-scenario-seal-key-888222',
      adminEmails: ['1991luzhang@gmail.com'],
      developerEmails: ['dev@breachroom.internal'],
      poolAutoReplenishEnabled: false,
    });

    const store = opts?.existingStore ?? (await createPersistenceStore(config));
    expect(store.mode).toBe('firestore-admin');

    const authHarness =
      opts?.existingAuthHarness ??
      createFakeAuthAdmin(
        opts?.initialAuthUsers ?? [
          'uid-alice',
          'uid-bob',
          'uid-admin-operator',
          'uid-dev-operator',
        ]
      );

    const logger = new StructuredLogger(true);
    const capturedLogs: Array<{ level: string; event: string; fields: Record<string, unknown> }> = [];
    vi.spyOn(logger, 'info').mockImplementation((event, fields) => {
      capturedLogs.push({ level: 'info', event, fields: { ...(fields ?? {}) } });
    });
    vi.spyOn(logger, 'warn').mockImplementation((event, fields) => {
      capturedLogs.push({ level: 'warn', event, fields: { ...(fields ?? {}) } });
    });
    vi.spyOn(logger, 'error').mockImplementation((event, fields) => {
      capturedLogs.push({ level: 'error', event, fields: { ...(fields ?? {}) } });
    });

    const metrics = new MetricsRegistry();
    const { app } = await createApp({
      config,
      store,
      gemini: stubGemini,
      tokenVerifier: buildTokenVerifier(opts?.customUsers),
      accountDeletionAuthAdmin: authHarness.authAdmin,
      logger,
      metrics,
      enableFrontendMiddleware: false,
      nowFn: () => nowMs,
    });

    return {
      app,
      config,
      store,
      fakeFs,
      authHarness,
      capturedLogs,
      metrics,
    };
  }

  it('rejects unauthenticated requests, invalid tokens, guest eligibility tokens, and anonymous Firebase tokens with Cache-Control: no-store', async () => {
    const { app, fakeFs, authHarness } = await buildFirestoreAppHarness();
    const docsBefore = fakeFs.docs.size;

    // 1. Unauthenticated request
    const unauthRes = await request(app)
      .post('/api/account/delete')
      .send({ confirmAccountDeletion: true });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers['cache-control']).toBe('no-store');

    // 2. Invalid / expired Bearer token
    const invalidTokenRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer expired-or-forged-jwt')
      .send({ confirmAccountDeletion: true });
    expect(invalidTokenRes.status).toBe(401);
    expect(invalidTokenRes.headers['cache-control']).toBe('no-store');

    // 3. Guest session carrying a valid X-Eligibility-Token (no Firebase Auth token)
    const guestAccept = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(guestAccept.status).toBe(200);
    const guestToken = guestAccept.body.guestToken as string;
    expect(guestToken).toBeTruthy();

    const guestDeleteRes = await request(app)
      .post('/api/account/delete')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken)
      .send({ confirmAccountDeletion: true });
    expect(guestDeleteRes.status).toBe(401);
    expect(guestDeleteRes.headers['cache-control']).toBe('no-store');

    // 4. Anonymous Firebase Auth provider token
    const anonRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-anon')
      .send({ confirmAccountDeletion: true });
    expect(anonRes.status).toBe(403);
    expect(anonRes.body.errorCode).toBe('guest_account_not_supported');
    expect(anonRes.headers['cache-control']).toBe('no-store');

    expect(authHarness.deletedCalls).toEqual([]);
    // Only the guest eligibility + guest eligibility rate-limit docs were added by guestAccept
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect(fakeFs.docs.size).toBeGreaterThanOrEqual(docsBefore);
  });

  it('requires explicit strict boolean confirmAccountDeletion: true before modifying any data', async () => {
    const { app, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-alice').set({ callsign: 'ALICE_SEC' });

    const invalidPayloads: unknown[] = [
      {},
      { confirmAccountDeletion: false },
      { confirmAccountDeletion: 'true' },
      { confirmAccountDeletion: 1 },
      { confirmAccountDeletion: null },
      { confirmAccountDeletion: { confirmed: true } },
    ];

    for (const payload of invalidPayloads) {
      const res = await request(app)
        .post('/api/account/delete')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send(payload as object);
      expect(res.status).toBe(400);
      expect(res.body.errorCode).toBe('deletion_confirmation_required');
      expect(res.headers['cache-control']).toBe('no-store');
    }

    expect((await fakeFs.db.collection('users').doc('uid-alice').get()).exists).toBe(true);
    expect(authHarness.verifyCalls).toEqual([]);
    expect(authHarness.deletedCalls).toEqual([]);
  });

  it('enforces verified recent auth_time within 5 minutes (rejects missing, 0, negative, NaN, future-dated, and stale auth_time before modifying data, and accepts exact 300s boundary)', async () => {
    const { app, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-alice').set({ callsign: 'ALICE_SEC' });

    const rejectedTokens = [
      'token-alice-missing-authtime',
      'token-alice-zero-authtime',
      'token-alice-negative-authtime',
      'token-alice-nan-authtime',
      'token-alice-future',
      'token-alice-stale',
    ];

    for (const tok of rejectedTokens) {
      const res = await request(app)
        .post('/api/account/delete')
        .set('Authorization', `Bearer ${tok}`)
        .send({ confirmAccountDeletion: true });
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('recent_login_required');
      expect(res.headers['cache-control']).toBe('no-store');
    }

    // Zero mutations occurred during any rejected auth_time attempt
    expect((await fakeFs.db.collection('users').doc('uid-alice').get()).exists).toBe(true);
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect(authHarness.deletedCalls).toEqual([]);

    // Exact 5-minute (300s) boundary is accepted
    const exactBoundaryRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-5m-exact')
      .send({ confirmAccountDeletion: true });
    expect(exactBoundaryRes.status).toBe(200);
    expect(exactBoundaryRes.body).toMatchObject({
      deleted: true,
      status: 'completed',
    });
    expect((await fakeFs.db.collection('users').doc('uid-alice').get()).exists).toBe(false);
    expect(authHarness.deletedCalls).toEqual(['uid-alice']);
  });

  it('prevents normal users, administrators, and developer-entitled accounts from deleting another user via body or query UID fields', async () => {
    const { app, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-bob').set({ callsign: 'BOB_SAFE' });
    await fakeFs.db.collection('userCampaignProgress').doc('uid-bob').set({
      uid: 'uid-bob',
      callsign: 'BOB_SAFE',
      completedRooms: { '1': { bestScore: 950, verified: true } },
    });

    const callerTokens = ['token-alice-fresh', 'token-admin-fresh', 'token-dev-fresh'];
    for (const token of callerTokens) {
      const bodyAttempts = [
        { confirmAccountDeletion: true, uid: 'uid-bob' },
        { confirmAccountDeletion: true, targetUid: 'uid-bob' },
        { confirmAccountDeletion: true, userId: 'uid-bob' },
        { confirmAccountDeletion: true, accountId: 'uid-bob' },
        { confirmAccountDeletion: true, deleteUid: 'uid-bob' },
      ];
      for (const body of bodyAttempts) {
        const res = await request(app)
          .post('/api/account/delete')
          .set('Authorization', `Bearer ${token}`)
          .send(body);
        expect(res.status).toBe(403);
        expect(res.body.errorCode).toBe('forbidden_target_uid');
      }

      const queryRes = await request(app)
        .post('/api/account/delete?uid=uid-bob&targetUid=uid-bob')
        .set('Authorization', `Bearer ${token}`)
        .send({ confirmAccountDeletion: true });
      expect(queryRes.status).toBe(403);
      expect(queryRes.body.errorCode).toBe('forbidden_target_uid');
    }

    // Bob's Firestore profile, campaign progress, and Auth user remain 100% untouched
    expect((await fakeFs.db.collection('users').doc('uid-bob').get()).exists).toBe(true);
    expect((await fakeFs.db.collection('userCampaignProgress').doc('uid-bob').get()).exists).toBe(
      true
    );
    expect(authHarness.existingAuthUsers.has('uid-bob')).toBe(true);
    expect(authHarness.deletedCalls).toEqual([]);
  });

  it('allows an account with missing or outdated Terms of Use / Privacy Policy acceptance to delete itself, and succeeds cleanly on an empty account', async () => {
    const { app, store, fakeFs, authHarness } = await buildFirestoreAppHarness();

    // Outdated legal acceptance blocks gameplay routes with 403 eligibility_required...
    await store.saveUserLegalAcceptance({
      uid: 'uid-alice',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: '2025-01-01',
      privacyVersion: '2025-01-01',
      acceptedAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
    });

    const blockedGameplayRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({});
    expect(blockedGameplayRes.status).toBe(403);
    expect(blockedGameplayRes.body.errorCode).toBe('eligibility_required');

    // ...yet POST /api/account/delete succeeds without requiring latest legal acceptance!
    const deleteAliceRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(deleteAliceRes.status).toBe(200);
    expect(deleteAliceRes.body.deleted).toBe(true);
    expect(
      (
        await fakeFs.db
          .collection('users')
          .doc('uid-alice')
          .collection('private')
          .doc('legalAcceptance')
          .get()
      ).exists
    ).toBe(false);

    // Bob has ZERO Firestore documents in any collection (completely empty account)
    const deleteEmptyBobRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-bob-fresh')
      .send({ confirmAccountDeletion: true });
    expect(deleteEmptyBobRes.status).toBe(200);
    expect(deleteEmptyBobRes.body).toMatchObject({
      deleted: true,
      status: 'completed',
    });
    expect(authHarness.existingAuthUsers.has('uid-bob')).toBe(false);
  });

  it('deletes all user-owned records across every Firestore collection, subcollection, nested tutorThreads/messages, and hashed subjectKey docs while preserving other users, shared pools, guest sessions, global budgets, and emitting zero PII/secrets in logs', async () => {
    const { app, store, fakeFs, authHarness, capturedLogs } = await buildFirestoreAppHarness();
    const nowIso = new Date(nowMs).toISOString();

    const aliceChallengeId = '11111111-1111-4111-8111-111111111111';
    const bobChallengeId = '22222222-2222-4222-8222-222222222222';
    const aliceSecretNote = 'SENSITIVE_INVESTIGATION_NOTE_DO_NOT_LOG_9481';
    const aliceSecretChat = 'SENSITIVE_TUTOR_PROMPT_DO_NOT_LOG_7732';

    // 1. Seed Alice across EVERY user-owned collection & subcollection
    const aliceRef = fakeFs.db.collection('users').doc('uid-alice');
    await aliceRef.set({
      uid: 'uid-alice',
      displayName: 'Alice Analyst',
      callsign: 'ALICE_01',
      updatedAt: nowIso,
    });
    await aliceRef.collection('private').doc('info').set({
      email: 'alice.secret@example.com',
      updatedAt: nowIso,
    });
    await store.saveUserLegalAcceptance({
      uid: 'uid-alice',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: nowIso,
      updatedAt: nowIso,
    });
    await aliceRef.collection('progress').doc('campaign').set({
      completedRooms: [1, 2],
      totalScore: 1850,
    });
    await aliceRef.collection('rooms').doc('1').set({
      roomId: 1,
      notes: aliceSecretNote,
      updatedAt: nowIso,
    });
    await aliceRef.collection('savedChallenges').doc(aliceChallengeId).set({
      challengeId: aliceChallengeId,
      notes: aliceSecretNote,
    });
    await aliceRef.collection('dynamicActivity').doc(aliceChallengeId).set({
      uid: 'uid-alice',
      challengeId: aliceChallengeId,
      title: 'Alice Dynamic Challenge',
      status: 'completed',
    });
    await aliceRef.collection('academyProgress').doc('log-analysis-101').set({
      challengeId: 'log-analysis-101',
      completed: true,
      bestScore: 100,
      notes: aliceSecretNote,
    });
    await aliceRef.collection('academyActivity').doc('log-analysis-101').set({
      uid: 'uid-alice',
      challengeId: 'log-analysis-101',
      topicSlug: 'log-analysis',
      status: 'completed',
      completed: true,
    });
    for (const threadId of ['thread-alpha', 'thread-beta']) {
      const threadRef = aliceRef.collection('tutorThreads').doc(threadId);
      await threadRef.set({
        threadKey: threadId,
        mode: 'dynamic',
        updatedAt: nowIso,
      });
      for (let m = 1; m <= 3; m += 1) {
        await threadRef.collection('messages').doc(`msg-${m}`).set({
          role: m % 2 === 1 ? 'user' : 'assistant',
          content: `${aliceSecretChat} (#${m})`,
          createdAt: nowIso,
        });
      }
    }

    // Top-level Campaign + Leaderboard + Migration snapshot
    await store.migrateLocalProgress({
      uid: 'uid-alice',
      callsign: 'ALICE_01',
      guestSnapshotId: 'guest-snap-opaque-101',
      completedRooms: {
        '1': { hintsUsed: 0, mistakes: 0, bestScore: 1000, outcome: 'solved' },
      },
      readIntelIds: ['intel-1'],
    });
    const aliceCampSession = await store.startCampaignSession({
      uid: 'uid-alice',
      roomId: 1,
      nowMs,
    });
    expect(aliceCampSession.session).toBeTruthy();
    await store.saveCampaignRoomDraft({
      uid: 'uid-alice',
      roomId: 1,
      puzzleState: { selectedOption: 'A' },
      notes: aliceSecretNote,
      isReplay: true,
      nowMs,
    });
    await store.updateCallsignAndPublish('uid-alice', 'ALICE_01');
    await fakeFs.db.collection('leaderboard').doc('uid-alice').set({
      uid: 'uid-alice',
      playerId: 'BR-ALICE01',
      callsign: 'ALICE_01',
      totalScore: 1000,
      verifiedRoomsCount: 1,
    });

    // Top-level Dynamic Challenge Library, Sessions, Attempts, Tombstones, Hashed subjectKey docs, Entitlements, RateLimits
    const aliceScenario = buildSavedScenario('uid-alice', aliceChallengeId, nowIso);
    await store.saveGeneratedChallengeToLibrary({
      uid: 'uid-alice',
      scenario: aliceScenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: '33333333-3333-4333-8333-333333333333',
    });
    await store.saveChallengeDraft('uid-alice', aliceChallengeId, {
      answer: aliceSecretNote,
      answerFormat: 'selection',
      notes: aliceSecretNote,
      selectedAnswers: { root_cause: 'opt_a' },
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: nowIso,
      revision: 1,
    });
    await store.createDynamicSession({
      sessionId: '33333333-3333-4333-8333-333333333333',
      challengeId: aliceChallengeId,
      ownerType: 'user',
      ownerId: 'uid-alice',
      createdAt: nowMs,
      expiresAt: nowMs + 3_600_000,
      difficulty: 'Medium',
      domain: aliceScenario.domain,
      title: aliceScenario.title,
      briefing: aliceScenario.briefing,
      objective: aliceScenario.objective,
      evidence: aliceScenario.evidence,
      topology: null,
      investigationFields: aliceScenario.investigationFields,
      gradingRules: aliceScenario.gradingRules,
      hints: aliceScenario.hints,
      hintsRevealed: 0,
      expectedAnswer: aliceScenario.expectedAnswer,
      evaluationCriteria: aliceScenario.evaluationCriteria,
      explanation: aliceScenario.explanation,
      stepByStepExplanation: aliceScenario.stepByStepExplanation,
      keyEvidenceSupportingSolution: aliceScenario.keyEvidenceSupportingSolution,
      cybersecurityConcepts: aliceScenario.cybersecurityConcepts,
      defensiveRecommendations: aliceScenario.defensiveRecommendations,
      maxScore: 1350,
      attemptsUsed: 0,
      maxAttempts: 3,
      bestPointsAwarded: 0,
      gaveUp: false,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });
    await store.recordSavedChallengeAttempt({
      uid: 'uid-alice',
      challengeId: aliceChallengeId,
      sessionId: '33333333-3333-4333-8333-333333333333',
      runMode: 'primary',
      attemptNumber: 1,
      submittedAnswer: aliceSecretNote,
      evaluation: {
        sessionId: '33333333-3333-4333-8333-333333333333',
        resultStatus: 'correct',
        alreadySubmitted: false,
        correct: true,
        completed: true,
        gaveUp: false,
        score: 100,
        scorePercent: 100,
        pointsAwarded: 1350,
        maxScore: 1350,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'Solved accurately.',
        keyPointsCovered: ['Identified evil-sync'],
        keyPointsMissed: [],
        attemptsUsed: 1,
        attemptsRemaining: 2,
        maxAttempts: 3,
        canRetry: false,
        solutionBreakdown: null,
      },
      isFinal: true,
      gaveUp: false,
    });
    await fakeFs.db
      .collection('deletedDynamicChallenges')
      .doc('uid-alice_99999999-9999-4999-8999-999999999999')
      .set({
        uid: 'uid-alice',
        challengeId: '99999999-9999-4999-8999-999999999999',
        deletedAt: nowIso,
      });

    const aliceSubjectHash = crypto
      .createHash('sha256')
      .update('user:uid-alice')
      .digest('hex');
    await fakeFs.db.collection('dynamicStats').doc(aliceSubjectHash).set({
      totalPoints: 1350,
      challengesSolved: 1,
      challengesAttempted: 1,
      averageScorePercent: 100,
      evaluatedSessionsCount: 1,
      totalScorePercentSum: 100,
      updatedAt: nowIso,
    });
    await store.markScenarioCompleted('user:uid-alice', 'Medium', aliceScenario.title);
    await store.markScenarioEncountered('user:uid-alice', 'Medium', aliceScenario.title);
    const genRes = await store.reserveGenerationQuota('user:uid-alice', 10, 50);
    if (genRes.reservationId) {
      await store.commitGenerationQuota('user:uid-alice', genRes.reservationId);
    }
    const tutorRes = await store.reserveTutorQuota('user:uid-alice', 20, 100);
    if (tutorRes.reservationId) {
      await store.commitTutorQuota('user:uid-alice', tutorRes.reservationId);
    }
    await fakeFs.db.collection('entitlements').doc('uid-alice').set({
      uid: 'uid-alice',
      tier: 'pro',
      status: 'active',
      currentPeriodEnd: nowMs + 86_400_000,
      updatedAt: nowIso,
    });
    for (const bucketKey of buildUserRateLimitBucketKeys('uid-alice')) {
      await store.consumeRateLimit(bucketKey, 100, 60_000);
    }

    // 2. Seed Bob (unrelated user), shared validatedFallbackPool, guest session & guest eligibility, and global budgets
    await fakeFs.db.collection('users').doc('uid-bob').set({
      uid: 'uid-bob',
      displayName: 'Bob Defender',
      callsign: 'BOB_99',
    });
    await fakeFs.db
      .collection('users')
      .doc('uid-bob')
      .collection('tutorThreads')
      .doc('thread-bob')
      .collection('messages')
      .doc('msg-1')
      .set({ role: 'user', content: 'Bob private question', createdAt: nowIso });
    await store.migrateLocalProgress({
      uid: 'uid-bob',
      callsign: 'BOB_99',
      guestSnapshotId: 'guest-snap-opaque-202',
      completedRooms: {
        '1': { hintsUsed: 0, mistakes: 0, bestScore: 950, outcome: 'solved' },
      },
      readIntelIds: [],
    });
    await fakeFs.db.collection('leaderboard').doc('uid-bob').set({
      uid: 'uid-bob',
      playerId: 'BR-BOB99',
      callsign: 'BOB_99',
      totalScore: 950,
      verifiedRoomsCount: 1,
    });
    const bobScenario = buildSavedScenario('uid-bob', bobChallengeId, nowIso);
    await store.saveGeneratedChallengeToLibrary({
      uid: 'uid-bob',
      scenario: bobScenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: '55555555-5555-4555-8555-555555555555',
    });
    const bobSubjectHash = crypto.createHash('sha256').update('user:uid-bob').digest('hex');
    await fakeFs.db.collection('dynamicStats').doc(bobSubjectHash).set({
      totalPoints: 900,
      challengesSolved: 1,
      challengesAttempted: 1,
      averageScorePercent: 90,
      evaluatedSessionsCount: 1,
      totalScorePercentSum: 90,
      updatedAt: nowIso,
    });
    await store.consumeRateLimit('account-export:user:uid-bob', 6, 60_000);

    await store.saveValidatedPoolScenario({
      id: 'pool-shared-1',
      difficulty: 'Medium',
      domain: bobScenario.domain,
      title: 'Shared Pool Incident',
      briefing: bobScenario.briefing,
      objective: bobScenario.objective,
      evidence: bobScenario.evidence,
      hints: bobScenario.hints,
      expectedAnswer: bobScenario.expectedAnswer,
      evaluationCriteria: bobScenario.evaluationCriteria,
      explanation: bobScenario.explanation,
      stepByStepExplanation: bobScenario.stepByStepExplanation,
      keyEvidenceSupportingSolution: bobScenario.keyEvidenceSupportingSolution,
      cybersecurityConcepts: bobScenario.cybersecurityConcepts,
      defensiveRecommendations: bobScenario.defensiveRecommendations,
      investigationFields: bobScenario.investigationFields,
      gradingRules: bobScenario.gradingRules,
      validatedAt: nowIso,
      source: 'live_validated',
    });

    await store.createDynamicSession({
      sessionId: '44444444-4444-4444-8444-444444444444',
      challengeId: 'guest-sample-phishing-1',
      ownerType: 'guest',
      ownerId: 'guest:anon-browser-1',
      createdAt: nowMs,
      expiresAt: nowMs + 3_600_000,
      difficulty: 'Easy',
      domain: bobScenario.domain,
      title: 'Guest Sample Session',
      briefing: bobScenario.briefing,
      objective: bobScenario.objective,
      evidence: bobScenario.evidence,
      topology: null,
      investigationFields: bobScenario.investigationFields,
      gradingRules: bobScenario.gradingRules,
      hints: bobScenario.hints,
      hintsRevealed: 0,
      expectedAnswer: bobScenario.expectedAnswer,
      evaluationCriteria: bobScenario.evaluationCriteria,
      explanation: bobScenario.explanation,
      stepByStepExplanation: bobScenario.stepByStepExplanation,
      keyEvidenceSupportingSolution: bobScenario.keyEvidenceSupportingSolution,
      cybersecurityConcepts: bobScenario.cybersecurityConcepts,
      defensiveRecommendations: bobScenario.defensiveRecommendations,
      maxScore: 1000,
      attemptsUsed: 0,
      maxAttempts: 3,
      bestPointsAwarded: 0,
      gaveUp: false,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });
    await store.saveGuestEligibility({
      tokenHash: 'guest-token-hash-keep-1',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: nowIso,
      expiresAt: new Date(nowMs + 86_400_000).toISOString(),
      expiresAtMs: nowMs + 86_400_000,
    });
    await store.reserveGlobalGeminiAttemptBudget(
      {
        dailyRequestLimit: 500,
        monthlyRequestLimit: 5000,
        dailyTokenLimit: 500_000,
        monthlyTokenLimit: 5_000_000,
      },
      1000
    );
    await store.reserveGlobalFeedbackQuota(50);

    // 3. Execute Alice account deletion
    const deleteRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(deleteRes.status).toBe(200);
    expect(deleteRes.headers['cache-control']).toBe('no-store');
    expect(deleteRes.body).toMatchObject({
      deleted: true,
      status: 'completed',
    });

    // 4. Verify complete removal of every Alice record (including nested messages, hashed subjectKey docs, rateLimits, and Auth)
    const verification = await store.verifyUserAccountDataDeleted('uid-alice');
    expect(verification).toEqual({ verified: true, remainingLocations: [] });
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(false);

    for (const docPath of fakeFs.docs.keys()) {
      expect(docPath.startsWith('users/uid-alice')).toBe(false);
    }
    for (const bucketKey of buildUserRateLimitBucketKeys('uid-alice')) {
      const rlHash = crypto.createHash('sha256').update(bucketKey).digest('hex');
      expect(fakeFs.docs.has(`rateLimits/${rlHash}`)).toBe(false);
    }

    // Claimed guest snapshot remains claimed (anti-double-import) but Alice's UID is scrubbed to 'deleted'
    expect(fakeFs.docs.get('claimedGuestSnapshots/guest-snap-opaque-101')?.claimedByUid).toBe(
      'deleted'
    );

    // 5. Verify Bob's records, shared validatedFallbackPool, guest session/token, global budgets, and Academy catalog remain 100% intact
    expect((await fakeFs.db.collection('users').doc('uid-bob').get()).exists).toBe(true);
    expect(
      (
        await fakeFs.db
          .collection('users')
          .doc('uid-bob')
          .collection('tutorThreads')
          .doc('thread-bob')
          .collection('messages')
          .doc('msg-1')
          .get()
      ).exists
    ).toBe(true);
    expect((await fakeFs.db.collection('leaderboard').doc('uid-bob').get()).exists).toBe(true);
    const bobLookup = await store.getSavedChallengeForOwner('uid-bob', bobChallengeId);
    expect(bobLookup.status).toBe('ok');
    expect((await store.getDynamicStats('user:uid-bob')).totalPoints).toBe(900);
    expect(fakeFs.docs.get('claimedGuestSnapshots/guest-snap-opaque-202')?.claimedByUid).toBe(
      'uid-bob'
    );
    expect(authHarness.existingAuthUsers.has('uid-bob')).toBe(true);

    expect((await store.getValidatedPoolScenarios()).map((s) => s.id)).toContain('pool-shared-1');
    expect(
      await store.getDynamicSessionById(
        '44444444-4444-4444-8444-444444444444',
        'guest',
        'guest:anon-browser-1',
        nowMs
      )
    ).not.toBeNull();
    expect(await store.getGuestEligibilityByHash('guest-token-hash-keep-1')).not.toBeNull();
    expect((await store.getGlobalGeminiUsage()).dailyRequests).toBeGreaterThanOrEqual(1);
    expect((await store.getGlobalFeedbackUsage(50)).used).toBe(1);

    const academyCatalogRes = await request(app).get('/api/academy/catalog');
    expect(academyCatalogRes.status).toBe(200);
    expect(Array.isArray(academyCatalogRes.body.topics)).toBe(true);

    // 6. Audit every captured log entry for zero PII, zero tokens, zero notes/chat, and zero server secrets
    const serializedLogs = JSON.stringify(capturedLogs);
    expect(serializedLogs).toContain('account_deletion_completed');
    expect(serializedLogs).not.toContain('uid-alice');
    expect(serializedLogs).not.toContain('alice.secret@example.com');
    expect(serializedLogs).not.toContain('token-alice-fresh');
    expect(serializedLogs).not.toContain(aliceSecretNote);
    expect(serializedLogs).not.toContain(aliceSecretChat);
    expect(serializedLogs).not.toContain('super-secret-gemini-api-key-999111');
    expect(serializedLogs).not.toContain('super-secret-scenario-seal-key-888222');

    // Persistent /accountDeletions/{uid} anti-resurrection status record contains zero PII
    const deletionGuardDoc = fakeFs.docs.get('accountDeletions/uid-alice');
    expect(deletionGuardDoc?.status).toBe('completed');
    expect(JSON.stringify(deletionGuardDoc)).not.toContain('alice.secret@example.com');
    expect(JSON.stringify(deletionGuardDoc)).not.toContain('ALICE_01');
  });

  it('chunks large accounts (>500 documents across nested tutorThreads/messages and subcollections) safely within <= 400 operations per Firestore batch', async () => {
    const { app, store, fakeFs } = await buildFirestoreAppHarness();
    const nowIso = new Date(nowMs).toISOString();
    const aliceRef = fakeFs.db.collection('users').doc('uid-alice');
    await aliceRef.set({ uid: 'uid-alice', callsign: 'BULK_TEST' });

    // Seed 3 tutorThreads with 310 messages each = 930 message docs + 3 thread docs + 25 academy docs = 959+ docs
    for (let t = 1; t <= 3; t += 1) {
      const threadRef = aliceRef.collection('tutorThreads').doc(`thread-${t}`);
      await threadRef.set({ threadKey: `thread-${t}`, updatedAt: nowIso });
      for (let m = 1; m <= 310; m += 1) {
        await threadRef.collection('messages').doc(`msg-${m}`).set({
          role: 'user',
          content: `Message ${m}`,
          createdAt: nowIso,
        });
      }
    }
    for (let a = 1; a <= 25; a += 1) {
      await aliceRef.collection('academyProgress').doc(`academy-${a}`).set({
        challengeId: `academy-${a}`,
        completed: true,
      });
    }

    fakeFs.committedBatchSizes.length = 0;

    const res = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(res.status).toBe(200);
    expect(res.body.deleted).toBe(true);

    expect(fakeFs.committedBatchSizes.length).toBeGreaterThanOrEqual(3);
    const maxBatchSize = Math.max(...fakeFs.committedBatchSizes);
    expect(maxBatchSize).toBeLessThanOrEqual(FIRESTORE_DELETE_BATCH_SIZE);

    const verification = await store.verifyUserAccountDataDeleted('uid-alice');
    expect(verification).toEqual({ verified: true, remainingLocations: [] });
    for (const key of fakeFs.docs.keys()) {
      expect(key.startsWith('users/uid-alice')).toBe(false);
    }
  });

  it('prevents concurrent deletion races and blocks gameplay/AI/profile writes across multiple instances and server restarts during and after deletion', async () => {
    const harnessA = await buildFirestoreAppHarness();
    const { app: appInstanceA, store, fakeFs, authHarness } = harnessA;
    // Simulate a second concurrent Cloud Run instance sharing the same Firestore persistence store
    const { app: appInstanceB } = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingStore: store,
      existingAuthHarness: authHarness,
    });

    const nowIso = new Date(nowMs).toISOString();
    await store.saveUserLegalAcceptance({
      uid: 'uid-alice',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: nowIso,
      updatedAt: nowIso,
    });
    await fakeFs.db.collection('users').doc('uid-alice').set({ uid: 'uid-alice', callsign: 'RACE' });

    // Pause primary deletion mid-batch while lease is active in Firestore
    let notifyMidDeletion!: () => void;
    const midDeletionReached = new Promise<void>((resolve) => {
      notifyMidDeletion = resolve;
    });
    let releaseMidDeletion!: () => void;
    const allowDeletionToFinish = new Promise<void>((resolve) => {
      releaseMidDeletion = resolve;
    });
    let interceptedOnce = false;
    fakeFs.setOnBeforeBatchCommit(async () => {
      if (!interceptedOnce) {
        interceptedOnce = true;
        notifyMidDeletion();
        await allowDeletionToFinish;
      }
    });

    const primaryDeletePromise = request(appInstanceA)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true })
      .then((r) => r);

    await midDeletionReached;

    // 1. Concurrent POST /api/account/delete on Instance B is rejected with 409 lease conflict
    const concurrentDeleteRes = await request(appInstanceB)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(concurrentDeleteRes.status).toBe(409);
    expect(concurrentDeleteRes.body.errorCode).toBe('account_deletion_in_progress');
    expect(Number(concurrentDeleteRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // 2. Concurrent gameplay, AI Assistant, eligibility, leaderboard, and export requests on Instance B are blocked (409)
    const blockedRoutesWhileInProgress = await Promise.all([
      request(appInstanceB)
        .post('/api/campaign/rooms/1/session')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({}),
      request(appInstanceB)
        .put('/api/campaign/rooms/1/draft')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({ puzzleState: { answer: 'x' }, isReplay: false }),
      request(appInstanceB)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({ difficulty: 'Easy' }),
      request(appInstanceB)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({ challengeType: 'general', question: 'Help me investigate', stream: false }),
      request(appInstanceB)
        .post('/api/eligibility/accept')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({
          ageConfirmed: true,
          termsAccepted: true,
          termsVersion: CURRENT_TERMS_VERSION,
          privacyVersion: CURRENT_PRIVACY_VERSION,
        }),
      request(appInstanceB)
        .post('/api/leaderboard')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({ callsign: 'RESURRECT' }),
      request(appInstanceB)
        .get('/api/account/export')
        .set('Authorization', 'Bearer token-alice-fresh'),
    ]);
    for (const blockedRes of blockedRoutesWhileInProgress) {
      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.errorCode).toBe('account_deletion_in_progress');
    }

    // Direct store-level write guard also blocks background/late writes with AccountDeletionBlockedError
    await expect(
      store.saveCampaignRoomDraft({
        uid: 'uid-alice',
        roomId: 1,
        puzzleState: { late: true },
        isReplay: false,
        nowMs,
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    fakeFs.setOnBeforeBatchCommit(null);
    releaseMidDeletion();

    const primaryDeleteRes = await primaryDeletePromise;
    expect(primaryDeleteRes.status).toBe(200);
    expect(primaryDeleteRes.body.deleted).toBe(true);

    // 3. Simulate a fresh server restart after completion: a still-unexpired JWT cannot resurrect data
    const { app: appAfterRestart } = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingStore: store,
      existingAuthHarness: authHarness,
    });
    const postDeleteWriteRes = await request(appAfterRestart)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({});
    expect(postDeleteWriteRes.status).toBe(409);
    expect(postDeleteWriteRes.body.errorCode).toBe('account_deletion_in_progress');

    expect(await store.verifyUserAccountDataDeleted('uid-alice')).toEqual({
      verified: true,
      remainingLocations: [],
    });
  });

  it('preserves Firebase Auth login when Firestore deletion or Step 8 verification fails, supports safe idempotent retries across storage/verification/Auth/expired-lease failures, and cleans up expired deletion guards', async () => {
    const { app, store, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-alice').set({ uid: 'uid-alice', callsign: 'RETRY' });
    await fakeFs.db.collection('leaderboard').doc('uid-alice').set({
      uid: 'uid-alice',
      callsign: 'RETRY',
      totalScore: 500,
    });

    // Case A: Firestore batch commit fails mid-deletion -> 503 retryable, Auth user NOT deleted
    fakeFs.setFailNextBatchCommit(new Error('Transient Firestore network deadline exceeded'));
    const storageFailRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(storageFailRes.status).toBe(503);
    expect(storageFailRes.body.retryable).toBe(true);
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(true);
    expect((await store.getAccountDeletionStatus('uid-alice'))?.status).toBe('failed');

    // Case B: Step 8 post-delete verification detects unexpected remaining record -> 503 account_deletion_incomplete, Auth user STILL NOT deleted
    vi.spyOn(store, 'verifyUserAccountDataDeleted').mockResolvedValueOnce({
      verified: false,
      remainingLocations: ['users.tutorThreads'],
    });
    const verifyFailRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(verifyFailRes.status).toBe(503);
    expect(verifyFailRes.body.errorCode).toBe('account_deletion_incomplete');
    expect(verifyFailRes.body.retryable).toBe(true);
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(true);

    // Case C: Step 9 Firebase Auth deleteUser fails transiently -> 503 account_deletion_auth_failed, retryable
    authHarness.setDeleteErrorOnce(
      new AccountDeletionAuthFailureError('Temporary Firebase Auth backend unavailable')
    );
    const authFailRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(authFailRes.status).toBe(503);
    expect(authFailRes.body.errorCode).toBe('account_deletion_auth_failed');
    expect(authFailRes.body.retryable).toBe(true);
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(true);

    // Case D: Retry succeeds end-to-end (200) and removes Firebase Auth user
    const retrySuccessRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(retrySuccessRes.status).toBe(200);
    expect(retrySuccessRes.body).toMatchObject({
      deleted: true,
      status: 'completed',
    });
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(false);

    // Case E: Repeat idempotent call after completion returns 200 alreadyDeleted: true without recreating any rateLimits doc
    const idempotentRepeatRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(idempotentRepeatRes.status).toBe(200);
    expect(idempotentRepeatRes.body).toMatchObject({
      deleted: true,
      alreadyDeleted: true,
      status: 'completed',
    });
    const deleteRlHash = crypto
      .createHash('sha256')
      .update('account-delete:user:uid-alice')
      .digest('hex');
    expect(fakeFs.docs.has(`rateLimits/${deleteRlHash}`)).toBe(false);

    // Case F: Crashed stale in_progress lease on Bob expires after ACCOUNT_DELETION_LEASE_TTL_MS and is taken over cleanly
    await fakeFs.db.collection('accountDeletions').doc('uid-bob').set({
      status: 'in_progress',
      leaseId: 'crashed-instance-lease',
      leaseExpiresAtMs: nowMs + ACCOUNT_DELETION_LEASE_TTL_MS,
      attemptCount: 1,
      lastStage: 'deleting_subcollections',
      startedAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
      completedAt: null,
      expiresAtMs: nowMs + 86_400_000,
      expiresAtTimestamp: new Date(nowMs + 86_400_000),
    });
    nowMs += ACCOUNT_DELETION_LEASE_TTL_MS + 1_000;
    nowSec = Math.floor(nowMs / 1000);
    const { app: bobRecoveryApp } = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingStore: store,
      existingAuthHarness: authHarness,
    });
    const bobTakeoverRes = await request(bobRecoveryApp)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-bob-fresh')
      .send({ confirmAccountDeletion: true });
    expect(bobTakeoverRes.status).toBe(200);
    expect(bobTakeoverRes.body.deleted).toBe(true);

    // Case G: cleanupExpiredRecords removes expired /accountDeletions TTL docs while keeping active ones
    await store.cleanupExpiredRecords({ nowMs: nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS + 5_000 });
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect(fakeFs.docs.has('accountDeletions/uid-bob')).toBe(false);
  });

  it('fails safely with 503 account_deletion_unavailable in Preview (local-atomic) mode and when Admin IAM permissions are missing without deleting any local or cloud data, and enforces 429 rate limiting', async () => {
    // 1. Preview / LocalAtomicStore mode (FIRESTORE_ADMIN_ENABLED=false)
    const previewDir = makeTempDir();
    const previewConfig = loadServerConfig({
      dataDir: previewDir,
      firestoreAdminEnabled: false,
      firebaseProjectId: 'ringed-bus-f6t0w',
      poolAutoReplenishEnabled: false,
    });
    const localStore = new LocalAtomicStore(previewConfig);
    const nowIso = new Date(nowMs).toISOString();
    await localStore.saveUserLegalAcceptance({
      uid: 'uid-alice',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: nowIso,
      updatedAt: nowIso,
    });
    await localStore.migrateLocalProgress({
      uid: 'uid-alice',
      callsign: 'PREVIEW_KEEP',
      completedRooms: {
        '1': { hintsUsed: 0, mistakes: 0, bestScore: 1000, outcome: 'solved' },
      },
      readIntelIds: ['intel-1'],
    });

    const previewAuthHarness = createFakeAuthAdmin(['uid-alice']);
    const { app: previewApp } = await createApp({
      config: previewConfig,
      store: localStore,
      gemini: stubGemini,
      tokenVerifier: buildTokenVerifier(),
      accountDeletionAuthAdmin: previewAuthHarness.authAdmin,
      enableFrontendMiddleware: false,
      nowFn: () => nowMs,
    });

    // First 5 requests in 60s window fail safely with 503 account_deletion_unavailable
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const res = await request(previewApp)
        .post('/api/account/delete')
        .set('Authorization', 'Bearer token-alice-fresh')
        .send({ confirmAccountDeletion: true });
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({
        errorCode: 'account_deletion_unavailable',
        retryable: false,
      });
      expect(res.headers['cache-control']).toBe('no-store');
    }

    // 6th request within 60s hits endpoint-specific 429 rate limit
    const rateLimitedRes = await request(previewApp)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.body.errorCode).toBe('rate_limit_exceeded');
    expect(Number(rateLimitedRes.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // LocalAtomicStore account data & Firebase Auth user remain 100% preserved
    expect((await localStore.getUserProgress('uid-alice'))?.callsign).toBe('PREVIEW_KEEP');
    expect(await localStore.getUserLegalAcceptance('uid-alice')).not.toBeNull();
    expect(previewAuthHarness.deletedCalls).toEqual([]);

    // 2. Firestore mode where Firebase Auth Admin IAM permission (roles/firebaseauth.admin) is missing
    const { app: iamApp, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-bob').set({ uid: 'uid-bob', callsign: 'BOB_IAM' });
    authHarness.setVerifyError(
      new AccountDeletionUnavailableError(
        'Missing roles/firebaseauth.admin permission on service account.',
        { retryable: false }
      )
    );

    const iamFailRes = await request(iamApp)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-bob-fresh')
      .send({ confirmAccountDeletion: true });
    expect(iamFailRes.status).toBe(503);
    expect(iamFailRes.body.errorCode).toBe('account_deletion_unavailable');
    // Pre-flight Step 1 aborted BEFORE acquiring any deletion lease or deleting Bob's Firestore profile!
    expect(fakeFs.docs.has('accountDeletions/uid-bob')).toBe(false);
    expect((await fakeFs.db.collection('users').doc('uid-bob').get()).exists).toBe(true);

    // 3. Firestore mode where Firestore storage capability check fails upfront
    authHarness.setVerifyError(null);
    fakeFs.setFailReadsPrefix('systemHealth');
    const fsPermFailRes = await request(iamApp)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-bob-fresh')
      .send({ confirmAccountDeletion: true });
    expect(fsPermFailRes.status).toBe(503);
    expect(fsPermFailRes.body.errorCode).toBe('account_deletion_unavailable');
    expect(fakeFs.docs.has('accountDeletions/uid-bob')).toBe(false);
    expect((await fakeFs.db.collection('users').doc('uid-bob').get()).exists).toBe(true);
    expect(authHarness.deletedCalls).toEqual([]);
  });

  it('maps firebase-admin/auth user-not-found as idempotent success and PERMISSION_DENIED as AccountDeletionUnavailableError in createFirebaseAccountDeletionAuthAdmin', async () => {
    const adminAdapter = createFirebaseAccountDeletionAuthAdmin({
      firestoreAdminEnabled: true,
      accountDeletionEnabled: true,
      firebaseProjectId: 'ringed-bus-f6t0w',
    });

    const notFoundErr = Object.assign(new Error('There is no user record.'), {
      code: 'auth/user-not-found',
    });
    fakeAdminState.authGetUser.mockRejectedValueOnce(notFoundErr);
    await expect(adminAdapter.verifyCapability('uid-already-gone')).resolves.toEqual({
      available: true,
      userExists: false,
    });

    fakeAdminState.authDeleteUser.mockRejectedValueOnce(notFoundErr);
    await expect(adminAdapter.deleteUser('uid-already-gone')).resolves.toEqual({
      deleted: false,
      alreadyDeleted: true,
    });

    const permErr = Object.assign(
      new Error('Caller does not have permission to access Firebase Auth.'),
      { code: 'auth/insufficient-permission' }
    );
    fakeAdminState.authGetUser.mockRejectedValueOnce(permErr);
    await expect(adminAdapter.verifyCapability('uid-alice')).rejects.toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });

    const disabledFlagAdapter = createFirebaseAccountDeletionAuthAdmin({
      firestoreAdminEnabled: true,
      accountDeletionEnabled: false,
      firebaseProjectId: 'ringed-bus-f6t0w',
    });
    await expect(disabledFlagAdapter.verifyCapability('uid-alice')).rejects.toBeInstanceOf(
      AccountDeletionUnavailableError
    );
    await expect(disabledFlagAdapter.deleteUser('uid-alice')).rejects.toBeInstanceOf(
      AccountDeletionUnavailableError
    );

    const disabledAdapter = createFirebaseAccountDeletionAuthAdmin({
      firestoreAdminEnabled: false,
      firebaseProjectId: 'ringed-bus-f6t0w',
    });
    await expect(disabledAdapter.verifyCapability('uid-alice')).rejects.toBeInstanceOf(
      AccountDeletionUnavailableError
    );
  });

  // -------------------------------------------------------------------------
  // Independent Security & Reliability Review Regression Suite (Issues 1–5)
  // -------------------------------------------------------------------------

  it('Issue 1: keeps in_progress and failed deletion records active indefinitely (across 24 hours, 7 days, cleanup runs, server restarts, and legacy TTL records) while expiring completed tombstones after 2 hours', async () => {
    const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
    const SEVEN_DAYS_MS = 7 * TWENTY_FOUR_HOURS_MS;

    const { store, fakeFs, authHarness } = await buildFirestoreAppHarness({
      initialAuthUsers: ['uid-alice', 'uid-bob', 'uid-legacy-ip', 'uid-legacy-failed'],
    });
    const nowIso = new Date(nowMs).toISOString();
    for (const uid of ['uid-alice', 'uid-bob', 'uid-legacy-ip', 'uid-legacy-failed']) {
      await store.saveUserLegalAcceptance({
        uid,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        acceptedAt: nowIso,
        updatedAt: nowIso,
      });
    }

    // 1. Acquire in_progress record for Alice and mark failed record for Bob
    const aliceLease = await store.acquireAccountDeletionLease('uid-alice', nowMs);
    expect(aliceLease.status).toBe('acquired');
    const bobLease = await store.acquireAccountDeletionLease('uid-bob', nowMs);
    expect(bobLease.status).toBe('acquired');
    if (bobLease.status === 'acquired') {
      await store.markAccountDeletionFailed('uid-bob', bobLease.leaseId, 'deleting_auth_user', nowMs);
    }

    // Verify neither incomplete record has any TTL expiration timestamp assigned
    const rawAliceDoc = fakeFs.docs.get('accountDeletions/uid-alice');
    const rawBobDoc = fakeFs.docs.get('accountDeletions/uid-bob');
    expect(rawAliceDoc?.status).toBe('in_progress');
    expect(rawAliceDoc?.expiresAtMs).toBeNull();
    expect(rawAliceDoc?.expiresAtTimestamp).toBeUndefined();
    expect(rawAliceDoc?.completedExpiresAtTimestamp).toBeUndefined();
    expect(rawBobDoc?.status).toBe('failed');
    expect(rawBobDoc?.expiresAtMs).toBeNull();
    expect(rawBobDoc?.expiresAtTimestamp).toBeUndefined();
    expect(rawBobDoc?.completedExpiresAtTimestamp).toBeUndefined();

    // 2. Also seed legacy incomplete records that carried past expiresAtMs + expiresAtTimestamp
    await fakeFs.db.collection('accountDeletions').doc('uid-legacy-ip').set({
      status: 'in_progress',
      leaseId: 'legacy-crashed-worker',
      leaseExpiresAtMs: nowMs + ACCOUNT_DELETION_LEASE_TTL_MS,
      attemptCount: 1,
      lastStage: 'deleting_subcollections',
      startedAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
      expiresAtMs: nowMs + TWENTY_FOUR_HOURS_MS,
      expiresAtTimestamp: new Date(nowMs + TWENTY_FOUR_HOURS_MS),
    });
    await fakeFs.db.collection('accountDeletions').doc('uid-legacy-failed').set({
      status: 'failed',
      leaseId: null,
      leaseExpiresAtMs: 0,
      attemptCount: 2,
      lastStage: 'deleting_auth_user',
      startedAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
      expiresAtMs: nowMs + TWENTY_FOUR_HOURS_MS,
      expiresAtTimestamp: new Date(nowMs + TWENTY_FOUR_HOURS_MS),
    });

    // 3. Advance clock past 24 hours + 10 minutes, run cleanupExpiredRecords, and restart store & server
    nowMs += TWENTY_FOUR_HOURS_MS + 10 * 60_000;
    nowSec = Math.floor(nowMs / 1000);
    const cleanup24h = await store.cleanupExpiredRecords({ nowMs });
    expect(cleanup24h.deletedAccountDeletionStatuses).toBe(0);

    // Legacy incomplete records were healed in-place (expiresAtMs: null, legacy TTL stripped) and NOT removed
    expect(fakeFs.docs.get('accountDeletions/uid-legacy-ip')?.expiresAtMs).toBeNull();
    expect(fakeFs.docs.get('accountDeletions/uid-legacy-ip')?.expiresAtTimestamp).toBeUndefined();
    expect(fakeFs.docs.get('accountDeletions/uid-legacy-failed')?.expiresAtMs).toBeNull();
    expect(
      fakeFs.docs.get('accountDeletions/uid-legacy-failed')?.expiresAtTimestamp
    ).toBeUndefined();

    // Fresh store & server restart after 24h+
    const restart24h = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingAuthHarness: authHarness,
      customUsers: {
        'token-alice-24h': {
          uid: 'uid-alice',
          email: 'alice@example.com',
          emailVerified: true,
          name: 'Alice',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
        'token-bob-24h': {
          uid: 'uid-bob',
          email: 'bob@example.com',
          emailVerified: true,
          name: 'Bob',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
        'token-legacy-ip-24h': {
          uid: 'uid-legacy-ip',
          email: 'legacy1@example.com',
          emailVerified: true,
          name: 'Legacy IP',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
        'token-legacy-failed-24h': {
          uid: 'uid-legacy-failed',
          email: 'legacy2@example.com',
          emailVerified: true,
          name: 'Legacy Failed',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
      },
    });

    for (const [uid, tok] of [
      ['uid-alice', 'token-alice-24h'],
      ['uid-bob', 'token-bob-24h'],
      ['uid-legacy-ip', 'token-legacy-ip-24h'],
      ['uid-legacy-failed', 'token-legacy-failed-24h'],
    ] as const) {
      expect(await restart24h.store.isAccountDeletionBlocked(uid, nowMs)).toBe(true);
      const writeRes = await request(restart24h.app)
        .post('/api/campaign/rooms/1/session')
        .set('Authorization', `Bearer ${tok}`)
        .send({});
      expect(writeRes.status).toBe(409);
      expect(writeRes.body.errorCode).toBe('account_deletion_in_progress');
    }

    // 4. Advance clock by a full 7 days, run cleanupExpiredRecords again, and restart server again
    nowMs += SEVEN_DAYS_MS;
    nowSec = Math.floor(nowMs / 1000);
    const cleanup7d = await restart24h.store.cleanupExpiredRecords({ nowMs });
    expect(cleanup7d.deletedAccountDeletionStatuses).toBe(0);

    const restart7d = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingAuthHarness: authHarness,
      customUsers: {
        'token-alice-7d': {
          uid: 'uid-alice',
          email: 'alice@example.com',
          emailVerified: true,
          name: 'Alice',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
        'token-bob-7d': {
          uid: 'uid-bob',
          email: 'bob@example.com',
          emailVerified: true,
          name: 'Bob',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
      },
    });

    for (const [uid, tok] of [
      ['uid-alice', 'token-alice-7d'],
      ['uid-bob', 'token-bob-7d'],
    ] as const) {
      expect(await restart7d.store.isAccountDeletionBlocked(uid, nowMs)).toBe(true);
      const blockedWrite = await request(restart7d.app)
        .put('/api/campaign/rooms/1/draft')
        .set('Authorization', `Bearer ${tok}`)
        .send({ puzzleState: { answer: 'attempt-after-7d' }, isReplay: false });
      expect(blockedWrite.status).toBe(409);
      expect(blockedWrite.body.errorCode).toBe('account_deletion_in_progress');
    }

    // 5. Because Alice's processing lease expired while her deletion state stayed active, another
    //    deletion worker can resume and complete cleanup after 7+ days!
    const completeAliceRes = await request(restart7d.app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-7d')
      .send({ confirmAccountDeletion: true });
    expect(completeAliceRes.status).toBe(200);
    expect(completeAliceRes.body.status).toBe('completed');

    const completedAliceDoc = fakeFs.docs.get('accountDeletions/uid-alice');
    expect(completedAliceDoc?.status).toBe('completed');
    expect(completedAliceDoc?.expiresAtMs).toBe(nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS);
    expect(completedAliceDoc?.completedExpiresAtTimestamp).toBeInstanceOf(Date);

    // 6. After 2-hour completed TTL elapses, cleanupExpiredRecords removes ONLY Alice's completed
    //    tombstone while STILL preserving Bob's incomplete failed deletion guard!
    const cleanupPost2h = await restart7d.store.cleanupExpiredRecords({
      nowMs: nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS + 1_000,
    });
    expect(cleanupPost2h.deletedAccountDeletionStatuses).toBe(1);
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect(fakeFs.docs.get('accountDeletions/uid-bob')?.status).toBe('failed');
    expect(
      await restart7d.store.isAccountDeletionBlocked(
        'uid-bob',
        nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS + 1_000
      )
    ).toBe(true);
  });

  it('Issue 2a/2b/2d: transactionally blocks TOCTOU concurrent writes across two independent server instances when deletion starts after an initial check, and rejects delayed gameplay writes', async () => {
    // Two independent server + store instances sharing ONLY the underlying Firestore backend (no shared memory/mutexes)
    const instanceA = await buildFirestoreAppHarness();
    const instanceB = await buildFirestoreAppHarness({
      existingFakeFs: instanceA.fakeFs,
      existingAuthHarness: instanceA.authHarness,
    });
    expect(instanceA.store).not.toBe(instanceB.store);

    const nowIso = new Date(nowMs).toISOString();
    const cid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const scenario = buildSavedScenario('uid-alice', cid, nowIso);

    // 1. TOCTOU test: Instance A starts saveGeneratedChallengeToLibrary when NO deletion record exists,
    //    passes the initial txAssertAccountWritable read (attempt 1), and pauses right before transaction commit.
    //    While paused, Instance B begins account deletion (acquiring /accountDeletions/uid-alice).
    //    Instance A's commit detects the conflict on /accountDeletions/uid-alice, retries atomically,
    //    and rejects with AccountDeletionBlockedError without writing savedScenarios or userSavedChallenges!
    let pausedAttemptOne = false;
    instanceA.fakeFs.setOnBeforeTransactionCommit(async (ctx) => {
      if (
        !pausedAttemptOne &&
        ctx.attempt === 1 &&
        ctx.paths.some((p) => p.startsWith('savedScenarios/'))
      ) {
        pausedAttemptOne = true;
        // Disable hook during nested lease acquisition so we don't recurse, then restore
        const leaseRes = await instanceB.store.acquireAccountDeletionLease('uid-alice', nowMs);
        expect(leaseRes.status).toBe('acquired');
      }
    });

    await expect(
      instanceA.store.saveGeneratedChallengeToLibrary({
        uid: 'uid-alice',
        scenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    instanceA.fakeFs.setOnBeforeTransactionCommit(null);
    expect(pausedAttemptOne).toBe(true);
    expect(instanceA.fakeFs.docs.has(`savedScenarios/${cid}`)).toBe(false);
    expect(instanceA.fakeFs.docs.has(`userSavedChallenges/uid-alice_${cid}`)).toBe(false);

    // 2. Also verify TOCTOU race on startCampaignSession for Bob across independent instances
    let pausedBobSession = false;
    instanceA.fakeFs.setOnBeforeTransactionCommit(async (ctx) => {
      if (
        !pausedBobSession &&
        ctx.attempt === 1 &&
        ctx.paths.some((p) => p.startsWith('campaignSessions/'))
      ) {
        pausedBobSession = true;
        const bobLease = await instanceB.store.acquireAccountDeletionLease('uid-bob', nowMs);
        expect(bobLease.status).toBe('acquired');
      }
    });

    await expect(
      instanceA.store.startCampaignSession({
        uid: 'uid-bob',
        roomId: 1,
        nowMs,
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    instanceA.fakeFs.setOnBeforeTransactionCommit(null);
    expect(pausedBobSession).toBe(true);
    for (const [k, v] of instanceA.fakeFs.docs.entries()) {
      if (k.startsWith('campaignSessions/')) {
        expect(v.uid).not.toBe('uid-bob');
      }
    }

    // 3. Verify delayed store-level mutations across all user write entry points fail closed with AccountDeletionBlockedError
    await expect(
      instanceA.store.createDynamicSession({
        sessionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        challengeId: cid,
        ownerType: 'user',
        ownerId: 'uid-alice',
        createdAt: nowMs,
        expiresAt: nowMs + 3_600_000,
        difficulty: 'Medium',
        domain: scenario.domain,
        title: scenario.title,
        briefing: scenario.briefing,
        objective: scenario.objective,
        evidence: scenario.evidence,
        topology: null,
        investigationFields: scenario.investigationFields,
        gradingRules: scenario.gradingRules,
        hints: scenario.hints,
        hintsRevealed: 0,
        expectedAnswer: scenario.expectedAnswer,
        evaluationCriteria: scenario.evaluationCriteria,
        explanation: scenario.explanation,
        stepByStepExplanation: scenario.stepByStepExplanation,
        keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
        cybersecurityConcepts: scenario.cybersecurityConcepts,
        defensiveRecommendations: scenario.defensiveRecommendations,
        maxScore: 1350,
        attemptsUsed: 0,
        maxAttempts: 3,
        bestPointsAwarded: 0,
        gaveUp: false,
        status: 'active',
        gradingStartedAt: null,
        gradingLockExpiresAt: null,
        gradingLockId: null,
        retryCount: 0,
        cachedEvaluation: null,
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    await expect(
      instanceA.store.saveUserLegalAcceptance({
        uid: 'uid-alice',
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        acceptedAt: nowIso,
        updatedAt: nowIso,
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    await expect(
      instanceA.store.setChallengeFavorite('uid-alice', cid, true)
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    await expect(
      instanceA.store.upsertRehydratedSavedChallenge({
        uid: 'uid-alice',
        scenario,
        maxSavedPerUser: 50,
        entry: {
          challengeId: cid,
          uid: 'uid-alice',
          incidentId: scenario.incidentId,
          title: scenario.title,
          domain: scenario.domain,
          difficulty: scenario.difficulty,
          severity: scenario.severity,
          environment: scenario.environment,
          maxScore: scenario.maxScore,
          source: scenario.source,
          version: scenario.version,
          generatedAt: scenario.generatedAt,
          status: 'unfinished',
          solved: false,
          gaveUp: false,
          solutionUnlocked: false,
          bestScore: 0,
          bestScorePercent: 0,
          attemptsCount: 0,
          maxAttempts: 3,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: nowIso,
          completedAt: null,
          activeSessionId: null,
          draftState: null,
          latestEvaluation: null,
          lastSubmittedAnswer: null,
        },
      })
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    await expect(
      instanceA.store.consumeRateLimit('gen:user:uid-alice', 10, 60_000)
    ).rejects.toBeInstanceOf(AccountDeletionBlockedError);

    // Account-delete endpoint rate-limit bucket remains usable so retries stay rate-limited
    const retryRl = await instanceA.store.consumeRateLimit(
      'account-delete:user:uid-alice',
      5,
      60_000
    );
    expect(retryRl.allowed).toBe(true);
  });

  it('Issue 2c: aborts a stale worker with AccountDeletionLeaseLostError before destructive commits or Auth deletion when another worker takes over an expired lease', async () => {
    const workerA = await buildFirestoreAppHarness();
    const workerB = await buildFirestoreAppHarness({
      existingFakeFs: workerA.fakeFs,
      existingAuthHarness: workerA.authHarness,
    });

    const nowIso = new Date(nowMs).toISOString();
    const aliceRef = workerA.fakeFs.db.collection('users').doc('uid-alice');
    await aliceRef.set({ uid: 'uid-alice', callsign: 'LEASE_RACE' });
    for (let i = 1; i <= 5; i += 1) {
      await aliceRef.collection('academyProgress').doc(`mod-${i}`).set({
        challengeId: `mod-${i}`,
        completed: true,
        updatedAt: nowIso,
      });
    }

    // Pause Worker A right before its first destructive Academy subcollection transaction commits
    let notifyWorkerAPaused!: () => void;
    const workerAPaused = new Promise<void>((resolve) => {
      notifyWorkerAPaused = resolve;
    });
    let releaseWorkerA!: () => void;
    const allowWorkerAToContinue = new Promise<void>((resolve) => {
      releaseWorkerA = resolve;
    });
    let interceptedWorkerA = false;

    workerA.fakeFs.setOnBeforeTransactionCommit(async (ctx) => {
      if (
        !interceptedWorkerA &&
        ctx.hasDeleteOp &&
        ctx.paths.some((p) => p.startsWith('users/uid-alice/academyProgress/'))
      ) {
        interceptedWorkerA = true;
        notifyWorkerAPaused();
        await allowWorkerAToContinue;
      }
    });

    const workerAResponsePromise = request(workerA.app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true })
      .then((r) => r);

    await workerAPaused;
    workerA.fakeFs.setOnBeforeTransactionCommit(null);

    // Advance time past Worker A's processing lease TTL so Worker B legitimately takes over and completes deletion
    nowMs += ACCOUNT_DELETION_LEASE_TTL_MS + 5_000;
    nowSec = Math.floor(nowMs / 1000);
    const workerBApp = await buildFirestoreAppHarness({
      existingFakeFs: workerA.fakeFs,
      existingAuthHarness: workerA.authHarness,
      customUsers: {
        'token-alice-worker-b': {
          uid: 'uid-alice',
          email: 'alice.secret@example.com',
          emailVerified: true,
          name: 'Alice Analyst',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
      },
    });

    const workerBRes = await request(workerBApp.app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-worker-b')
      .send({ confirmAccountDeletion: true });
    expect(workerBRes.status).toBe(200);
    expect(workerBRes.body).toMatchObject({ deleted: true, status: 'completed' });
    expect(workerA.authHarness.deletedCalls).toEqual(['uid-alice']);

    // Now release Worker A: its fenced transaction detects lease loss, throws AccountDeletionLeaseLostError (409 retryable),
    // does NOT overwrite Worker B's completed tombstone with 'failed', and does NOT call authAdmin.deleteUser a second time!
    releaseWorkerA();
    const workerARes = await workerAResponsePromise;
    expect(workerARes.status).toBe(409);
    expect(workerARes.body).toMatchObject({
      errorCode: 'account_deletion_in_progress',
      retryable: true,
    });
    expect(workerA.authHarness.deletedCalls).toEqual(['uid-alice']);
    expect(workerA.fakeFs.docs.get('accountDeletions/uid-alice')?.status).toBe('completed');

    // Direct store assertion: updateAccountDeletionStage & finalizeAccountDeletion also throw AccountDeletionLeaseLostError on stale leaseId
    await expect(
      workerB.store.updateAccountDeletionStage('uid-alice', 'stale-lease-id', 'deleting_owned_records', nowMs)
    ).rejects.toBeInstanceOf(AccountDeletionLeaseLostError);
    await expect(
      workerB.store.finalizeAccountDeletion('uid-alice', 'stale-lease-id', nowMs)
    ).rejects.toBeInstanceOf(AccountDeletionLeaseLostError);
  });

  it('Issue 3: discovers and deletes orphaned AI Assistant messages under missing thread parents and missing user root docs (>500 messages, interrupted retry, independent verification, and cross-user isolation)', async () => {
    const { app, store, fakeFs } = await buildFirestoreAppHarness({
      initialAuthUsers: ['uid-alice', 'uid-bob', 'uid-carol', 'uid-dave'],
      customUsers: {
        'token-carol-fresh': {
          uid: 'uid-carol',
          email: 'carol@example.com',
          emailVerified: true,
          name: 'Carol',
          authTimeSeconds: nowSec - 10,
          signInProvider: 'google.com',
        },
      },
    });
    const nowIso = new Date(nowMs).toISOString();

    // Case (a) + (b): Alice has an existing /users/uid-alice doc, ONE existing thread doc with messages,
    // and ONE missing-parent thread (thread doc itself does NOT exist!) with messages.
    const aliceRef = fakeFs.db.collection('users').doc('uid-alice');
    await aliceRef.set({ uid: 'uid-alice', callsign: 'ALICE_THREADS' });
    await aliceRef
      .collection('tutorThreads')
      .doc('thread-existing')
      .set({ threadKey: 'thread-existing', updatedAt: nowIso });
    await aliceRef
      .collection('tutorThreads')
      .doc('thread-existing')
      .collection('messages')
      .doc('m-1')
      .set({ role: 'user', content: 'Normal thread msg', createdAt: nowIso });
    // Missing parent thread doc: write ONLY nested messages under thread-missing-parent!
    for (let m = 1; m <= 4; m += 1) {
      await aliceRef
        .collection('tutorThreads')
        .doc('thread-missing-parent')
        .collection('messages')
        .doc(`orphan-m-${m}`)
        .set({ role: 'assistant', content: `Orphan reply ${m}`, createdAt: nowIso });
    }
    // Confirm mock accuracy: standard .get() on tutorThreads does NOT return thread-missing-parent, whereas listDocuments() DOES
    const standardThreadsQuery = await aliceRef.collection('tutorThreads').get();
    expect(standardThreadsQuery.docs.map((d) => d.id)).toEqual(['thread-existing']);
    const listedThreadRefs = await aliceRef.collection('tutorThreads').listDocuments();
    expect(listedThreadRefs.map((r) => r.id)).toEqual([
      'thread-existing',
      'thread-missing-parent',
    ]);

    // Case (f): Seed Bob with BOTH normal thread messages AND missing-parent orphaned thread messages
    await fakeFs.db
      .collection('users')
      .doc('uid-bob')
      .collection('tutorThreads')
      .doc('bob-normal-thread')
      .set({ threadKey: 'bob-normal-thread', updatedAt: nowIso });
    await fakeFs.db
      .collection('users')
      .doc('uid-bob')
      .collection('tutorThreads')
      .doc('bob-normal-thread')
      .collection('messages')
      .doc('bm-1')
      .set({ role: 'user', content: 'Bob normal chat', createdAt: nowIso });
    await fakeFs.db
      .collection('users')
      .doc('uid-bob')
      .collection('tutorThreads')
      .doc('bob-missing-parent')
      .collection('messages')
      .doc('bm-orphan-1')
      .set({ role: 'assistant', content: 'Bob orphan chat', createdAt: nowIso });

    // Execute Alice deletion -> deletes both existing-parent and missing-parent messages
    const aliceDelRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(aliceDelRes.status).toBe(200);
    expect(await store.verifyUserAccountDataDeleted('uid-alice')).toEqual({
      verified: true,
      remainingLocations: [],
    });
    for (const k of fakeFs.docs.keys()) {
      expect(k.startsWith('users/uid-alice')).toBe(false);
    }

    // Independent verification check: Dave has neither /users/uid-dave nor /tutorThreads/ghost-t,
    // ONLY a single orphaned message -> verifyUserAccountDataDeleted MUST detect it!
    await fakeFs.db
      .collection('users')
      .doc('uid-dave')
      .collection('tutorThreads')
      .doc('ghost-t')
      .collection('messages')
      .doc('ghost-m1')
      .set({ role: 'user', content: 'Hidden orphan message', createdAt: nowIso });
    expect((await fakeFs.db.collection('users').doc('uid-dave').get()).exists).toBe(false);
    const daveVerify = await store.verifyUserAccountDataDeleted('uid-dave');
    expect(daveVerify.verified).toBe(false);
    expect(daveVerify.remainingLocations).toContain('users.tutorThreads.messages');

    // Case (c) + (d) + (e): Carol has NO /users/uid-carol root document and NO thread parent documents,
    // yet has 525 nested messages across two missing threads (> 500 messages).
    // Interrupt deletion after the first batch, then retry to completion!
    expect((await fakeFs.db.collection('users').doc('uid-carol').get()).exists).toBe(false);
    const carolRef = fakeFs.db.collection('users').doc('uid-carol');
    for (let m = 1; m <= 420; m += 1) {
      await carolRef
        .collection('tutorThreads')
        .doc('carol-ghost-thread-1')
        .collection('messages')
        .doc(`cm1-${m}`)
        .set({ role: 'user', content: `Carol message ${m}`, createdAt: nowIso });
    }
    for (let m = 1; m <= 105; m += 1) {
      await carolRef
        .collection('tutorThreads')
        .doc('carol-ghost-thread-2')
        .collection('messages')
        .doc(`cm2-${m}`)
        .set({ role: 'assistant', content: `Carol reply ${m}`, createdAt: nowIso });
    }

    // Interrupt on the second destructive chunk of Carol's >500 message cleanup
    let carolChunksSeen = 0;
    fakeFs.setOnBeforeBatchCommit(async () => {
      carolChunksSeen += 1;
      if (carolChunksSeen === 2) {
        throw new Error('Simulated mid-cleanup transient Firestore interruption');
      }
    });

    const carolInterruptedRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-carol-fresh')
      .send({ confirmAccountDeletion: true });
    expect(carolInterruptedRes.status).toBe(503);
    expect(carolInterruptedRes.body.retryable).toBe(true);
    expect((await store.verifyUserAccountDataDeleted('uid-carol')).verified).toBe(false);

    // Clear interruption and retry Carol's deletion -> completes all remaining messages in <= 400-op fenced batches
    fakeFs.setOnBeforeBatchCommit(null);
    fakeFs.committedBatchSizes.length = 0;
    const carolRetryRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-carol-fresh')
      .send({ confirmAccountDeletion: true });
    expect(carolRetryRes.status).toBe(200);
    expect(carolRetryRes.body).toMatchObject({ deleted: true, status: 'completed' });
    expect(Math.max(...fakeFs.committedBatchSizes)).toBeLessThanOrEqual(FIRESTORE_DELETE_BATCH_SIZE);
    expect(await store.verifyUserAccountDataDeleted('uid-carol')).toEqual({
      verified: true,
      remainingLocations: [],
    });
    for (const k of fakeFs.docs.keys()) {
      expect(k.startsWith('users/uid-carol')).toBe(false);
    }

    // Verify 100% of Bob's normal AND missing-parent conversations remain untouched
    expect(
      fakeFs.docs.has('users/uid-bob/tutorThreads/bob-normal-thread/messages/bm-1')
    ).toBe(true);
    expect(
      fakeFs.docs.has('users/uid-bob/tutorThreads/bob-missing-parent/messages/bm-orphan-1')
    ).toBe(true);
  });

  it('Issue 4: verifies Firestore read, write, AND delete capabilities before acquiring a lease, preserves the deletion guard on Auth or mid-deletion permission revocation, and keeps Preview mode working', async () => {
    const { app, store, fakeFs, authHarness } = await buildFirestoreAppHarness();
    await fakeFs.db.collection('users').doc('uid-alice').set({ uid: 'uid-alice', callsign: 'PERM_TEST' });

    // (a) Read access available (roles/datastore.viewer), write access denied -> 503 before lease acquisition
    fakeFs.setFailWritesPrefix('systemHealth/');
    const readOnlyRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(readOnlyRes.status).toBe(503);
    expect(readOnlyRes.body).toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect((await fakeFs.db.collection('users').doc('uid-alice').get()).exists).toBe(true);
    fakeFs.setFailWritesPrefix(null);

    // (b) Read + Write access available, but Firestore delete() denied -> 503 before lease acquisition
    fakeFs.setFailDeletesPrefix('systemHealth/');
    const noDeletePermRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(noDeletePermRes.status).toBe(503);
    expect(noDeletePermRes.body).toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);
    expect((await fakeFs.db.collection('users').doc('uid-alice').get()).exists).toBe(true);
    fakeFs.setFailDeletesPrefix(null);
    // Clean up the single un-deletable probe doc left when systemHealth delete was simulated as denied
    for (const k of Array.from(fakeFs.docs.keys())) {
      if (k.startsWith('systemHealth/deletionProbe_')) fakeFs.docs.delete(k);
    }

    // (d) Mid-deletion Firestore permission revocation (preflight succeeds, then delete permission on users/* is revoked)
    fakeFs.setFailDeletesPrefix('users/uid-alice');
    const midRevokeRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(midRevokeRes.status).toBe(503);
    expect(midRevokeRes.body).toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });
    expect(JSON.stringify(midRevokeRes.body)).not.toContain('PERMISSION_DENIED');
    // Persistent /accountDeletions/uid-alice guard MUST remain active (failed, non-expiring) so user data cannot be mutated/resurrected!
    expect(fakeFs.docs.get('accountDeletions/uid-alice')?.status).toBe('failed');
    expect(fakeFs.docs.get('accountDeletions/uid-alice')?.expiresAtMs).toBeNull();
    expect(await store.isAccountDeletionBlocked('uid-alice', nowMs + 86_400_000 * 3)).toBe(true);
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(true);
    fakeFs.setFailDeletesPrefix(null);

    // (c) Firebase Auth getUser succeeds (roles/firebaseauth.viewer), but deleteUser lacks firebaseauth.users.delete
    authHarness.setDeleteErrorOnce(
      new AccountDeletionUnavailableError(
        'Account deletion could not remove the Firebase Authentication user due to insufficient server permissions.',
        { retryable: false }
      )
    );
    const authDeleteDeniedRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(authDeleteDeniedRes.status).toBe(503);
    expect(authDeleteDeniedRes.body).toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });
    expect(fakeFs.docs.get('accountDeletions/uid-alice')?.status).toBe('failed');
    expect(fakeFs.docs.get('accountDeletions/uid-alice')?.expiresAtMs).toBeNull();
    expect(await store.isAccountDeletionBlocked('uid-alice', nowMs)).toBe(true);

    // Advance rate-limit window by 61s, restore full permissions, and retry -> completes cleanly!
    nowMs += 61_000;
    nowSec = Math.floor(nowMs / 1000);
    const restoredApp = await buildFirestoreAppHarness({
      existingFakeFs: fakeFs,
      existingStore: store,
      existingAuthHarness: authHarness,
    });
    const finalRetryRes = await request(restoredApp.app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(finalRetryRes.status).toBe(200);
    expect(finalRetryRes.body).toMatchObject({ deleted: true, status: 'completed' });
    expect(authHarness.existingAuthUsers.has('uid-alice')).toBe(false);

    // (e) Preview / local-atomic mode stays 100% functional for health, gameplay, and personal data export
    const previewConfig = loadServerConfig({
      dataDir: makeTempDir(),
      firestoreAdminEnabled: false,
      firebaseProjectId: 'ringed-bus-f6t0w',
      poolAutoReplenishEnabled: false,
    });
    const previewStore = new LocalAtomicStore(previewConfig);
    const { app: previewApp } = await createApp({
      config: previewConfig,
      store: previewStore,
      gemini: stubGemini,
      tokenVerifier: buildTokenVerifier(),
      enableFrontendMiddleware: false,
      nowFn: () => nowMs,
    });
    const healthRes = await request(previewApp).get('/api/health');
    expect(healthRes.status).toBe(200);
    const exportRes = await request(previewApp)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-bob-fresh');
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.account?.uid).toBe('uid-bob');
    const previewDelRes = await request(previewApp)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-bob-fresh')
      .send({ confirmAccountDeletion: true });
    expect(previewDelRes.status).toBe(503);
    expect(previewDelRes.body.errorCode).toBe('account_deletion_unavailable');
  });

  it('Issue 5: defaults ACCOUNT_DELETION_ENABLED to false in production/Firestore mode so POST /api/account/delete fails closed with 503 while auth, gameplay, and personal data export remain fully functional', async () => {
    // Verify loadServerConfig defaults accountDeletionEnabled to false even when firestoreAdminEnabled is true
    const defaultCfg = loadServerConfig({
      dataDir: makeTempDir(),
      firestoreAdminEnabled: true,
      firebaseProjectId: 'ringed-bus-f6t0w',
    });
    expect(defaultCfg.accountDeletionEnabled).toBe(false);

    const { app, fakeFs, authHarness } = await buildFirestoreAppHarness({
      accountDeletionEnabled: false,
    });

    // 1. POST /api/account/delete fails closed with 503 before touching Firestore or Firebase Auth
    const disabledDeleteRes = await request(app)
      .post('/api/account/delete')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({ confirmAccountDeletion: true });
    expect(disabledDeleteRes.status).toBe(503);
    expect(disabledDeleteRes.headers['cache-control']).toBe('no-store');
    expect(disabledDeleteRes.body).toMatchObject({
      errorCode: 'account_deletion_unavailable',
      retryable: false,
    });
    expect(authHarness.verifyCalls).toEqual([]);
    expect(authHarness.deletedCalls).toEqual([]);
    expect(fakeFs.docs.has('accountDeletions/uid-alice')).toBe(false);

    // 2. Normal eligibility acceptance, Campaign gameplay, Academy catalog, and Personal Data Export remain 100% functional
    const acceptRes = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    expect(acceptRes.status).toBe(200);

    const campaignSessionRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice-fresh')
      .send({});
    expect(campaignSessionRes.status).toBe(200);

    const academyRes = await request(app).get('/api/academy/catalog');
    expect(academyRes.status).toBe(200);

    const exportRes = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-alice-fresh');
    expect(exportRes.status).toBe(200);
    expect(exportRes.body.account?.uid).toBe('uid-alice');
  });
});
