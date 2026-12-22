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
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  SAMPLE_WRONG_DYNAMIC_ANSWERS,
} from './helpers/dynamicSelectionFixture';

// ── Shared in-memory Admin Firestore mock (for FirestoreStore parity & browser-termination tests) ──
const adminState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  writeOrder: [] as Array<{ op: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }>,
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
      return { empty: docs.length === 0, size: docs.length, docs };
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
      const ops: Array<() => void> = [];
      return {
        delete(ref: { path: string }) {
          ops.push(() => {
            adminState.writeOrder.push({ op: 'delete', path: ref.path });
            adminState.docs.delete(ref.path);
          });
        },
        set(ref: { path: string }, data: Record<string, unknown>, options?: { merge?: boolean }) {
          ops.push(() => {
            adminState.writeOrder.push({ op: 'set', path: ref.path, data: structuredClone(data) });
            const cur = options?.merge ? adminState.docs.get(ref.path) ?? {} : {};
            adminState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          ops.push(() => {
            adminState.writeOrder.push({ op: 'update', path: ref.path, data: structuredClone(data) });
            const cur = adminState.docs.get(ref.path) ?? {};
            adminState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const staged: Array<() => void> = [];
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) => {
          staged.push(() => {
            adminState.writeOrder.push({ op: 'set', path: ref.path, data: structuredClone(data) });
            const cur = options?.merge ? adminState.docs.get(ref.path) ?? {} : {};
            adminState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update: (ref: any, data: Record<string, unknown>) => {
          staged.push(() => {
            adminState.writeOrder.push({ op: 'update', path: ref.path, data: structuredClone(data) });
            const cur = adminState.docs.get(ref.path);
            if (!cur) throw new Error(`Document not found: ${ref.path}`);
            adminState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete: (ref: any) => {
          staged.push(() => {
            adminState.writeOrder.push({ op: 'delete', path: ref.path });
            adminState.docs.delete(ref.path);
          });
        },
      };
      const result = await fn(tx);
      for (const run of staged) run();
      return result;
    },
  };
}

// ── Shared in-memory Client Firestore mock (for firestoreSync.ts tests) ──
const clientFsState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  currentUid: 'uid-a' as string | null,
}));

vi.mock('firebase-admin/app', () => ({
  getApp: () => ({ name: '[DEFAULT]' }),
  getApps: () => [{ name: '[DEFAULT]' }],
  initializeApp: () => ({ name: '[DEFAULT]' }),
  applicationDefault: () => ({}),
  cert: () => ({}),
}));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => makeFakeAdminDb(),
  FieldValue: {
    serverTimestamp: () => new Date().toISOString(),
    increment: (n: number) => ({ __op: 'inc', value: n }),
    arrayUnion: (...vals: unknown[]) => vals,
  },
}));
vi.mock('../src/utils/firebase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/firebase')>();
  return {
    ...actual,
    auth: {
      get currentUser() {
        return clientFsState.currentUid
          ? { uid: clientFsState.currentUid, emailVerified: true }
          : null;
      },
    },
    db: { __mockClientDb: true },
    getFirebaseRuntimeIdentity: () => ({ projectId: 'test-proj', databaseId: '(default)' }),
  };
});
vi.mock('firebase/firestore', () => {
  const makePath = (segments: string[]) => segments.join('/');
  class MockTimestamp {
    constructor(public seconds = 0, public nanoseconds = 0) {}
    toDate() {
      return new Date(this.seconds * 1000);
    }
    static fromDate(d: Date) {
      return new MockTimestamp(Math.floor(d.getTime() / 1000), 0);
    }
  }
  return {
    Timestamp: MockTimestamp,
    getFirestore: () => ({ __mockClientDb: true }),
    initializeFirestore: () => ({ __mockClientDb: true }),
    doc: (_db: unknown, ...segments: string[]) => ({
      path: makePath(segments),
      id: segments[segments.length - 1],
    }),
    collection: (_db: unknown, ...segments: string[]) => ({
      path: makePath(segments),
    }),
    serverTimestamp: () => new Date().toISOString(),
    increment: (n: number) => n,
    arrayUnion: (...vals: unknown[]) => vals,
    getDoc: async (ref: { path: string; id: string }) => {
      const d = clientFsState.docs.get(ref.path);
      return {
        id: ref.id,
        exists: () => d !== undefined,
        data: () => (d ? structuredClone(d) : undefined),
      };
    },
    getDocs: async (colRef: { path: string }) => {
      const prefix = `${colRef.path}/`;
      const docs: any[] = [];
      for (const [p, d] of clientFsState.docs.entries()) {
        if (!p.startsWith(prefix)) continue;
        const tail = p.slice(prefix.length);
        if (tail.includes('/')) continue;
        docs.push({
          id: tail,
          exists: () => true,
          data: () => structuredClone(d),
        });
      }
      return { docs, empty: docs.length === 0, size: docs.length };
    },
    setDoc: async (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
      const cur = opts?.merge ? clientFsState.docs.get(ref.path) ?? {} : {};
      clientFsState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
    },
    updateDoc: async (ref: { path: string }, data: Record<string, unknown>) => {
      const cur = clientFsState.docs.get(ref.path);
      if (!cur) {
        const err = new Error('not-found') as Error & { code?: string };
        err.code = 'not-found';
        throw err;
      }
      clientFsState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
    },
    deleteDoc: async (ref: { path: string }) => {
      clientFsState.docs.delete(ref.path);
    },
    query: (col: unknown) => col,
    where: () => ({}),
    orderBy: () => ({}),
    limit: () => ({}),
    writeBatch: () => {
      const ops: Array<() => void> = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          ops.push(() => {
            const cur = opts?.merge ? clientFsState.docs.get(ref.path) ?? {} : {};
            clientFsState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update: (ref: { path: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            const cur = clientFsState.docs.get(ref.path) ?? {};
            clientFsState.docs.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete: (ref: { path: string }) => {
          ops.push(() => {
            clientFsState.docs.delete(ref.path);
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    runTransaction: async <T,>(_db: unknown, fn: (tx: any) => Promise<T>): Promise<T> => {
      const staged = new Map<string, Record<string, unknown> | null>();
      const tx = {
        async get(ref: { path: string; id: string }) {
          const d = clientFsState.docs.get(ref.path);
          return {
            id: ref.id,
            exists: () => d !== undefined,
            data: () => (d ? structuredClone(d) : undefined),
          };
        },
        set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          const cur = opts?.merge ? clientFsState.docs.get(ref.path) ?? {} : {};
          staged.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          const cur = clientFsState.docs.get(ref.path);
          if (!cur) throw new Error(`not-found: ${ref.path}`);
          staged.set(ref.path, { ...structuredClone(cur), ...structuredClone(data) });
        },
        delete(ref: { path: string }) {
          staged.set(ref.path, null);
        },
      };
      const result = await fn(tx);
      for (const [p, v] of staged.entries()) {
        if (v === null) clientFsState.docs.delete(p);
        else clientFsState.docs.set(p, v);
      }
      return result;
    },
  };
});

import { createEligibleTestApp as createApp } from './helpers/eligibilityTestHelper';
import {
  createPersistenceStore,
  LocalAtomicStore,
  type PersistenceStore,
  type SavedInvestigationDraft as ServerDraft,
  type SavedScenarioRecord,
  type UserSavedChallengeEntry,
} from '../server/store';
import {
  recordSavedChallengeReplayInFirestore,
  saveChallengeToFirestore,
  toggleSavedChallengeFavoriteInFirestore,
  updateSavedChallengeDraftInFirestore,
  updateSavedChallengeHintsInFirestore,
} from '../src/utils/firestoreSync';
import type { DynamicChallengePublic } from '../src/types/game';

const SECRET = 'consistency-test-seal-secret-0123456789abcdef';

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-a') {
      return { uid: 'uid-a', email: 'a@example.com', emailVerified: true, name: 'Analyst A' };
    }
    if (token === 'token-b') {
      return { uid: 'uid-b', email: 'b@example.com', emailVerified: true, name: 'Analyst B' };
    }
    throw new Error('Invalid token');
  };
}

function makeGateway(): GeminiGateway {
  return {
    generateScenario: vi.fn(async () => ({
      title: 'Lateral Movement Investigation',
      domain: 'Incident Response',
      difficulty: 'Medium',
      environment: 'Production Cloud Edge',
      severity: 'High',
      briefing: 'Investigate suspicious outbound staging activity.',
      objective: 'Identify the primary entry vector and containment steps.',
      evidence: [{ id: 'ev-1', label: 'edge.log', category: 'Log', content: 'POST /admin 200' }],
      hints: ['Check edge.log', 'Check OAuth scopes', 'Check exfil destination'] as [string, string, string],
      expectedAnswer: 'Revoke OAuth token and rotate credentials.',
      explanation: 'Permissive fallback allowed lateral movement.',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
      evaluationCriteria: ['Root cause'],
      stepByStepExplanation: ['Step 1'],
      keyEvidenceSupportingSolution: ['ev-1'],
      defensiveRecommendations: ['Short-lived tokens'],
    })),
    askTutorStream: vi.fn(),
    managesGlobalBudget: false,
  } as unknown as GeminiGateway;
}

function makePublicChallenge(challengeId: string, sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'): DynamicChallengePublic {
  return {
    sessionId,
    challengeId,
    incidentId: 'INC-2026-9901',
    environment: 'Production Cloud Edge',
    severity: 'High',
    title: 'Lateral Movement Investigation',
    domain: 'Incident Response',
    difficulty: 'Medium',
    briefing: 'Investigate suspicious outbound staging activity.',
    objective: 'Identify the primary entry vector and containment steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'edge.log',
        category: 'Log',
        content: '2026-01-01T00:00:00Z POST /admin 200',
      },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 3,
    savedToLibrary: true,
    generatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makeScenario(uid: string, challengeId: string): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: 'INC-2026-9901',
    ownerUid: uid,
    version: 2,
    generatedAt: '2026-01-01T00:00:00.000Z',
    source: 'live_generated',
    title: 'Lateral Movement Investigation',
    domain: 'Incident Response',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Production Cloud Edge',
    briefing: 'Investigate suspicious outbound staging activity.',
    objective: 'Identify the primary entry vector and containment steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'edge.log',
        category: 'Log',
        content: '2026-01-01T00:00:00Z POST /admin 200',
      },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    maxScore: 1000,
    hints: ['Check edge.log', 'Check OAuth scopes', 'Check exfil destination'],
    expectedAnswer: 'Revoke OAuth token and rotate credentials.',
    evaluationCriteria: ['Root cause'],
    explanation: 'Permissive fallback allowed lateral movement.',
  };
}

function makeMockUser(uid = 'uid-a') {
  return {
    uid,
    email: `${uid}@example.com`,
    emailVerified: true,
    getIdToken: async () => 'token-a',
  } as any;
}

function makeDraft(
  notes: string,
  updatedAt: string,
  extra?: Partial<ServerDraft>
): ServerDraft {
  return {
    answer: 'Option A',
    answerFormat: 'selection',
    selectedAnswers: { root_cause: 'opt_a' },
    notes,
    bookmarkedEvidenceIds: ['ev-1'],
    markedLines: {},
    updatedAt,
    ...extra,
  };
}

async function seedStoreChallenge(
  store: PersistenceStore,
  uid: string,
  challengeId: string,
  sessionId: string
) {
  await store.saveGeneratedChallengeToLibrary({
    uid,
    scenario: makeScenario(uid, challengeId),
    maxAttempts: 3,
    maxSavedPerUser: 50,
    initialSessionId: sessionId,
  });
}

describe('Pre-Beta Consistency: Draft Revisions & Authoritative Deletion (All 10 Scenarios)', () => {
  let tmpDir: string;
  let localStore: LocalAtomicStore;
  let fsStore: PersistenceStore;

  beforeEach(async () => {
    adminState.docs.clear();
    adminState.writeOrder = [];
    clientFsState.docs.clear();
    clientFsState.currentUid = 'uid-a';
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-consistency-'));
    const localConfig = loadServerConfig({
      dataDir: path.join(tmpDir, 'data'),
      firestoreAdminEnabled: false,
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
      geminiApiKey: 'test-key',
    });
    const fsConfig = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'test-proj',
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
      geminiApiKey: 'test-key',
    });
    localStore = new LocalAtomicStore(localConfig);
    fsStore = await createPersistenceStore(fsConfig);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function buildTestApp() {
    const config = loadServerConfig({
      dataDir: path.join(tmpDir, 'data'),
      firestoreAdminEnabled: false,
      scenarioSealSecret: SECRET,
      fallbackChallengePoolEnabled: false,
      geminiApiKey: 'test-key',
    });
    const { app } = await createApp({
      config,
      store: localStore,
      tokenVerifier: makeVerifier(),
      gemini: makeGateway(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
    });
    return app;
  }

  // Scenario 1: Autosave followed by incorrect submission, resubmission, and correct submission
  it('Scenario 1: autosave -> incorrect submit -> resubmit -> correct submit advances revisions monotonically in backend and Firestore', async () => {
    const app = await buildTestApp();
    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-a')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    expect(gen.status).toBe(200);
    const { sessionId, challengeId } = gen.body as { sessionId: string; challengeId: string };

    const user = makeMockUser('uid-a');
    const pub = makePublicChallenge(challengeId, sessionId);
    const initFs = await saveChallengeToFirestore(user, { challenge: pub, isNewCreation: true });
    expect(initFs.ok).toBe(true);

    // Step 1: Autosave (rev 0 -> 1)
    const draft1 = makeDraft('autosave 1', '2026-01-01T00:01:00.000Z', {
      selectedAnswers: SAMPLE_WRONG_DYNAMIC_ANSWERS,
    });
    const autoServer = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send(draft1);
    expect(autoServer.status).toBe(200);
    expect(autoServer.body.revision).toBe(1);

    const autoFs = await updateSavedChallengeDraftInFirestore(user, challengeId, draft1);
    expect(autoFs).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 1 });

    // Step 2: Incorrect submission + draft sync (rev 1 -> 2)
    const wrongSubmit = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-a')
      .send({ answer: 'wrong', answers: SAMPLE_WRONG_DYNAMIC_ANSWERS });
    expect(wrongSubmit.status).toBe(200);
    expect(wrongSubmit.body.correct).toBe(false);

    const draft2 = makeDraft('after wrong submit', '2026-01-01T00:02:00.000Z', {
      selectedAnswers: SAMPLE_WRONG_DYNAMIC_ANSWERS,
      revision: 1,
    });
    const sub1Server = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...draft2, expectedRevision: 1 });
    expect(sub1Server.status).toBe(200);
    expect(sub1Server.body.revision).toBe(2);

    const sub1Fs = await saveChallengeToFirestore(user, {
      challenge: pub,
      draftState: draft2,
      expectedDraftRevision: 1,
      latestEvaluation: wrongSubmit.body,
    });
    expect(sub1Fs).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 2 });

    // Step 3: Correct resubmission + draft sync (rev 2 -> 3)
    const rightSubmit = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer token-a')
      .send({ answer: 'correct', answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(rightSubmit.status).toBe(200);
    expect(rightSubmit.body.correct).toBe(true);

    const draft3 = makeDraft('final correct notes', '2026-01-01T00:03:00.000Z', {
      selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
      completed: true,
      revision: 2,
    });
    const sub2Server = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ ...draft3, expectedRevision: 2 });
    expect(sub2Server.status).toBe(200);
    expect(sub2Server.body.revision).toBe(3);

    const sub2Fs = await saveChallengeToFirestore(user, {
      challenge: pub,
      draftState: draft3,
      expectedDraftRevision: 2,
      latestEvaluation: rightSubmit.body,
      solutionBreakdown: rightSubmit.body.solutionBreakdown,
    });
    expect(sub2Fs).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 3 });
  });

  // Scenario 2: Autosave followed by View Solution
  it('Scenario 2: autosave followed by View Solution (/give-up) returns authoritative draftRevision and syncs cleanly to Firestore without 409', async () => {
    const app = await buildTestApp();
    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-a')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    const { sessionId, challengeId } = gen.body as { sessionId: string; challengeId: string };

    const user = makeMockUser('uid-a');
    const pub = makePublicChallenge(challengeId, sessionId);
    await saveChallengeToFirestore(user, { challenge: pub, isNewCreation: true });

    const draft1 = makeDraft('stuck on lateral pivot', '2026-01-01T00:01:00.000Z');
    const autoServer = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send(draft1);
    expect(autoServer.body.revision).toBe(1);
    const autoFs = await updateSavedChallengeDraftInFirestore(user, challengeId, draft1);
    expect(autoFs.draftRevision).toBe(1);

    // View Solution with draftState revision: 1 -> backend advances to rev 2 and returns draftPersisted + draftRevision
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer token-a')
      .send({
        draftState: { ...draft1, revision: 1, completed: true, updatedAt: '2026-01-01T00:02:00.000Z' },
      });
    expect(giveUpRes.status).toBe(200);
    expect(giveUpRes.body.gaveUp).toBe(true);
    expect(giveUpRes.body.draftPersisted).toBe(true);
    expect(giveUpRes.body.draftRevision).toBe(2);
    expect(giveUpRes.body.draftConflict).toBeUndefined();

    // Client syncs to Firestore using pre-give-up revision (1) -> Firestore advances cleanly to 2
    const fsGiveUp = await saveChallengeToFirestore(user, {
      challenge: pub,
      draftState: { ...draft1, revision: 1, completed: true, updatedAt: '2026-01-01T00:02:00.000Z' },
      expectedDraftRevision: 1,
      latestEvaluation: giveUpRes.body,
      solutionBreakdown: giveUpRes.body.solutionBreakdown,
    });
    expect(fsGiveUp).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 2 });
  });

  // Scenario 3: Completed challenge replay with existing draft revisions
  it('Scenario 3: replaying a completed challenge preserves prior draft until saved, advances revision cleanly on save, and rejects stale writes', async () => {
    const app = await buildTestApp();
    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-a')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    const { sessionId, challengeId } = gen.body as { sessionId: string; challengeId: string };

    // Save rev 1, then give up (completed at rev 2)
    await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send(makeDraft('n1', '2026-01-01T00:01:00.000Z'));

    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer token-a')
      .send({
        draftState: makeDraft('n1', '2026-01-01T00:02:00.000Z', { revision: 1, completed: true }),
      });
    expect(giveUpRes.body.draftRevision).toBe(2);

    // Replay from library without saving preserves existing completed draft at rev 2
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-a')
      .send({});
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.draftState?.revision).toBe(2);
    expect(replayRes.body.draftState?.notes).toBe('n1');
    expect(replayRes.body.draftState?.completed).toBe(true);

    // First save during replay with expectedRevision 2 succeeds -> revision 3
    const freshWrite = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({
        ...makeDraft('replay note', '2026-01-01T00:04:00.000Z'),
        expectedRevision: 2,
      });
    expect(freshWrite.status).toBe(200);
    expect(freshWrite.body.revision).toBe(3);

    // Stale write with pre-replay revision 2 is rejected with 409 and returns authoritative revision 3
    const staleWrite = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({
        ...makeDraft('stale', '2026-01-01T00:05:00.000Z'),
        expectedRevision: 2,
      });
    expect(staleWrite.status).toBe(409);
    expect(staleWrite.body.revision).toBe(3);

    // Resuming the saved replay draft with preserveDraft: true keeps rev 3 intact
    const resumeReplayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', 'Bearer token-a')
      .send({ preserveDraft: true });
    expect(resumeReplayRes.status).toBe(200);
    expect(resumeReplayRes.body.draftState?.revision).toBe(3);
    expect(resumeReplayRes.body.draftState?.notes).toBe('replay note');
  });

  // Scenario 4: Concurrent saves from different devices
  it('Scenario 4: concurrent saves from two devices reject the stale write without overwriting newer answers in both backend and Firestore', async () => {
    const user = makeMockUser('uid-a');
    const challengeId = '44444444-4444-4444-8444-444444444444';
    const sessionId = '44444444-aaaa-4444-8444-444444444444';
    const pub = makePublicChallenge(challengeId, sessionId);
    await seedStoreChallenge(localStore, 'uid-a', challengeId, sessionId);
    await seedStoreChallenge(fsStore, 'uid-a', challengeId, sessionId);
    await saveChallengeToFirestore(user, { challenge: pub, isNewCreation: true });

    const baseDraft = makeDraft('base', '2026-01-01T00:01:00.000Z');
    expect(await localStore.saveChallengeDraft('uid-a', challengeId, baseDraft)).toMatchObject({
      status: 'ok',
      revision: 1,
    });
    expect(await fsStore.saveChallengeDraft('uid-a', challengeId, baseDraft)).toMatchObject({
      status: 'ok',
      revision: 1,
    });
    expect(await updateSavedChallengeDraftInFirestore(user, challengeId, baseDraft)).toMatchObject({
      ok: true,
      status: 'written',
      draftRevision: 1,
    });

    // Device A saves rev 1 -> 2
    const deviceADraft = makeDraft('Device A notes', '2026-01-01T00:02:00.000Z');
    expect(
      await localStore.saveChallengeDraft('uid-a', challengeId, deviceADraft, { expectedRevision: 1 })
    ).toMatchObject({ status: 'ok', revision: 2 });
    expect(
      await fsStore.saveChallengeDraft('uid-a', challengeId, deviceADraft, { expectedRevision: 1 })
    ).toMatchObject({ status: 'ok', revision: 2 });
    expect(
      await updateSavedChallengeDraftInFirestore(user, challengeId, deviceADraft, { expectedRevision: 1 })
    ).toMatchObject({ ok: true, status: 'written', draftRevision: 2 });

    // Device B (stale rev 1) attempts to overwrite -> conflict in all 3 layers, preserving Device A's newer draft
    const deviceBDraft = makeDraft('Device B stale notes', '2026-01-01T00:03:00.000Z');
    const cLocal = await localStore.saveChallengeDraft('uid-a', challengeId, deviceBDraft, {
      expectedRevision: 1,
    });
    expect(cLocal.status).toBe('conflict');
    expect(cLocal.revision).toBe(2);
    expect(cLocal.existingDraft?.notes).toBe('Device A notes');

    const cAdmin = await fsStore.saveChallengeDraft('uid-a', challengeId, deviceBDraft, {
      expectedRevision: 1,
    });
    expect(cAdmin.status).toBe('conflict');
    expect(cAdmin.revision).toBe(2);
    expect(cAdmin.existingDraft?.notes).toBe('Device A notes');

    const cClient = await updateSavedChallengeDraftInFirestore(user, challengeId, deviceBDraft, {
      expectedRevision: 1,
    });
    expect(cClient.ok).toBe(false);
    expect(cClient.status).toBe('stale_conflict');
    expect(cClient.draftPersisted).toBe(false);
    expect(cClient.draftRevision).toBe(2);
    expect(cClient.existingDraft?.notes).toBe('Device A notes');
  });

  // Scenario 5: Revision divergence between backend and client Firestore
  it('Scenario 5: revision divergence (backend rev 1 vs Firestore rev 3) converges monotonically to rev 4 without false conflicts', async () => {
    const user = makeMockUser('uid-a');
    const challengeId = '55555555-5555-4555-8555-555555555555';
    const sessionId = '55555555-aaaa-4555-8555-555555555555';
    const pub = makePublicChallenge(challengeId, sessionId);
    await seedStoreChallenge(localStore, 'uid-a', challengeId, sessionId);
    await seedStoreChallenge(fsStore, 'uid-a', challengeId, sessionId);
    await saveChallengeToFirestore(user, { challenge: pub, isNewCreation: true });

    // Backend at rev 1
    await localStore.saveChallengeDraft('uid-a', challengeId, makeDraft('v1', '2026-01-01T00:01:00.000Z'));
    await fsStore.saveChallengeDraft('uid-a', challengeId, makeDraft('v1', '2026-01-01T00:01:00.000Z'));

    // Client Firestore advances to rev 3
    await updateSavedChallengeDraftInFirestore(user, challengeId, makeDraft('v1', '2026-01-01T00:01:00.000Z'));
    await updateSavedChallengeDraftInFirestore(user, challengeId, makeDraft('v2', '2026-01-01T00:02:00.000Z'), {
      expectedRevision: 1,
    });
    const fsRev3 = await updateSavedChallengeDraftInFirestore(
      user,
      challengeId,
      makeDraft('v3', '2026-01-01T00:03:00.000Z'),
      { expectedRevision: 2 }
    );
    expect(fsRev3.draftRevision).toBe(3);

    // Next save with expectedRevision: 3 converges all layers cleanly to revision 4
    expect(
      await localStore.saveChallengeDraft('uid-a', challengeId, makeDraft('v4', '2026-01-01T00:04:00.000Z'), {
        expectedRevision: 3,
      })
    ).toMatchObject({ status: 'ok', revision: 4 });
    expect(
      await fsStore.saveChallengeDraft('uid-a', challengeId, makeDraft('v4', '2026-01-01T00:04:00.000Z'), {
        expectedRevision: 3,
      })
    ).toMatchObject({ status: 'ok', revision: 4 });
    expect(
      await updateSavedChallengeDraftInFirestore(
        user,
        challengeId,
        makeDraft('v4', '2026-01-01T00:04:00.000Z'),
        { expectedRevision: 3 }
      )
    ).toMatchObject({ ok: true, status: 'written', draftRevision: 4 });
  });

  // Scenario 6: Metadata updates that do not persist the intended draft
  it('Scenario 6: metadata-only updates or conflicted draft saves never falsely report draftPersisted: true', async () => {
    const user = makeMockUser('uid-a');
    const challengeId = '66666666-6666-4666-8666-666666666666';
    const pub = makePublicChallenge(challengeId, '66666666-aaaa-4666-8666-666666666666');
    await saveChallengeToFirestore(user, { challenge: pub, isNewCreation: true });

    await updateSavedChallengeDraftInFirestore(user, challengeId, makeDraft('r1', '2026-01-01T00:01:00.000Z'));
    await updateSavedChallengeDraftInFirestore(user, challengeId, makeDraft('r2', '2026-01-01T00:02:00.000Z'), {
      expectedRevision: 1,
    });
    await updateSavedChallengeDraftInFirestore(
      user,
      challengeId,
      makeDraft('r3-latest', '2026-01-01T00:03:00.000Z'),
      { expectedRevision: 2 }
    );

    // Pure metadata update (no draftState) -> draftPersisted: false, metadataPersisted: true, existing draft untouched
    const metaOnly = await saveChallengeToFirestore(user, {
      challenge: pub,
      summary: {
        challengeId,
        incidentId: pub.incidentId!,
        title: pub.title,
        domain: pub.domain,
        difficulty: pub.difficulty,
        severity: 'High',
        environment: pub.environment!,
        maxScore: 1000,
        source: 'live_generated',
        version: 1,
        generatedAt: pub.generatedAt!,
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 0,
        bestScorePercent: 0,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 1,
        favorite: true,
        lastPlayedAt: '2026-01-01T00:04:00.000Z',
        completedAt: null,
        hasDraft: true,
      },
    });
    expect(metaOnly.ok).toBe(true);
    expect(metaOnly.draftPersisted).toBe(false);
    expect(metaOnly.metadataPersisted).toBe(true);
    const storedAfterMeta = clientFsState.docs.get(`users/uid-a/savedChallenges/${challengeId}`);
    expect((storedAfterMeta?.draftState as ServerDraft)?.notes).toBe('r3-latest');

    // Stale draftState passed alongside evaluation update -> ok: false, stale_conflict, draftPersisted: false
    const staleSubmitSave = await saveChallengeToFirestore(user, {
      challenge: pub,
      draftState: makeDraft('stale-overwrite-attempt', '2026-01-01T00:05:00.000Z', { revision: 1 }),
      expectedDraftRevision: 1,
      latestEvaluation: {
        sessionId: pub.sessionId,
        resultStatus: 'incorrect',
        correct: false,
        scorePercent: 30,
        score: 300,
        pointsAwarded: 0,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: 'Try again',
        keyPointsCovered: [],
        keyPointsMissed: [],
        attemptsUsed: 1,
        maxAttempts: 3,
        attemptsRemaining: 2,
        canRetry: true,
        completed: false,
        gaveUp: false,
        solutionBreakdown: null,
        alreadySubmitted: false,
      },
    });
    expect(staleSubmitSave).toMatchObject({
      ok: false,
      status: 'stale_conflict',
      draftPersisted: false,
      draftRevision: 3,
    });
    expect(staleSubmitSave.existingDraft?.notes).toBe('r3-latest');
    const storedAfterConflict = clientFsState.docs.get(`users/uid-a/savedChallenges/${challengeId}`);
    expect((storedAfterConflict?.draftState as ServerDraft)?.notes).toBe('r3-latest');
  });

  // Scenario 7: Deletion followed by delayed autosave
  it('Scenario 7: deletion followed by delayed autosave returns 410 on backend without resurrection and exposes deletedIds in /library', async () => {
    const app = await buildTestApp();
    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-a')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    const { challengeId } = gen.body as { challengeId: string };

    const delRes = await request(app)
      .delete(`/api/dynamic-challenges/library/${challengeId}`)
      .set('Authorization', 'Bearer token-a');
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBe(true);

    const delayedDraft = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send(makeDraft('delayed autosave', new Date().toISOString()));
    expect(delayedDraft.status).toBe(410);
    expect(delayedDraft.body.errorCode).toBe('challenge_deleted');

    const libRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-a');
    expect(libRes.status).toBe(200);
    expect(libRes.body.items.some((i: any) => i.challengeId === challengeId)).toBe(false);
    expect(libRes.body.deletedIds).toContain(challengeId);
  });

  // Scenario 8: Backend deletion followed by browser termination before client cleanup
  it('Scenario 8: FirestoreStore.deleteSavedChallenge durably writes private/deletedChallenges tombstone and removes client savedChallenges doc & tutor thread server-side', async () => {
    const challengeId = '88888888-8888-4888-8888-888888888888';
    const sessionId = '88888888-aaaa-4888-8888-888888888888';
    await seedStoreChallenge(fsStore, 'uid-a', challengeId, sessionId);

    // Seed client-visible Firestore docs (savedChallenges + dynamicActivity + tutorThreads + message) as if browser created them
    adminState.docs.set(`users/uid-a/savedChallenges/${challengeId}`, {
      uid: 'uid-a',
      challengeId,
      status: 'unfinished',
      title: 'Lateral Movement Investigation',
    });
    adminState.docs.set(`users/uid-a/dynamicActivity/${challengeId}`, {
      uid: 'uid-a',
      challengeId,
      status: 'unfinished',
      title: 'Lateral Movement Investigation',
    });
    adminState.docs.set(`users/uid-a/tutorThreads/dynamic_${challengeId}`, {
      uid: 'uid-a',
      mode: 'dynamic',
      scopeKey: challengeId,
    });
    adminState.docs.set(`users/uid-a/tutorThreads/dynamic_${challengeId}/messages/m1`, {
      uid: 'uid-a',
      role: 'user',
      content: 'Help me',
    });

    // Server deletes challenge; browser immediately terminates (ZERO client cleanup calls!)
    const deleted = await fsStore.deleteSavedChallenge('uid-a', challengeId);
    expect(deleted).toBe('ok');

    // Verify durable server tombstone AND client-visible private/deletedChallenges tombstone exist
    expect(adminState.docs.has(`deletedDynamicChallenges/uid-a__${challengeId}`)).toBe(true);
    const clientTombstone = adminState.docs.get('users/uid-a/private/deletedChallenges');
    expect(clientTombstone).toBeDefined();
    expect(Object.keys(clientTombstone!).sort()).toEqual(['createdAt', 'deletedIds', 'uid', 'updatedAt']);
    expect(clientTombstone!.uid).toBe('uid-a');
    expect(clientTombstone!.deletedIds).toContain(challengeId);
    expect(clientTombstone!.createdAt).toBeInstanceOf(Date);
    expect(clientTombstone!.updatedAt).toBeInstanceOf(Date);

    // Verify client-visible savedChallenges, dynamicActivity, and tutor thread/messages were purged server-side
    expect(adminState.docs.has(`users/uid-a/savedChallenges/${challengeId}`)).toBe(false);
    expect(adminState.docs.has(`users/uid-a/dynamicActivity/${challengeId}`)).toBe(false);
    expect(adminState.docs.has(`users/uid-a/tutorThreads/dynamic_${challengeId}`)).toBe(false);
    expect(adminState.docs.has(`users/uid-a/tutorThreads/dynamic_${challengeId}/messages/m1`)).toBe(false);

    // Verify tombstone writes occurred BEFORE deletions in writeOrder
    const firstTombIdx = adminState.writeOrder.findIndex(
      (w) => w.path === `deletedDynamicChallenges/uid-a__${challengeId}`
    );
    const clientTombIdx = adminState.writeOrder.findIndex(
      (w) => w.path === 'users/uid-a/private/deletedChallenges'
    );
    const firstDelIdx = adminState.writeOrder.findIndex((w) => w.op === 'delete');
    expect(firstTombIdx).toBeGreaterThanOrEqual(0);
    expect(clientTombIdx).toBeGreaterThanOrEqual(0);
    expect(firstTombIdx).toBeLessThan(firstDelIdx);
    expect(clientTombIdx).toBeLessThan(firstDelIdx);

    // Mirror server-written client tombstone into clientFsState and verify stale client write is rejected!
    clientFsState.docs.set('users/uid-a/private/deletedChallenges', structuredClone(clientTombstone!));
    const user = makeMockUser('uid-a');
    const staleCreate = await saveChallengeToFirestore(user, {
      challenge: makePublicChallenge(challengeId, sessionId),
    });
    expect(staleCreate).toMatchObject({ ok: false, status: 'deleted' });

    // Idempotent retry of deleteSavedChallenge succeeds without error
    expect(await fsStore.deleteSavedChallenge('uid-a', challengeId)).toBe('ok');
  });

  // Scenario 9: Stale synchronization from another device after deletion
  it('Scenario 9: stale sync, rehydration, favorite, hints, and replay from another device after deletion are all rejected across layers', async () => {
    const user = makeMockUser('uid-a');
    const challengeId = '99999999-9999-4999-8999-999999999999';
    const sessionId = '99999999-aaaa-4999-8999-999999999999';
    const pub = makePublicChallenge(challengeId, sessionId);
    await seedStoreChallenge(localStore, 'uid-a', challengeId, sessionId);
    await seedStoreChallenge(fsStore, 'uid-a', challengeId, sessionId);

    // Delete in both stores
    expect(await localStore.deleteSavedChallenge('uid-a', challengeId)).toBe('ok');
    expect(await fsStore.deleteSavedChallenge('uid-a', challengeId)).toBe('ok');

    // Stale rehydration attempts return 'deleted' in BOTH LocalAtomicStore and FirestoreStore
    const entry: Omit<UserSavedChallengeEntry, 'entryId'> = {
      uid: 'uid-a',
      challengeId,
      incidentId: 'INC-2026-9901',
      title: pub.title,
      domain: pub.domain,
      difficulty: pub.difficulty,
      severity: 'High',
      environment: pub.environment!,
      maxScore: 1000,
      source: 'live_generated',
      version: 2,
      generatedAt: pub.generatedAt!,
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
      lastPlayedAt: pub.generatedAt!,
      completedAt: null,
      activeSessionId: sessionId,
      draftState: null,
      latestEvaluation: null,
      lastSubmittedAnswer: null,
    };
    const rehydrateInput = {
      uid: 'uid-a',
      scenario: makeScenario('uid-a', challengeId),
      entry,
      maxSavedPerUser: 50,
    };
    expect(await localStore.upsertRehydratedSavedChallenge(rehydrateInput)).toMatchObject({
      status: 'deleted',
    });
    expect(await fsStore.upsertRehydratedSavedChallenge(rehydrateInput)).toMatchObject({
      status: 'deleted',
    });

    // Client Firestore stale doc + tombstone present -> ALL mutation helpers return 'deleted'
    clientFsState.docs.set(`users/uid-a/savedChallenges/${challengeId}`, {
      uid: 'uid-a',
      challengeId,
      status: 'unfinished',
      replayCount: 0,
      hintsRevealed: 0,
      revealedHints: [],
    });
    clientFsState.docs.set('users/uid-a/private/deletedChallenges', {
      uid: 'uid-a',
      deletedIds: [challengeId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    expect(await saveChallengeToFirestore(user, { challenge: pub })).toMatchObject({
      ok: false,
      status: 'deleted',
    });
    expect(
      await updateSavedChallengeDraftInFirestore(user, challengeId, makeDraft('stale', new Date().toISOString()))
    ).toMatchObject({ ok: false, status: 'deleted' });
    expect(await toggleSavedChallengeFavoriteInFirestore(user, challengeId, true)).toMatchObject({
      ok: false,
      status: 'deleted',
    });
    expect(await updateSavedChallengeHintsInFirestore(user, challengeId, 1, ['Hint 1'])).toMatchObject({
      ok: false,
      status: 'deleted',
    });
    expect(await recordSavedChallengeReplayInFirestore(user, challengeId, 1)).toMatchObject({
      ok: false,
      status: 'deleted',
    });
  });

  // Scenario 10: Existing legacy drafts without revisions
  it('Scenario 10: existing legacy drafts lacking revision upgrade cleanly to revision 1 without conflicts across all storage layers', async () => {
    const user = makeMockUser('uid-a');
    const challengeId = '10101010-1010-4010-8010-101010101010';
    const sessionId = '10101010-aaaa-4010-8010-101010101010';
    const pub = makePublicChallenge(challengeId, sessionId);
    await seedStoreChallenge(localStore, 'uid-a', challengeId, sessionId);
    await seedStoreChallenge(fsStore, 'uid-a', challengeId, sessionId);

    // Seed legacy draft WITHOUT revision field in client Firestore
    clientFsState.docs.set(`users/uid-a/savedChallenges/${challengeId}`, {
      uid: 'uid-a',
      challengeId,
      status: 'unfinished',
      title: pub.title,
      draftState: {
        answer: 'legacy draft',
        answerFormat: 'selection',
        notes: 'created before revision tracking',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: '2025-12-01T00:00:00.000Z',
      },
      hasDraft: true,
    });

    // Also seed legacy draft without revision in FirestoreStore admin doc
    const adminEntryPath = `userSavedChallenges/uid-a__${challengeId}`;
    const adminEntry = adminState.docs.get(adminEntryPath)!;
    adminState.docs.set(adminEntryPath, {
      ...adminEntry,
      draftState: {
        answer: 'legacy draft',
        answerFormat: 'selection',
        notes: 'created before revision tracking',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: '2025-12-01T00:00:00.000Z',
      },
    });

    const upgradedDraft = makeDraft('edited after upgrade', '2026-01-01T00:00:00.000Z');

    const fsUpdate = await updateSavedChallengeDraftInFirestore(user, challengeId, upgradedDraft);
    expect(fsUpdate).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 1 });

    const fsSave = await saveChallengeToFirestore(user, {
      challenge: pub,
      draftState: makeDraft('submitted after upgrade', '2026-01-01T00:01:00.000Z'),
      expectedDraftRevision: 1,
    });
    expect(fsSave).toMatchObject({ ok: true, status: 'written', draftPersisted: true, draftRevision: 2 });

    expect(await fsStore.saveChallengeDraft('uid-a', challengeId, upgradedDraft)).toMatchObject({
      status: 'ok',
      revision: 1,
    });
    expect(await localStore.saveChallengeDraft('uid-a', challengeId, upgradedDraft)).toMatchObject({
      status: 'ok',
      revision: 1,
    });
  });
});
