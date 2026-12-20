import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';
import {
  runLegacyDynamicPurge,
  type PurgeFirestoreDb,
} from '../server/migration/purgeLegacyDynamic';
import type {
  DynamicChallengeSession,
  SavedChallengeAttemptRecord,
  SavedScenarioRecord,
  UserSavedChallengeEntry,
} from '../server/store';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

// ---------------------------------------------------------------------------
// Shared In-Memory Firestore Admin SDK Mock (supports where, orderBy, limit,
// transactions, chunked batches, and fault injection)
// ---------------------------------------------------------------------------
const adminState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  batchCommitCount: 0,
  failOnBatchNumber: null as number | null,
  maxOpsPerBatch: 0,
}));

function matchesWhere(
  data: Record<string, unknown>,
  filters: Array<{ field: string; op: string; value: unknown }>
): boolean {
  for (const f of filters) {
    const val = data[f.field];
    if (f.op === '==' && val !== f.value) return false;
    if (f.op === '<=' && !(typeof val === 'number' && typeof f.value === 'number' && val <= f.value)) {
      return false;
    }
  }
  return true;
}

function makeFakeAdminDb(): PurgeFirestoreDb {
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
        const cur = options?.merge ? adminState.docs.get(docPath) ?? {} : {};
        adminState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async update(data: Record<string, unknown>) {
        const cur = adminState.docs.get(docPath);
        if (!cur) throw new Error(`Document not found: ${docPath}`);
        adminState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async delete() {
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
    orderField?: string,
    orderDir: 'asc' | 'desc' = 'asc',
    limitCount?: number
  ): any => ({
    where(field: string, op: string, value: unknown) {
      return makeQuery(colPath, [...filters, { field, op, value }], orderField, orderDir, limitCount);
    },
    orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
      return makeQuery(colPath, filters, field, dir, limitCount);
    },
    limit(n: number) {
      return makeQuery(colPath, filters, orderField, orderDir, n);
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
      if (orderField) {
        items.sort((a, b) => {
          const av = a.data[orderField] as number | string;
          const bv = b.data[orderField] as number | string;
          const cmp = av < bv ? -1 : av > bv ? 1 : 0;
          return orderDir === 'desc' ? -cmp : cmp;
        });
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
      const ops: Array<() => void> = [];
      return {
        set(ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) {
          const p = ref.path as string;
          ops.push(() => {
            const cur = options?.merge ? adminState.docs.get(p) ?? {} : {};
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update(ref: any, data: Record<string, unknown>) {
          const p = ref.path as string;
          ops.push(() => {
            const cur = adminState.docs.get(p);
            if (!cur) throw new Error(`Document not found: ${p}`);
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete(ref: any) {
          const p = ref.path as string;
          ops.push(() => {
            adminState.docs.delete(p);
          });
        },
        async commit() {
          adminState.batchCommitCount += 1;
          adminState.maxOpsPerBatch = Math.max(adminState.maxOpsPerBatch, ops.length);
          if (ops.length > 500) {
            throw new Error(`Firestore batch exceeded 500 ops limit (${ops.length})`);
          }
          if (
            adminState.failOnBatchNumber !== null &&
            adminState.batchCommitCount === adminState.failOnBatchNumber
          ) {
            throw new Error('Injected transient batch failure');
          }
          for (const op of ops) op();
        },
      };
    },
    async runTransaction(cb: (tx: any) => Promise<unknown>) {
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) =>
          ref.set(data, options),
        update: (ref: any, data: Record<string, unknown>) => ref.update(data),
        delete: (ref: any) => ref.delete(),
      };
      return cb(tx);
    },
    settings() {
      // no-op
    },
  } as unknown as PurgeFirestoreDb;
}

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'test-app' }],
  getApp: () => ({ name: 'test-app' }),
  initializeApp: () => ({ name: 'test-app' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => makeFakeAdminDb(),
  FieldValue: {
    serverTimestamp: () => new Date().toISOString(),
    arrayUnion: (...vals: unknown[]) => vals,
    increment: (n: number) => n,
  },
}));

import { createPersistenceStore, LocalAtomicStore } from '../server/store';

function makeValidScenario(
  uid: string,
  challengeId: string,
  generatedAt = '2024-01-15T00:00:00.000Z'
): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    ownerUid: uid,
    version: 2,
    generatedAt,
    source: 'live_generated',
    title: `Valid Selection ${challengeId}`,
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    briefing: 'Valid briefing.',
    objective: 'Identify root cause.',
    evidence: [
      { id: 'ev-1', label: 'Config', category: 'Config', content: 'aaa authentication login default group tacacs+ none' },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    maxScore: 1000,
    hints: ['H1', 'H2', 'H3'],
    expectedAnswer: 'Remove none fallback.',
    evaluationCriteria: ['Root cause'],
    explanation: 'Detailed explanation.',
  };
}

function makeLegacyScenario(uid: string, challengeId: string): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    ownerUid: uid,
    version: 1,
    generatedAt: '2026-09-01T00:00:00.000Z',
    source: 'live_generated',
    title: `Legacy Free-Text ${challengeId}`,
    domain: 'Firewall and ACL Security',
    difficulty: 'Easy',
    severity: 'Medium',
    environment: 'Branch',
    briefing: 'Legacy briefing.',
    objective: 'Write essay.',
    evidence: [
      { id: 'ev-1', label: 'ACL', category: 'Config', content: 'permit ip any any' },
    ],
    maxScore: 1000,
    hints: ['H1', 'H2', 'H3'],
    expectedAnswer: 'Legacy text answer.',
    evaluationCriteria: ['Legacy criterion'],
    explanation: 'Legacy explanation.',
  };
}

