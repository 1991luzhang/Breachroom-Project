import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeneratedScenarioData } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  SAMPLE_PARTIAL_DYNAMIC_ANSWERS,
} from './helpers/dynamicSelectionFixture';
import { createPersistenceStore, stripUndefinedForFirestore } from '../server/store';
import {
  acceptGuestEligibilityInTest,
  seedTestUsersEligibility,
} from './helpers/eligibilityBackendHelper';

type DocMap = Map<string, Record<string, unknown>>;

const fakeDbState = {
  docs: new Map<string, DocMap>(),
  txChain: Promise.resolve(),
  settingsCalls: [] as Array<Record<string, unknown>>,
  pingSetError: null as (Error & { code?: string }) | null,
};

function getCollectionMap(name: string): DocMap {
  let map = fakeDbState.docs.get(name);
  if (!map) {
    map = new Map<string, Record<string, unknown>>();
    fakeDbState.docs.set(name, map);
  }
  return map;
}

/**
 * Simulates the real Firestore Node SDK check that rejects ANY `undefined` value
 * unless stripped beforehand (even inside nested objects and arrays).
 */
function assertNoUndefinedForFirestore(value: unknown, pathLabel = 'data'): void {
  if (value === undefined) {
    throw new Error(
      `Value for argument "data" is not a valid Firestore document. Cannot use "undefined" as a Firestore value (found in field "${pathLabel}").`
    );
  }
  if (value === null || typeof value !== 'object') return;
  if (value instanceof Date) return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null && !Array.isArray(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoUndefinedForFirestore(item, `${pathLabel}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assertNoUndefinedForFirestore(v, `${pathLabel}.${k}`);
  }
}

function makeStrictFakeFirestore() {
  const buildQueryObj = (
    colMap: DocMap,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    orderField?: string,
    orderDir: 'asc' | 'desc' = 'asc',
    limitCount?: number
  ) => {
    const queryObj = {
      where(field: string, op: string, value: unknown) {
        return buildQueryObj(colMap, [...filters, { field, op, value }], orderField, orderDir, limitCount);
      },
      orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
        return buildQueryObj(colMap, filters, field, dir, limitCount);
      },
      limit(n: number) {
        return buildQueryObj(colMap, filters, orderField, orderDir, n);
      },
      async get() {
        let entries = Array.from(colMap.entries()).filter(([, docData]) =>
          filters.every(({ field, op, value }) => {
            const v = docData[field];
            if (op === '==') return v === value;
            if (op === '<=') return typeof v === 'number' && typeof value === 'number' && v <= value;
            return true;
          })
        );
        if (orderField) {
          entries = entries.sort(([, a], [, b]) => {
            const av = a[orderField];
            const bv = b[orderField];
            const cmp =
              typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
            return orderDir === 'desc' ? -cmp : cmp;
          });
        }
        if (typeof limitCount === 'number') {
          entries = entries.slice(0, limitCount);
        }
        const docs = entries.map(([id, docData]) => ({
          id,
          data: () => ({ ...docData }),
        }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
    return queryObj;
  };

  const dbObj = {
    settings(opts: Record<string, unknown>) {
      fakeDbState.settingsCalls.push(opts);
    },
    collection(colName: string) {
      const colMap = getCollectionMap(colName);
      return {
        doc(docId: string) {
          return {
            id: docId,
            __colName: colName,
            collection(subColName: string) {
              return dbObj.collection(`${colName}/${docId}/${subColName}`);
            },
            async get() {
              const data = colMap.get(docId);
              return {
                id: docId,
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (colName === 'systemHealth' && docId === 'ping' && fakeDbState.pingSetError) {
                throw fakeDbState.pingSetError;
              }
              assertNoUndefinedForFirestore(data, `${colName}/${docId}`);
              const existing = opts?.merge ? colMap.get(docId) ?? {} : {};
              colMap.set(docId, { ...existing, ...data });
            },
            async update(patch: Record<string, unknown>) {
              assertNoUndefinedForFirestore(patch, `${colName}/${docId}`);
              const existing = colMap.get(docId) ?? {};
              colMap.set(docId, { ...existing, ...patch });
            },
            async delete() {
              colMap.delete(docId);
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          return buildQueryObj(colMap).where(field, op, value);
        },
        orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
          return buildQueryObj(colMap).orderBy(field, dir);
        },
        limit(n: number) {
          return buildQueryObj(colMap).limit(n);
        },
        async get() {
          return buildQueryObj(colMap).get();
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(
          ref: { id: string; __colName: string },
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) {
          assertNoUndefinedForFirestore(data, `${ref.__colName}/${ref.id}`);
          ops.push(() => {
            const colMap = getCollectionMap(ref.__colName);
            const existing = opts?.merge ? colMap.get(ref.id) ?? {} : {};
            colMap.set(ref.id, { ...existing, ...data });
          });
        },
        delete(ref: { id: string; __colName: string }) {
          ops.push(() => {
            getCollectionMap(ref.__colName).delete(ref.id);
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = async () => {
        const writes: Array<() => void> = [];
        const tx = {
          async get(ref: { id: string; __colName: string }) {
            const data = getCollectionMap(ref.__colName).get(ref.id);
            return {
              id: ref.id,
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          set(
            ref: { id: string; __colName: string },
            data: Record<string, unknown>,
            opts?: { merge?: boolean }
          ) {
            assertNoUndefinedForFirestore(data, `${ref.__colName}/${ref.id}`);
            writes.push(() => {
              const colMap = getCollectionMap(ref.__colName);
              const existing = opts?.merge ? colMap.get(ref.id) ?? {} : {};
              colMap.set(ref.id, { ...existing, ...data });
            });
          },
          update(ref: { id: string; __colName: string }, patch: Record<string, unknown>) {
            assertNoUndefinedForFirestore(patch, `${ref.__colName}/${ref.id}`);
            writes.push(() => {
              const colMap = getCollectionMap(ref.__colName);
              const existing = colMap.get(ref.id) ?? {};
              colMap.set(ref.id, { ...existing, ...patch });
            });
          },
          delete(ref: { id: string; __colName: string }) {
            writes.push(() => {
              getCollectionMap(ref.__colName).delete(ref.id);
            });
          },
        };
        const result = await fn(tx);
        for (const w of writes) w();
        return result;
      };

      const next = fakeDbState.txChain.then(run, run);
      fakeDbState.txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };
  return dbObj;
}

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'mock-app' }],
  getApp: () => ({ name: 'mock-app' }),
  initializeApp: () => ({ name: 'mock-app' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  },
  getFirestore: () => makeStrictFakeFirestore(),
}));

function makeMinimalScenarioWithUndefinedOptionals(): GeneratedScenarioData {
  return {
    incidentId: undefined,
    environment: undefined,
    severity: undefined,
    title: 'OAuth Refresh Token Exfiltration via Rogue CLI',
    domain: 'Cloud Security',
    briefing: 'Investigate suspicious OAuth token grants in cloud audit logs.',
    objective: 'Identify the compromised integration, pivot vector, and containment actions.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Cloud Audit Log',
        category: 'Audit',
        formatHint: undefined,
        content: '2026-06-01T10:15:00Z principal=svc-ci action=IssueRefreshToken client=rogue-cli-app ip=198.51.100.77',
      },
    ],
    topology: null,
    recommendedReportSections: undefined,
    hints: ['Check OAuth grants.', 'Correlate client ID.', 'Revoke refresh token.'],
    expectedAnswer: 'Revoke rogue-cli-app OAuth grant and rotate svc-ci credentials.',
    evaluationCriteria: ['Identify rogue-cli-app client', 'Provide token revocation and secret rotation'],
    rubric: undefined,
    explanation: 'The attacker used an unverified CLI OAuth client to obtain a long-lived refresh token.',
    stepByStepExplanation: ['Inspect token issuance log', 'Revoke client consent'],
    keyEvidenceSupportingSolution: ['ev-1 line 1'],
    cybersecurityConcepts: ['OAuth Scope Hygiene'],
    defensiveRecommendations: ['Restrict unverified third-party OAuth apps'],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    tokensUsed: 500,
  };
}

function createVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-alice') {
      return {
        uid: 'uid-alice',
        email: 'alice@example.com',
        emailVerified: true,
        name: 'Alice',
      };
    }
    throw new Error('Invalid token');
  };
}

describe('Firestore Storage Hardening & Undefined-Property Rejection Prevention', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    fakeDbState.docs.clear();
    fakeDbState.txChain = Promise.resolve();
    fakeDbState.settingsCalls = [];
    fakeDbState.pingSetError = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('strips undefined values cleanly while preserving Date, FieldValue sentinels, and null', () => {
    const now = new Date('2026-06-01T00:00:00.000Z');
    const sentinel = new (class FieldValueSentinel {})();
    const cleaned = stripUndefinedForFirestore({
      a: 'ok',
      b: undefined,
      c: null,
      d: now,
      e: sentinel,
      nested: { keep: 1, drop: undefined },
      arr: [{ id: 1, opt: undefined }, undefined, 'two'],
    });
    expect('b' in cleaned).toBe(false);
    expect(cleaned.c).toBeNull();
    expect(cleaned.d).toBe(now);
    expect(cleaned.e).toBe(sentinel);
    expect('drop' in cleaned.nested).toBe(false);
    expect(cleaned.arr).toEqual([{ id: 1 }, 'two']);
  });

  it('generates, submits, resumes, and replays dynamic challenges on strict Firestore without Cannot-use-undefined 500s', async () => {
    const config = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-test-proj',
      geminiApiKey: 'test-gemini-secret-xyz',
      scenarioSealSecret: 'test-seal-secret-xyz',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 10,
      quotaFreeMonthly: 50,
    });

    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('firestore-admin');
    expect(fakeDbState.settingsCalls).toEqual([{ ignoreUndefinedProperties: true }]);

    await seedTestUsersEligibility(store, 'uid-alice');

    const { app } = await createApp({
      config,
      store,
      tokenVerifier: createVerifier(),
      gemini: {
        generateScenario: async () => makeMinimalScenarioWithUndefinedOptionals(),
      },
      enableFrontendMiddleware: false,
    });

    // 1. Guest generation is blocked with 401 while guest predefined sample session persists cleanly without undefined properties
    const guestGenBlocked = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('x-guest-session', 'guest-strict-test-1')
      .send({ difficulty: 'Medium', forceFresh: true });
    expect(guestGenBlocked.status).toBe(401);
    expect(guestGenBlocked.body.errorCode).toBe('auth_required');

    const guestHeaders = await acceptGuestEligibilityInTest(app);
    const guestSample = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-strict-test-1')
      .send({});
    expect(guestSample.status).toBe(200);
    expect(guestSample.body.challenge?.sessionId).toBeTruthy();

    // 2. Signed-in generation (dynamicSessions + savedScenarios + userSavedChallenges + usageQuotas)
    const userGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Medium', forceFresh: true });
    expect(userGen.status).toBe(200);
    const { sessionId, challengeId } = userGen.body as { sessionId: string; challengeId: string };
    expect(challengeId).toBeTruthy();

    // 3. Submit attempt (dynamicChallengeAttempts + userSavedChallenges update + dynamicStats)
    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-alice')
      .send({ answers: SAMPLE_PARTIAL_DYNAMIC_ANSWERS });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.canRetry).toBe(true);

    // 4. Resume saved challenge (creates session even with optional undefined fields)
    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.challenge.challengeId).toBe(challengeId);

    // 5. Replay saved challenge
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.challenge.isReplay).toBe(true);
  });

  it('falls back to local-atomic when service account has read-only ping.get access but PERMISSION_DENIED on ping.set', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-ro-fallback-'));
    tempDirs.push(tmpDir);
    const err = new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.') as Error & {
      code?: string;
    };
    err.code = '7';
    fakeDbState.pingSetError = err;

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = loadServerConfig({
      dataDir: tmpDir,
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-test-proj',
      isProduction: false,
      multiInstance: false,
    });
    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('local-atomic');
    expect(
      warnSpy.mock.calls.some((args) =>
        String(args[0] ?? '').includes('firestore_admin_starter_tier_fallback')
      )
    ).toBe(true);
  });

  it('isolates non-fatal token usage accounting failures and returns requestId + databaseMode telemetry on fatal storage errors', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-storage-err-'));
    tempDirs.push(tmpDir);

    const config = loadServerConfig({
      dataDir: tmpDir,
      firestoreAdminEnabled: false,
      geminiApiKey: 'super-secret-gemini-token-777',
      scenarioSealSecret: 'super-secret-seal-token-888',
      fallbackChallengePoolEnabled: false,
      quotaFreeDaily: 5,
      quotaFreeMonthly: 20,
    });
    const store = await createPersistenceStore(config);
    await seedTestUsersEligibility(store, 'uid-alice');
    const logger = new StructuredLogger(true);
    const errorLogs: Array<Record<string, unknown>> = [];
    vi.spyOn(logger, 'error').mockImplementation((event, fields) => {
      errorLogs.push({ event, ...(fields ?? {}) });
    });

    // Make recordTokenUsage throw — must NOT crash challenge creation!
    vi.spyOn(store, 'recordTokenUsage').mockRejectedValueOnce(new Error('Transient quota token log failure'));

    const { app } = await createApp({
      config,
      store,
      logger,
      tokenVerifier: createVerifier(),
      gemini: {
        generateScenario: async () => makeMinimalScenarioWithUndefinedOptionals(),
      },
      enableFrontendMiddleware: false,
    });

    const recoveredRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(recoveredRes.status).toBe(200);

    // Fatal createDynamicSession failure triggers storage_error with requestId, redacted secrets, and quota refund
    vi.spyOn(store, 'createDynamicSession').mockRejectedValueOnce(
      new Error('7 PERMISSION_DENIED using key super-secret-gemini-token-777')
    );

    const failRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .set('X-Request-Id', 'req-storage-diag-1')
      .send({ difficulty: 'Easy', forceFresh: true });

    expect(failRes.status).toBe(500);
    expect(failRes.body.errorCode).toBe('storage_error');
    expect(failRes.body.requestId).toBe('req-storage-diag-1');
    expect(JSON.stringify(failRes.body)).not.toContain('super-secret-gemini-token-777');

    const logEntry = errorLogs.find((l) => l.event === 'dynamic_generate_unhandled_error');
    expect(logEntry).toBeDefined();
    expect(logEntry?.databaseMode).toBe('local-atomic');
    expect(logEntry?.requestId).toBe('req-storage-diag-1');
    expect(String(logEntry?.reason)).toContain('[REDACTED]');
    expect(String(logEntry?.reason)).not.toContain('super-secret-gemini-token-777');
  });
});
