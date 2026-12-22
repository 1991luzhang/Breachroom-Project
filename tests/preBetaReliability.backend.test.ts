import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

const adminState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  writeOrder: [] as Array<{ op: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }>,
  batchCommitCount: 0,
  failOnBatchNumber: null as number | null,
  txCount: 0,
}));

function matchesWhere(
  data: Record<string, unknown>,
  filters: Array<{ field: string; op: string; value: unknown }>
): boolean {
  for (const f of filters) {
    const val = data[f.field];
    if (f.op === '==' && val !== f.value) return false;
  }
  return true;
}

function makeFakeAdminDb() {
  const makeDocRef = (docPath: string): any => {
    const id = docPath.split('/').pop() || '';
    const ref: any = {
      id,
      path: docPath,
      async get() {
        const d = adminState.docs.get(docPath);
        return {
          id,
          exists: d !== undefined,
          ref,
          data: () => (d ? structuredClone(d) : undefined),
        };
      },
      async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
        adminState.writeOrder.push({ op: 'set', path: docPath, data: structuredClone(data) });
        const cur = options?.merge ? adminState.docs.get(docPath) ?? {} : {};
        adminState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async update(data: Record<string, unknown>) {
        adminState.writeOrder.push({ op: 'update', path: docPath, data: structuredClone(data) });
        const cur = adminState.docs.get(docPath);
        if (!cur) throw new Error(`Document not found: ${docPath}`);
        adminState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async delete() {
        adminState.writeOrder.push({ op: 'delete', path: docPath });
        adminState.docs.delete(docPath);
      },
      collection(subName: string) {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
    };
    return ref;
  };

  const makeQuery = (
    colPath: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    limitCount?: number
  ): any => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colPath, [...filters, { field, op, value }], limitCount);
    },
    orderBy() {
      return makeQuery(colPath, filters, limitCount);
    },
    limit(n: number) {
      return makeQuery(colPath, filters, n);
    },
    async get() {
      const prefix = `${colPath}/`;
      const items: Array<{ id: string; data: Record<string, unknown>; path: string }> = [];
      for (const [p, d] of adminState.docs.entries()) {
        if (!p.startsWith(prefix)) continue;
        const tail = p.slice(prefix.length);
        if (tail.includes('/')) continue;
        if (!matchesWhere(d, filters)) continue;
        items.push({ id: tail, data: structuredClone(d), path: p });
      }
      const sliced = typeof limitCount === 'number' ? items.slice(0, limitCount) : items;
      const docs = sliced.map((item) => ({
        id: item.id,
        exists: true,
        ref: makeDocRef(item.path),
        data: () => structuredClone(item.data),
      }));
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  });

  const makeCollectionRef = (colPath: string): any => ({
    ...makeQuery(colPath),
    doc(id: string) {
      return makeDocRef(`${colPath}/${id}`);
    },
  });

  return {
    collection(name: string) {
      return makeCollectionRef(name);
    },
    batch() {
      const ops: Array<{ op: 'set' | 'update' | 'delete'; path: string; run: () => void }> = [];
      return {
        set(ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) {
          const p = ref.path as string;
          ops.push({
            op: 'set',
            path: p,
            run: () => {
              const cur = options?.merge ? adminState.docs.get(p) ?? {} : {};
              adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
            },
          });
        },
        update(ref: any, data: Record<string, unknown>) {
          const p = ref.path as string;
          ops.push({
            op: 'update',
            path: p,
            run: () => {
              const cur = adminState.docs.get(p);
              if (!cur) throw new Error(`Document not found: ${p}`);
              adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
            },
          });
        },
        delete(ref: any) {
          const p = ref.path as string;
          ops.push({
            op: 'delete',
            path: p,
            run: () => {
              adminState.docs.delete(p);
            },
          });
        },
        async commit() {
          adminState.batchCommitCount += 1;
          if (
            adminState.failOnBatchNumber !== null &&
            adminState.batchCommitCount === adminState.failOnBatchNumber
          ) {
            throw new Error(`Injected batch failure #${adminState.batchCommitCount}`);
          }
          for (const op of ops) {
            adminState.writeOrder.push({ op: op.op, path: op.path });
            op.run();
          }
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      adminState.txCount += 1;
      const staged: Array<() => void> = [];
      const tx = {
        async get(target: any) {
          return target.get();
        },
        set(ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) {
          const p = ref.path as string;
          staged.push(() => {
            adminState.writeOrder.push({ op: 'set', path: p });
            const cur = options?.merge ? adminState.docs.get(p) ?? {} : {};
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update(ref: any, data: Record<string, unknown>) {
          const p = ref.path as string;
          staged.push(() => {
            adminState.writeOrder.push({ op: 'update', path: p });
            const cur = adminState.docs.get(p);
            if (!cur) throw new Error(`Document not found: ${p}`);
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete(ref: any) {
          const p = ref.path as string;
          staged.push(() => {
            adminState.writeOrder.push({ op: 'delete', path: p });
            adminState.docs.delete(p);
          });
        },
      };
      const result = await fn(tx);
      for (const run of staged) run();
      return result;
    },
  };
}

vi.mock('firebase-admin/app', () => ({
  getApp: () => ({ name: 'test-app' }),
  getApps: () => [{ name: 'test-app' }],
  initializeApp: () => ({ name: 'test-app' }),
  applicationDefault: () => ({}),
  cert: () => ({}),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => makeFakeAdminDb(),
  FieldValue: {
    increment: (n: number) => ({ __op: 'inc', value: n }),
    serverTimestamp: () => '2026-12-19T12:00:00.000Z',
    arrayUnion: (...vals: unknown[]) => vals,
  },
}));

import { createEligibleTestApp as createApp } from './helpers/eligibilityTestHelper';
import {
  createPersistenceStore,
  LocalAtomicStore,
  type PersistenceStore,
  type SavedInvestigationDraft,
  type SavedScenarioRecord,
} from '../server/store';

const UID_A = 'uid-prebeta-alice';
const UID_B = 'uid-prebeta-bob';
const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_ONLY_CLIENT = '33333333-3333-4333-8333-333333333333';
const CID_FOREIGN = '44444444-4444-4444-8444-444444444444';
const SID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SID_REPLAY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SECRET = 'prebeta-test-seal-secret-0123456789abcdef';

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-a') {
      return { uid: UID_A, email: 'alice@example.com', emailVerified: true, name: 'Alice' };
    }
    if (token === 'token-b') {
      return { uid: UID_B, email: 'bob@example.com', emailVerified: true, name: 'Bob' };
    }
    throw new Error('Invalid token');
  };
}

function makeScenario(uid: string, challengeId: string): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    ownerUid: uid,
    version: 2,
    generatedAt: '2026-12-19T10:00:00.000Z',
    source: 'live_generated',
    title: `Pre-Beta Reliability Scenario ${challengeId.slice(0, 4)}`,
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    briefing: 'Investigate suspicious outbound SSH.',
    objective: 'Identify root cause.',
    evidence: [
      { id: 'ev-1', label: 'FW Log', category: 'Log', content: 'ALLOW tcp/22 from 198.51.100.12' },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    maxScore: 1000,
    hints: ['Check rule order', 'Inspect source CIDR', 'Restrict to VPN'],
    expectedAnswer: 'Restrict rule 10.',
    evaluationCriteria: ['Root cause'],
    explanation: 'Permissive ACL allowed SSH.',
  };
}

function makeDraft(notes: string, updatedAt: string, revision?: number): SavedInvestigationDraft {
  return {
    answer: 'Option A',
    answerFormat: 'selection',
    selectedAnswers: { root_cause: 'opt_a' },
    notes,
    bookmarkedEvidenceIds: ['ev-1'],
    markedLines: {},
    ...(revision !== undefined ? { revision } : {}),
    updatedAt,
  };
}

describe('Pre-Beta Reliability — Backend Draft Revisions, Single-Layer Deletion & Races', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    adminState.docs.clear();
    adminState.writeOrder.length = 0;
    adminState.batchCommitCount = 0;
    adminState.failOnBatchNumber = null;
    adminState.txCount = 0;
  });

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function makeStores(): Promise<Array<{ label: string; store: PersistenceStore }>> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-prebeta-'));
    tempDirs.push(dir);
    const localConfig = loadServerConfig({
      dataDir: dir,
      firestoreAdminEnabled: false,
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
    });
    const firestoreConfig = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'test-project',
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
    });
    return [
      { label: 'LocalAtomicStore', store: new LocalAtomicStore(localConfig) },
      { label: 'FirestoreStore', store: await createPersistenceStore(firestoreConfig) },
    ];
  }

  it('rejects out-of-order concurrent draft saves using monotonic revision numbers (not timestamps alone)', async () => {
    for (const { label, store } of await makeStores()) {
      const scenario = makeScenario(UID_A, CID_1);
      await store.saveGeneratedChallengeToLibrary({
        uid: UID_A,
        scenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: SID_1,
      });

      const first = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Device A v1', '2026-12-19T12:00:01.000Z'),
        { expectedRevision: 0 }
      );
      expect(first.status, label).toBe('ok');
      expect(first.revision, label).toBe(1);

      const second = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Device A v2', '2026-12-19T12:00:02.000Z'),
        { expectedRevision: 1 }
      );
      expect(second.status, label).toBe('ok');
      expect(second.revision, label).toBe(2);

      // Delayed stale save with LATER client timestamp is STILL rejected by revision guard
      const stale = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Stale Device B overwrite', '2026-12-19T12:59:59.000Z'),
        { expectedRevision: 1 }
      );
      expect(stale.status, label).toBe('conflict');
      expect(stale.revision, label).toBe(2);
      expect(stale.existingDraft?.notes, label).toBe('Device A v2');

      const loaded = await store.getSavedChallengeForOwner(UID_A, CID_1);
      expect(loaded.status, label).toBe('ok');
      expect(loaded.entry?.draftState?.notes, label).toBe('Device A v2');
      expect(loaded.entry?.draftState?.revision, label).toBe(2);
    }
  });

  it('preserves existing draftState on replay start without overwriting and rejects stale writes after a new replay save', async () => {
    for (const { label, store } of await makeStores()) {
      const scenario = makeScenario(UID_A, CID_1);
      await store.saveGeneratedChallengeToLibrary({
        uid: UID_A,
        scenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: SID_1,
      });

      const savedDraft = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Pre-replay work', '2026-12-19T12:00:01.000Z'),
        { expectedRevision: 0 }
      );
      expect(savedDraft.status, label).toBe('ok');
      const preReplayRev = savedDraft.revision!;

      await store.recordSavedChallengeReplayStart(UID_A, CID_1, SID_REPLAY);
      const afterReplay = await store.getSavedChallengeForOwner(UID_A, CID_1);
      expect(afterReplay.status, label).toBe('ok');
      expect(afterReplay.entry?.draftState?.revision, label).toBe(preReplayRev);
      expect(afterReplay.entry?.draftState?.notes, label).toBe('Pre-replay work');
      expect(afterReplay.entry?.draftState?.selectedAnswers, label).toEqual({ root_cause: 'opt_a' });

      const freshSave = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Fresh replay note', '2026-12-19T12:06:00.000Z'),
        { expectedRevision: preReplayRev }
      );
      expect(freshSave.status, label).toBe('ok');
      expect(freshSave.revision, label).toBe(preReplayRev + 1);

      const overlappingAutosave = await store.saveChallengeDraft(
        UID_A,
        CID_1,
        makeDraft('Pre-reset stale autosave', '2026-12-19T12:07:00.000Z'),
        { expectedRevision: preReplayRev }
      );
      expect(overlappingAutosave.status, label).toBe('conflict');
      expect(overlappingAutosave.revision, label).toBe(preReplayRev + 1);
    }
  });

  it('persists durable tombstone and deletes client-only Firestore record when challenge is missing from backend', async () => {
    for (const { label, store } of await makeStores()) {
      if (label === 'FirestoreStore') {
        adminState.docs.set(`users/${UID_A}/savedChallenges/${CID_ONLY_CLIENT}`, {
          uid: UID_A,
          challengeId: CID_ONLY_CLIENT,
          title: 'Client-Only Orphan',
          domain: 'Firewall and ACL Security',
          difficulty: 'Medium',
          status: 'unfinished',
        });
      }

      const res = await store.deleteSavedChallenge(UID_A, CID_ONLY_CLIENT);
      expect(res, label).toBe('ok');

      // Client-only Firestore doc is removed by FirestoreStore
      if (label === 'FirestoreStore') {
        expect(adminState.docs.has(`users/${UID_A}/savedChallenges/${CID_ONLY_CLIENT}`)).toBe(false);
        expect(adminState.docs.has(`deletedDynamicChallenges/${UID_A}__${CID_ONLY_CLIENT}`)).toBe(true);
      }

      // Subsequent reads/saves cannot resurrect the deleted single-layer challenge
      expect((await store.getSavedChallengeForOwner(UID_A, CID_ONLY_CLIENT)).status, label).toBe('deleted');
      expect(
        (await store.saveChallengeDraft(UID_A, CID_ONLY_CLIENT, makeDraft('zombie', '2026-12-19T12:10:00.000Z'))).status,
        label
      ).toBe('deleted');
    }
  });

  it('enforces ownership on single-layer deletion and refuses to delete another user challenge', async () => {
    for (const { label, store } of await makeStores()) {
      const bobScenario = makeScenario(UID_B, CID_FOREIGN);
      await store.saveGeneratedChallengeToLibrary({
        uid: UID_B,
        scenario: bobScenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: SID_1,
      });

      const res = await store.deleteSavedChallenge(UID_A, CID_FOREIGN);
      expect(res, label).toBe('forbidden');
      expect((await store.getSavedChallengeForOwner(UID_B, CID_FOREIGN)).status, label).toBe('ok');
      expect((await store.getSavedChallengeForOwner(UID_A, CID_FOREIGN)).status, label).toBe('forbidden');
    }
  });

  it('returns HTTP 409 draft_conflict on stale PUT /draft and keeps deletion authoritative during simultaneous save + delete', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-prebeta-http-'));
    tempDirs.push(dir);
    const config = loadServerConfig({
      dataDir: dir,
      firestoreAdminEnabled: false,
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    await store.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario: makeScenario(UID_A, CID_1),
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });

    const { app } = await createApp({
      config,
      store,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      tokenVerifier: makeVerifier(),
      gemini: { generateScenario: vi.fn() } as unknown as GeminiGateway,
    });

    const r1 = await request(app)
      .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...makeDraft('v1', '2026-12-19T12:00:01.000Z'), expectedRevision: 0 });
    expect(r1.status).toBe(200);
    expect(r1.body.status).toBe('written');
    expect(r1.body.revision).toBe(1);

    const r2 = await request(app)
      .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...makeDraft('v2', '2026-12-19T12:00:02.000Z'), expectedRevision: 1 });
    expect(r2.status).toBe(200);
    expect(r2.body.revision).toBe(2);

    const rStale = await request(app)
      .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...makeDraft('stale', '2026-12-19T13:00:00.000Z'), expectedRevision: 1 });
    expect(rStale.status).toBe(409);
    expect(rStale.body.errorCode).toBe('draft_conflict');
    expect(rStale.body.revision).toBe(2);

    const [delRes] = await Promise.all([
      request(app)
        .delete(`/api/dynamic-challenges/library/${CID_1}`)
        .set('Authorization', 'Bearer token-a'),
      request(app)
        .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
        .set('Authorization', 'Bearer token-a')
        .send({ ...makeDraft('race', '2026-12-19T13:01:00.000Z'), expectedRevision: 2 }),
    ]);
    expect(delRes.status).toBe(200);
    const afterDelete = await request(app)
      .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...makeDraft('after-delete', '2026-12-19T13:02:00.000Z'), expectedRevision: 2 });
    expect(afterDelete.status).toBe(410);
    expect(afterDelete.body.errorCode).toBe('challenge_deleted');
  });

  it('recovers idempotently after a partial Firestore deletion batch failure', async () => {
    const firestoreConfig = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'test-project',
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
    });
    const store = await createPersistenceStore(firestoreConfig);
    await store.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario: makeScenario(UID_A, CID_1),
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });
    adminState.docs.set(`dynamicSessions/${SID_1}`, {
      sessionId: SID_1,
      challengeId: CID_1,
      ownerType: 'user',
      ownerId: UID_A,
    });
    adminState.docs.set(`users/${UID_A}/savedChallenges/${CID_1}`, {
      uid: UID_A,
      challengeId: CID_1,
    });

    adminState.batchCommitCount = 0;
    adminState.failOnBatchNumber = 1;
    await expect(store.deleteSavedChallenge(UID_A, CID_1)).rejects.toThrow(/Injected batch failure/);
    expect(adminState.docs.has(`deletedDynamicChallenges/${UID_A}__${CID_1}`)).toBe(true);
    expect((await store.getSavedChallengeForOwner(UID_A, CID_1)).status).toBe('deleted');

    adminState.failOnBatchNumber = null;
    const retryRes = await store.deleteSavedChallenge(UID_A, CID_1);
    expect(retryRes).toBe('ok');
    expect(adminState.docs.has(`dynamicSessions/${SID_1}`)).toBe(false);
    expect(adminState.docs.has(`users/${UID_A}/savedChallenges/${CID_1}`)).toBe(false);
    expect(adminState.docs.has(`deletedDynamicChallenges/${UID_A}__${CID_1}`)).toBe(true);
  });
});