function makeEntry(
  uid: string,
  challengeId: string,
  overrides: Partial<UserSavedChallengeEntry> = {}
): UserSavedChallengeEntry {
  return {
    entryId: `${uid}__${challengeId}`,
    challengeId,
    uid,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    title: `Entry ${challengeId}`,
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Core',
    maxScore: 1000,
    source: 'live_generated',
    version: 2,
    generatedAt: '2024-01-15T00:00:00.000Z',
    status: 'completed',
    solved: true,
    gaveUp: false,
    solutionUnlocked: true,
    bestScore: 900,
    bestScorePercent: 90,
    attemptsCount: 1,
    maxAttempts: 3,
    replayCount: 2,
    hintsRevealed: 1,
    favorite: true,
    lastPlayedAt: '2026-12-01T00:00:00.000Z',
    completedAt: '2026-12-01T00:00:00.000Z',
    activeSessionId: null,
    draftState: {
      answer: '',
      answerFormat: 'selection',
      selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
      notes: 'Keep these notes',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    latestEvaluation: null,
    lastSubmittedAnswer: null,
    ...overrides,
  };
}

function makeSession(
  ownerId: string,
  sessionId: string,
  scenario: SavedScenarioRecord
): DynamicChallengeSession {
  const now = Date.now();
  return {
    ...scenario,
    sessionId,
    challengeId: scenario.challengeId,
    ownerType: 'user',
    ownerId,
    createdAt: now,
    expiresAt: now + 3600_000,
    hintsRevealed: 0,
    attemptsUsed: 0,
    maxAttempts: 3,
    gaveUp: false,
    status: 'active',
    gradingStartedAt: null,
    gradingLockExpiresAt: null,
    gradingLockId: null,
    retryCount: 0,
    cachedEvaluation: null,
  };
}

describe('Legacy Dynamic Challenge Backend Parity & Safe Migration', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    adminState.docs.clear();
    adminState.batchCommitCount = 0;
    adminState.failOnBatchNumber = null;
    adminState.maxOpsPerBatch = 0;
  });

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('Firestore Admin store enforces legacy exclusion across listings, counts, direct retrieval, mutations, capacity limits, multi-user isolation, and chunked deletes', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-fs-parity-'));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      firestoreAdminEnabled: true,
      firebaseProjectId: 'test-project',
    });
    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('firestore-admin');

    const userA = 'uid-user-a'; // mixed: 1 valid (old 2024 date!), 1 legacy, 1 orphan
    const userB = 'uid-user-b'; // legacy-only
    const userC = 'uid-user-c'; // valid-only

    const validA = makeValidScenario(userA, 'cid-valid-a', '2024-01-01T00:00:00.000Z');
    const legacyA = makeLegacyScenario(userA, 'cid-legacy-a');
    const legacyB = makeLegacyScenario(userB, 'cid-legacy-b');
    const validC = makeValidScenario(userC, 'cid-valid-c', '2024-02-01T00:00:00.000Z');

    adminState.docs.set(`savedScenarios/${validA.challengeId}`, validA as unknown as Record<string, unknown>);
    adminState.docs.set(`savedScenarios/${legacyA.challengeId}`, legacyA as unknown as Record<string, unknown>);
    adminState.docs.set(`savedScenarios/${legacyB.challengeId}`, legacyB as unknown as Record<string, unknown>);
    adminState.docs.set(`savedScenarios/${validC.challengeId}`, validC as unknown as Record<string, unknown>);

    adminState.docs.set(`userSavedChallenges/${userA}__${validA.challengeId}`, makeEntry(userA, validA.challengeId, { title: validA.title }) as unknown as Record<string, unknown>);
    adminState.docs.set(`userSavedChallenges/${userA}__${legacyA.challengeId}`, makeEntry(userA, legacyA.challengeId, { title: legacyA.title }) as unknown as Record<string, unknown>);
    adminState.docs.set(`userSavedChallenges/${userA}__cid-orphan-a`, makeEntry(userA, 'cid-orphan-a', { title: 'Orphaned Entry' }) as unknown as Record<string, unknown>);
    adminState.docs.set(`userSavedChallenges/${userB}__${legacyB.challengeId}`, makeEntry(userB, legacyB.challengeId, { title: legacyB.title }) as unknown as Record<string, unknown>);
    adminState.docs.set(`userSavedChallenges/${userC}__${validC.challengeId}`, makeEntry(userC, validC.challengeId, { title: validC.title }) as unknown as Record<string, unknown>);

    const validSessA = makeSession(userA, 'sess-valid-a', validA);
    const legacySessA = makeSession(userA, 'sess-legacy-a', legacyA);
    adminState.docs.set(`dynamicSessions/${validSessA.sessionId}`, validSessA as unknown as Record<string, unknown>);
    adminState.docs.set(`dynamicSessions/${legacySessA.sessionId}`, legacySessA as unknown as Record<string, unknown>);

    // 1. Mixed library (User A): excludes legacy & orphan, preserves old-dated valid selection challenge
    const listA = await store.listUserSavedChallenges(userA, {}, 25);
    expect(listA.items.map((i) => i.challengeId)).toEqual([validA.challengeId]);
    expect(listA.summary.total).toBe(1);
    expect(listA.totalFiltered).toBe(1);
    expect(listA.items[0].bestScore).toBe(900);
    expect(listA.items[0].favorite).toBe(true);
    expect(listA.items[0].replayCount).toBe(2);

    // Search for legacy title returns zero results
    const searchA = await store.listUserSavedChallenges(userA, { q: 'Legacy' }, 25);
    expect(searchA.items).toEqual([]);
    expect(searchA.totalFiltered).toBe(0);

    // 2. Legacy-only library (User B): completely empty and does not block saving a new valid challenge (maxSavedPerUser = 1)
    const listB = await store.listUserSavedChallenges(userB, {}, 1);
    expect(listB.items).toEqual([]);
    expect(listB.summary.total).toBe(0);
    const newValidB = makeValidScenario(userB, 'cid-valid-b-new');
    const saveB = await store.saveGeneratedChallengeToLibrary({
      uid: userB,
      scenario: newValidB,
      maxAttempts: 3,
      maxSavedPerUser: 1,
      initialSessionId: 'sess-new-b',
    });
    expect(saveB.saved).toBe(true);
    expect(saveB.count).toBe(1);

    // Saving a legacy scenario is rejected
    const saveLegacyBlocked = await store.saveGeneratedChallengeToLibrary({
      uid: userB,
      scenario: makeLegacyScenario(userB, 'cid-blocked-legacy-b'),
      maxAttempts: 3,
      maxSavedPerUser: 10,
      initialSessionId: 'sess-blocked-b',
    });
    expect(saveLegacyBlocked.saved).toBe(false);

    // 3. Valid-only library (User C) & multi-user isolation
    const listC = await store.listUserSavedChallenges(userC, {}, 25);
    expect(listC.items.map((i) => i.challengeId)).toEqual([validC.challengeId]);
    expect((await store.getSavedChallengeForOwner(userA, validC.challengeId)).status).toBe('forbidden');

    // 4. Direct retrieval & mutations against legacy records fail cleanly
    expect((await store.getSavedChallengeForOwner(userA, legacyA.challengeId)).status).toBe('not_found');
    expect(await store.getDynamicSessionById(legacySessA.sessionId, 'user', userA)).toBeNull();
    expect(await store.getDynamicSessionById(validSessA.sessionId, 'user', userA)).not.toBeNull();
    expect(
      (
        await store.saveChallengeDraft(userA, legacyA.challengeId, {
          answer: '',
          answerFormat: 'selection',
          notes: 'should not save',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          updatedAt: new Date().toISOString(),
        })
      ).status
    ).toBe('not_found');
    expect((await store.setChallengeFavorite(userA, legacyA.challengeId, false)).status).toBe('not_found');

    // 5. deleteSavedChallenge removes linked dynamicSessions and respects Firestore 500-op batch limit
    for (let i = 0; i < 450; i += 1) {
      adminState.docs.set(`dynamicChallengeAttempts/att-${i}`, {
        attemptId: `att-${i}`,
        challengeId: validA.challengeId,
        sessionId: validSessA.sessionId,
        uid: userA,
        runMode: 'primary',
        attemptNumber: 1,
        submittedAnswer: 'x',
        createdAt: new Date().toISOString(),
      });
    }
    const delStatus = await store.deleteSavedChallenge(userA, validA.challengeId);
    expect(delStatus).toBe('ok');
    expect(adminState.docs.has(`savedScenarios/${validA.challengeId}`)).toBe(false);
    expect(adminState.docs.has(`userSavedChallenges/${userA}__${validA.challengeId}`)).toBe(false);
    expect(adminState.docs.has(`dynamicSessions/${validSessA.sessionId}`)).toBe(false);
    expect(adminState.maxOpsPerBatch).toBeLessThanOrEqual(400);
    // User C remains completely untouched
    expect(adminState.docs.has(`savedScenarios/${validC.challengeId}`)).toBe(true);
  });

  it('LocalAtomicStore persists purged legacy records on boot, recovers corrupted dynamic-attempts.json object format, removes orphans, and reconciles stats', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-local-parity-'));
    tempDirs.push(dataDir);

    const userA = 'uid-local-a';
    const validA = makeValidScenario(userA, 'cid-local-valid-a', '2024-03-01T00:00:00.000Z');
    const legacyA = makeLegacyScenario(userA, 'cid-local-legacy-a');
    const validSessA = makeSession(userA, 'sess-local-valid-a', validA);
    const legacySessA = makeSession(userA, 'sess-local-legacy-a', legacyA);

    fs.writeFileSync(path.join(dataDir, 'saved-scenarios.json'), JSON.stringify([validA, legacyA]));
    fs.writeFileSync(
      path.join(dataDir, 'user-saved-challenges.json'),
      JSON.stringify([
        makeEntry(userA, validA.challengeId, { bestScore: 800, bestScorePercent: 80 }),
        makeEntry(userA, legacyA.challengeId, { bestScore: 950, bestScorePercent: 95 }),
        makeEntry(userA, 'cid-local-orphan', { bestScore: 600, bestScorePercent: 60 }),
      ])
    );
    fs.writeFileSync(path.join(dataDir, 'dynamic-sessions.json'), JSON.stringify([validSessA, legacySessA]));
    // Simulate corrupted object-shaped dynamic-attempts.json from older migration script bug
    fs.writeFileSync(
      path.join(dataDir, 'dynamic-attempts.json'),
      JSON.stringify({
        [validA.challengeId]: [
          {
            attemptId: 'att-valid-1',
            challengeId: validA.challengeId,
            sessionId: validSessA.sessionId,
            uid: userA,
            runMode: 'primary',
            attemptNumber: 1,
            submittedAnswer: 'ok',
            evaluation: { score: 800, scorePercent: 80, correct: true, alreadySubmitted: true } as unknown as SavedChallengeAttemptRecord['evaluation'],
            createdAt: '2024-03-01T00:00:00.000Z',
          } satisfies Partial<SavedChallengeAttemptRecord>,
        ],
        [legacyA.challengeId]: [
          {
            attemptId: 'att-legacy-1',
            challengeId: legacyA.challengeId,
            sessionId: legacySessA.sessionId,
            uid: userA,
          },
        ],
      })
    );
    fs.writeFileSync(
      path.join(dataDir, 'dynamic-stats.json'),
      JSON.stringify({
        [`user:${userA}`]: {
          challengesAttempted: 3,
          challengesSolved: 3,
          totalPoints: 2350,
          evaluatedSessionsCount: 3,
          totalScorePercentSum: 235,
          averageScorePercent: 78,
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      })
    );

    const config = loadServerConfig({ dataDir });
    const store = new LocalAtomicStore(config);

    // Library contains only valid pre-cutoff selection challenge
    const list = await store.listUserSavedChallenges(userA, {}, 25);
    expect(list.items.map((i) => i.challengeId)).toEqual([validA.challengeId]);
    expect(list.summary.total).toBe(1);

    // Stats reconciled to exclude legacy & orphan points
    const stats = await store.getDynamicStats(`user:${userA}`);
    expect(stats.challengesAttempted).toBe(1);
    expect(stats.totalPoints).toBe(800);
    expect(stats.averageScorePercent).toBe(80);

    // Cleaned JSON files persisted back to disk (dynamic-attempts.json is an array again!)
    const diskScenarios = JSON.parse(fs.readFileSync(path.join(dataDir, 'saved-scenarios.json'), 'utf-8'));
    const diskEntries = JSON.parse(fs.readFileSync(path.join(dataDir, 'user-saved-challenges.json'), 'utf-8'));
    const diskSessions = JSON.parse(fs.readFileSync(path.join(dataDir, 'dynamic-sessions.json'), 'utf-8'));
    const diskAttempts = JSON.parse(fs.readFileSync(path.join(dataDir, 'dynamic-attempts.json'), 'utf-8'));

    expect(diskScenarios.map((s: any) => s.challengeId)).toEqual([validA.challengeId]);
    expect(diskEntries.map((e: any) => e.challengeId)).toEqual([validA.challengeId]);
    expect(diskSessions.map((s: any) => s.sessionId)).toEqual([validSessA.sessionId]);
    expect(Array.isArray(diskAttempts)).toBe(true);
    expect(diskAttempts.map((a: any) => a.attemptId)).toEqual(['att-valid-1']);

    // Direct retrieval of legacy challenge/session returns not_found/null
    expect((await store.getSavedChallengeForOwner(userA, legacyA.challengeId)).status).toBe('not_found');
    expect(await store.getDynamicSessionById(legacySessA.sessionId, 'user', userA)).toBeNull();

    // Deleting valid challenge removes its linked dynamicSession too
    expect(await store.deleteSavedChallenge(userA, validA.challengeId)).toBe('ok');
    expect(await store.getDynamicSessionById(validSessA.sessionId, 'user', userA)).toBeNull();
  });

  it('runLegacyDynamicPurge handles interrupted batch failure, idempotent retry, and --verify mode cleanly without flagging pre-cutoff valid selection challenges', async () => {
    const db = makeFakeAdminDb();
    const uid = 'uid-mig-retry';
    const validOld = makeValidScenario(uid, 'cid-valid-2023', '2023-05-01T00:00:00.000Z');
    adminState.docs.set(`users/${uid}`, { uid });
    adminState.docs.set(`savedScenarios/${validOld.challengeId}`, validOld as unknown as Record<string, unknown>);
    adminState.docs.set(`userSavedChallenges/${uid}__${validOld.challengeId}`, makeEntry(uid, validOld.challengeId, { generatedAt: '2023-05-01T00:00:00.000Z' }) as unknown as Record<string, unknown>);

    // Seed 5 legacy scenarios so batchSize=2 spans multiple batches
    for (let i = 1; i <= 5; i += 1) {
      const leg = makeLegacyScenario(uid, `cid-leg-${i}`);
      adminState.docs.set(`savedScenarios/${leg.challengeId}`, leg as unknown as Record<string, unknown>);
    }

    // Inject transient failure on batch 2
    adminState.failOnBatchNumber = 2;
    const partialReport = await runLegacyDynamicPurge({
      db,
      mode: 'apply',
      batchSize: 2,
    });
    expect(partialReport.totals.identified).toBe(5);
    // Batch 1 deletes 2, batch 2 throws (2 failed), batch 3 deletes 1 => 3 deleted total
    expect(partialReport.totals.deleted).toBe(3);
    expect(partialReport.totals.failed).toBe(2);
    expect(partialReport.batchErrors).toHaveLength(1);
    expect(partialReport.verifiedClean).toBe(false);
    // Valid 2023 selection challenge preserved untouched
    expect(adminState.docs.has(`savedScenarios/${validOld.challengeId}`)).toBe(true);

    // Retry cleanly (idempotent)
    adminState.failOnBatchNumber = null;
    adminState.batchCommitCount = 0;
    const retryReport = await runLegacyDynamicPurge({
      db,
      mode: 'apply',
      batchSize: 2,
    });
    expect(retryReport.totals.failed).toBe(0);
    expect(retryReport.totals.deleted).toBe(2);
    expect(retryReport.batchErrors).toEqual([]);

    // Verify pass confirms zero legacy records remain and 2023 valid challenge is preserved
    const verifyReport = await runLegacyDynamicPurge({
      db,
      mode: 'verify',
    });
    expect(verifyReport.mode).toBe('verify');
    expect(verifyReport.dryRun).toBe(true);
    expect(verifyReport.verifiedClean).toBe(true);
    expect(verifyReport.totals.identified).toBe(0);
    expect(verifyReport.totals.skipped).toBeGreaterThanOrEqual(1);
    expect(adminState.docs.has(`savedScenarios/${validOld.challengeId}`)).toBe(true);
    expect(adminState.docs.has(`userSavedChallenges/${uid}__${validOld.challengeId}`)).toBe(true);
  });
});
