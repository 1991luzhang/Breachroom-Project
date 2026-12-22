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
  where: (field: string, op: string, value: unknown) => FakeQuery;
  orderBy: (field: string, dir?: string) => FakeQuery;
  limit: (n: number) => FakeQuery;
  get: () => Promise<FakeQuerySnapshot>;
}

interface FakeCollectionRef {
  doc: (id: string) => FakeDocRef;
  where: (field: string, op: string, value: unknown) => FakeQuery;
  orderBy: (field: string, dir?: string) => FakeQuery;
  limit: (n: number) => FakeQuery;
  get: () => Promise<FakeQuerySnapshot>;
}

function makeFakeAdminFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  const committedBatchSizes: number[] = [];
  let failReadsPrefix: string | null = null;
  let failNextBatchCommitError: Error | null = null;
  let onBeforeBatchCommit: ((opCount: number, paths: string[]) => Promise<void>) | null = null;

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

  const checkReadFail = (targetPath: string) => {
    if (failReadsPrefix && targetPath.startsWith(failReadsPrefix)) {
      const err = new Error(`7 PERMISSION_DENIED on ${targetPath}`) as Error & { code?: string };
      err.code = '7';
      throw err;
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
        assertNoUndefined(data, fullPath);
        docs.set(fullPath, applyMerge(docs.get(fullPath), data, opts?.merge));
      },
      async update(data: Record<string, unknown>): Promise<void> {
        assertNoUndefined(data, fullPath);
        docs.set(fullPath, applyMerge(docs.get(fullPath) ?? {}, data, true));
      },
      async delete(): Promise<void> {
        docs.delete(fullPath);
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
    };
  }

  let txChain = Promise.resolve();

  const db = {
    settings() {
      // no-op
    },
    collection(name: string): FakeCollectionRef {
      return makeCollection(name);
    },
    batch() {
      const ops: Array<{ path: string; run: () => void }> = [];
      return {
        set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertNoUndefined(data, ref.path);
          ops.push({
            path: ref.path,
            run: () => {
              docs.set(ref.path, applyMerge(docs.get(ref.path), data, opts?.merge));
            },
          });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          assertNoUndefined(data, ref.path);
          ops.push({
            path: ref.path,
            run: () => {
              docs.set(ref.path, applyMerge(docs.get(ref.path) ?? {}, data, true));
            },
          });
        },
        delete(ref: { path: string }) {
          ops.push({
            path: ref.path,
            run: () => {
              docs.delete(ref.path);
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
          committedBatchSizes.push(ops.length);
          for (const op of ops) {
            op.run();
          }
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (target: { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (
          ref: { path: string },
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) => void;
        update: (ref: { path: string }, data: Record<string, unknown>) => void;
        delete: (ref: { path: string }) => void;
      }) => Promise<T>
    ): Promise<T> {
      const runOne = async (): Promise<T> => {
        const pending: Array<() => void> = [];
        const tx = {
          async get(target: { get: () => Promise<unknown> }) {
            return target.get();
          },
          set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
            assertNoUndefined(data, ref.path);
            pending.push(() => {
              docs.set(ref.path, applyMerge(docs.get(ref.path), data, opts?.merge));
            });
          },
          update(ref: { path: string }, data: Record<string, unknown>) {
            assertNoUndefined(data, ref.path);
            pending.push(() => {
              docs.set(ref.path, applyMerge(docs.get(ref.path) ?? {}, data, true));
            });
          },
          delete(ref: { path: string }) {
            pending.push(() => {
              docs.delete(ref.path);
            });
          },
        };
        const result = await fn(tx);
        for (const op of pending) {
          op();
        }
        return result;
      };

      const next = txChain.then(runOne, runOne);
      txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };

  return {
    db,
    docs,
    committedBatchSizes,
    setFailReadsPrefix(prefix: string | null) {
      failReadsPrefix = prefix;
    },
    setFailNextBatchCommit(err: Error | null) {
      failNextBatchCommitError = err;
    },
    setOnBeforeBatchCommit(
      hook: ((opCount: number, paths: string[]) => Promise<void>) | null
    ) {
      onBeforeBatchCommit = hook;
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
  }) {
    const tmpDir = makeTempDir();
    const fakeFs = opts?.existingFakeFs ?? makeFakeAdminFirestore();
    fakeAdminState.firestore = fakeFs.db;

    const config = loadServerConfig({
      dataDir: tmpDir,
      firestoreAdminEnabled: true,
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
    await aliceRef.collection('academyProgress').doc('log-analysis-101').set({
      challengeId: 'log-analysis-101',
      completed: true,
      bestScore: 100,
      notes: aliceSecretNote,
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

    const disabledAdapter = createFirebaseAccountDeletionAuthAdmin({
      firestoreAdminEnabled: false,
      firebaseProjectId: 'ringed-bus-f6t0w',
    });
    await expect(disabledAdapter.verifyCapability('uid-alice')).rejects.toBeInstanceOf(
      AccountDeletionUnavailableError
    );
  });
});
