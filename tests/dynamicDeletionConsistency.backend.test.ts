import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';
import type { TokenVerifier } from '../server/auth';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

// ---------------------------------------------------------------------------
// Shared In-Memory Firestore Admin SDK Mock with Fault Injection
// ---------------------------------------------------------------------------
const adminState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  writeOrder: [] as Array<{ op: 'set' | 'update' | 'delete'; path: string; data?: Record<string, unknown> }>,
  batchCommitCount: 0,
  failOnBatchNumber: null as number | null,
  failOnGetPrefix: null as string | null,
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

function makeFakeAdminDb() {
  const makeDocRef = (docPath: string): any => {
    const id = docPath.split('/').pop() || '';
    const ref: any = {
      id,
      path: docPath,
      async get() {
        if (adminState.failOnGetPrefix && docPath.startsWith(adminState.failOnGetPrefix)) {
          throw new Error(`Injected Firestore read failure on ${docPath}`);
        }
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
      if (adminState.failOnGetPrefix && colPath.startsWith(adminState.failOnGetPrefix)) {
        throw new Error(`Injected Firestore query failure on ${colPath}`);
      }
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
          if (ops.length > 500) {
            throw new Error(`Firestore batch exceeded 500 ops limit (${ops.length})`);
          }
          if (
            adminState.failOnBatchNumber !== null &&
            adminState.batchCommitCount === adminState.failOnBatchNumber
          ) {
            throw new Error('Injected transient batch failure');
          }
          for (const item of ops) {
            adminState.writeOrder.push({ op: item.op, path: item.path });
            item.run();
          }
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
  };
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

import { createApp } from '../server/app';
import {
  ChallengeDeletedError,
  createPersistenceStore,
  LocalAtomicStore,
  type DynamicChallengeSession,
  type SavedInvestigationDraft,
  type SavedScenarioRecord,
} from '../server/store';
import { sealScenarioRecord } from '../server/sealedScenario';

const UID_A = 'uid-del-alice';
const UID_B = 'uid-del-bob';
const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_2 = '22222222-2222-4222-8222-222222222222';
const SID_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SID_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const SECRET = 'test-deletion-seal-secret-0123456789abcdef';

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
    generatedAt: '2026-12-01T12:00:00.000Z',
    source: 'live_generated',
    title: `Deletion Audit Scenario ${challengeId.slice(0, 4)}`,
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    briefing: 'Suspicious SSH egress detected on edge firewall.',
    objective: 'Identify root cause and containment steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Edge Firewall Log',
        category: 'Log',
        content: 'DENY -> ALLOW tcp/22 from 198.51.100.44',
      },
    ],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    maxScore: 1000,
    hints: ['Check rule order', 'Inspect source CIDR', 'Restrict SSH to VPN'],
    expectedAnswer: 'Restrict rule 10 to VPN CIDRs.',
    evaluationCriteria: ['Root cause'],
    explanation: 'Permissive ACL allowed unauthorized SSH.',
  };
}

function makeSession(uid: string, sessionId: string, scenario: SavedScenarioRecord): DynamicChallengeSession {
  return {
    sessionId,
    challengeId: scenario.challengeId,
    runMode: 'primary',
    ownerType: 'user',
    ownerId: uid,
    incidentId: scenario.incidentId,
    title: scenario.title,
    domain: scenario.domain,
    difficulty: scenario.difficulty,
    severity: scenario.severity,
    environment: scenario.environment,
    briefing: scenario.briefing,
    objective: scenario.objective,
    evidence: scenario.evidence,
    investigationFields: scenario.investigationFields,
    gradingRules: scenario.gradingRules,
    maxScore: scenario.maxScore,
    hints: scenario.hints,
    expectedAnswer: scenario.expectedAnswer,
    evaluationCriteria: scenario.evaluationCriteria,
    explanation: scenario.explanation,
    hintsRevealed: 0,
    attemptsUsed: 0,
    maxAttempts: 3,
    status: 'active',
    gradingStartedAt: null,
    gradingLockExpiresAt: null,
    gradingLockId: null,
    retryCount: 0,
    cachedEvaluation: null,
    createdAt: Date.now(),
    expiresAt: Date.now() + 60 * 60 * 1000,
  };
}

function makeDraft(notes = 'stale tab write'): SavedInvestigationDraft {
  return {
    answer: '',
    answerFormat: 'selection',
    notes,
    bookmarkedEvidenceIds: [],
    markedLines: {},
    updatedAt: new Date().toISOString(),
  };
}

const EMPTY_QUERY = {
  status: 'all' as const,
  sortBy: 'lastPlayedAt' as const,
  sortOrder: 'desc' as const,
  page: 1,
  pageSize: 20,
};

function makeEvalPayload() {
  return {
    correct: true,
    partialCredit: false,
    score: 850,
    scorePercent: 85,
    maxScore: 1000,
    hintPenalty: 0,
    summaryFeedback: 'Good work',
    strengths: ['Found root cause'],
    missingDetails: [],
    technicalExplanation: 'Permissive ACL fixed.',
    recommendedSolution: 'Restrict SSH to VPN.',
    solutionUnlocked: true,
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 2,
    gradedAt: new Date().toISOString(),
  } as any;
}

function makeDummyGemini(): GeminiGateway {
  return {
    async generateScenario() {
      throw new Error('Gemini must not be called in deletion tests');
    },
  };
}

describe('Dynamic Challenge Deletion Consistency — Backend Parity & Tombstones', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    adminState.docs.clear();
    adminState.writeOrder.length = 0;
    adminState.batchCommitCount = 0;
    adminState.failOnBatchNumber = null;
    adminState.failOnGetPrefix = null;
  });

  afterEach(() => {
    for (const d of tempDirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  function makeLocalStore(existingDir?: string) {
    const dir = existingDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-del-'));
    if (!existingDir) tempDirs.push(dir);
    const config = loadServerConfig({
      dataDir: dir,
      firestoreAdminEnabled: false,
      scenarioSealSecret: SECRET,
    });
    return { store: new LocalAtomicStore(config), dir, config };
  }

  async function makeFirestoreStore() {
    const config = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'test-project',
      scenarioSealSecret: SECRET,
    });
    return createPersistenceStore(config);
  }

  it('FirestoreStore writes durable tombstone BEFORE deleting records, removes linked tutorThreads & messages, and preserves encounter history + quotas + dynamicStats', async () => {
    const store = await makeFirestoreStore();
    const scenario = makeScenario(UID_A, CID_1);

    await store.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });
    await store.createDynamicSession(makeSession(UID_A, SID_1, scenario));
    await store.recordSavedChallengeAttempt({
      uid: UID_A,
      challengeId: CID_1,
      sessionId: SID_1,
      runMode: 'primary',
      attemptNumber: 1,
      submittedAnswer: '{}',
      evaluation: makeEvalPayload(),
      isFinal: true,
    });
    await store.checkAndConsumeGenerationQuota(`user:${UID_A}`, 5, 30);

    const tutorThreadId = `dynamic_${CID_1.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    adminState.docs.set(`users/${UID_A}/tutorThreads/${tutorThreadId}`, {
      contextKey: `dynamic:${CID_1}`,
      title: 'Assistant thread',
    });
    adminState.docs.set(`users/${UID_A}/tutorThreads/${tutorThreadId}/messages/m1`, {
      role: 'user',
      content: 'help me analyze this',
    });

    adminState.docs.set(`dynamicStats/user:${UID_A}`, {
      challengesAttempted: 3,
      challengesSolved: 2,
      evaluatedSessionsCount: 3,
      totalPoints: 2100,
      totalScorePercentSum: 240,
      updatedAt: '2026-12-01T12:00:00.000Z',
    });
    const quotaBefore = await store.getUsageQuota(`user:${UID_A}`);
    const statsBefore = await store.getDynamicStats(`user:${UID_A}`);
    adminState.writeOrder.length = 0;

    // Owner B cannot delete Owner A's challenge
    expect(await store.deleteSavedChallenge(UID_B, CID_1)).toBe('forbidden');
    expect(adminState.docs.has(`deletedDynamicChallenges/${UID_A}__${CID_1}`)).toBe(false);

    // Owner A deletes challenge
    expect(await store.deleteSavedChallenge(UID_A, CID_1)).toBe('ok');

    // Verify tombstone was written FIRST before any delete operation
    const firstWrite = adminState.writeOrder[0];
    const firstDeleteIdx = adminState.writeOrder.findIndex((w) => w.op === 'delete');
    expect(firstWrite).toEqual({
      op: 'set',
      path: `deletedDynamicChallenges/${UID_A}__${CID_1}`,
      data: expect.objectContaining({ uid: UID_A, challengeId: CID_1, cleanupComplete: false }),
    });
    expect(firstDeleteIdx).toBeGreaterThan(0);

    // Verify tombstone exists & marked complete
    const tombDoc = adminState.docs.get(`deletedDynamicChallenges/${UID_A}__${CID_1}`);
    expect(tombDoc?.cleanupComplete).toBe(true);
    expect(await store.isSavedChallengeDeleted(UID_A, CID_1)).toBe(true);
    expect(await store.getDeletedChallengeIds(UID_A)).toContain(CID_1);
    expect(await store.isSavedChallengeDeleted(UID_B, CID_1)).toBe(false);

    // Verify all challenge records, attempts, sessions, and tutorThread + messages were removed
    expect(adminState.docs.has(`savedScenarios/${CID_1}`)).toBe(false);
    expect(adminState.docs.has(`userSavedChallenges/${UID_A}__${CID_1}`)).toBe(false);
    expect(adminState.docs.has(`dynamicSessions/${SID_1}`)).toBe(false);
    expect(adminState.docs.has(`users/${UID_A}/tutorThreads/${tutorThreadId}`)).toBe(false);
    expect(adminState.docs.has(`users/${UID_A}/tutorThreads/${tutorThreadId}/messages/m1`)).toBe(false);
    const remainingAttempts = Array.from(adminState.docs.keys()).filter((k) =>
      k.startsWith('dynamicChallengeAttempts/')
    );
    expect(remainingAttempts).toHaveLength(0);

    // Verify library counts updated
    const listAfter = await store.listUserSavedChallenges(UID_A, EMPTY_QUERY, 50);
    expect(listAfter.summary.total).toBe(0);
    expect(listAfter.items).toHaveLength(0);

    // Verify encounter history preserved, quotas NOT restored, dynamicStats preserved
    const encounters = await store.getEncounterScenarioSignatures(`user:${UID_A}`);
    expect(encounters.length).toBeGreaterThan(0);
    expect((await store.getUsageQuota(`user:${UID_A}`)).dailyCount).toBe(quotaBefore.dailyCount);
    expect((await store.getUsageQuota(`user:${UID_A}`)).monthlyCount).toBe(quotaBefore.monthlyCount);
    const statsAfter = await store.getDynamicStats(`user:${UID_A}`);
    expect(statsAfter.challengesAttempted).toBe(statsBefore.challengesAttempted);
    expect(statsAfter.challengesSolved).toBe(statsBefore.challengesSolved);
    expect(statsAfter.totalPoints).toBe(statsBefore.totalPoints);
    expect(statsAfter.evaluatedSessionsCount).toBe(statsBefore.evaluatedSessionsCount);

    // Repeated DELETE is idempotent
    expect(await store.deleteSavedChallenge(UID_A, CID_1)).toBe('ok');
  });

  it('FirestoreStore recovers safely from partial deletion failure on retry', async () => {
    const store = await makeFirestoreStore();
    const scenario = makeScenario(UID_A, CID_1);
    await store.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });
    await store.createDynamicSession(makeSession(UID_A, SID_1, scenario));
    await store.recordSavedChallengeAttempt({
      uid: UID_A,
      challengeId: CID_1,
      sessionId: SID_1,
      runMode: 'primary',
      attemptNumber: 1,
      submittedAnswer: '{}',
      evaluation: makeEvalPayload(),
      isFinal: true,
    });

    // Fail the first batch commit (which runs AFTER tombstone is persisted)
    adminState.batchCommitCount = 0;
    adminState.failOnBatchNumber = 1;
    await expect(store.deleteSavedChallenge(UID_A, CID_1)).rejects.toThrow('Injected transient batch failure');

    // Tombstone MUST already exist with cleanupComplete: false so the challenge is dead immediately
    const tombDoc = adminState.docs.get(`deletedDynamicChallenges/${UID_A}__${CID_1}`);
    expect(tombDoc).toBeDefined();
    expect(tombDoc?.cleanupComplete).toBe(false);
    expect(await store.isSavedChallengeDeleted(UID_A, CID_1)).toBe(true);
    expect((await store.listUserSavedChallenges(UID_A, EMPTY_QUERY, 50)).summary.total).toBe(0);
    expect(await store.getDynamicSessionById(SID_1, 'user', UID_A)).toBeNull();

    // Retry clears leftovers and marks tombstone cleanupComplete: true
    adminState.failOnBatchNumber = null;
    expect(await store.deleteSavedChallenge(UID_A, CID_1)).toBe('ok');
    expect(adminState.docs.get(`deletedDynamicChallenges/${UID_A}__${CID_1}`)?.cleanupComplete).toBe(true);
    expect(adminState.docs.has(`savedScenarios/${CID_1}`)).toBe(false);
    expect(adminState.docs.has(`userSavedChallenges/${UID_A}__${CID_1}`)).toBe(false);
  });

  it('enforces full behavioral parity between LocalAtomicStore and FirestoreStore including in-flight grading abort', async () => {
    const { store: localStore } = makeLocalStore();
    const firestoreStore = await makeFirestoreStore();

    for (const [label, store] of [
      ['LocalAtomicStore', localStore],
      ['FirestoreStore', firestoreStore],
    ] as const) {
      const scenario = makeScenario(UID_A, CID_2);
      const saved = await store.saveGeneratedChallengeToLibrary({
        uid: UID_A,
        scenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: SID_2,
      });
      expect(saved.saved, label).toBe(true);
      await store.createDynamicSession(makeSession(UID_A, SID_2, scenario));

      // Acquire grading lock as if a submission is in flight
      const begin = await store.beginSessionGrading(SID_2, 'user', UID_A, 3);
      expect(begin.status, label).toBe('acquired');
      const lockId = begin.status === 'acquired' ? begin.lockId ?? '' : '';

      // Delete challenge while submission grading is in flight
      expect(await store.deleteSavedChallenge(UID_A, CID_2), label).toBe('ok');

      // Completing grading after deletion MUST abort and return false without restoring records
      const committed = await store.completeSessionGrading(
        SID_2,
        'user',
        UID_A,
        lockId,
        makeEvalPayload()
      );
      expect(committed, label).toBe(false);

      // Re-saving, draft updates, favorites, hints, give-up, rehydration, and new sessions are all blocked
      await expect(
        store.createDynamicSession(makeSession(UID_A, SID_2, scenario))
      ).rejects.toBeInstanceOf(ChallengeDeletedError);
      expect((await store.getSavedChallengeForOwner(UID_A, CID_2)).status, label).toBe('deleted');
      expect((await store.saveChallengeDraft(UID_A, CID_2, makeDraft('stale'))).status, label).toBe('deleted');
      expect((await store.setChallengeFavorite(UID_A, CID_2, true)).status, label).toBe('deleted');
      expect(
        (
          await store.upsertRehydratedSavedChallenge({
            uid: UID_A,
            scenario,
            entry: saved.entry!,
            maxSavedPerUser: 50,
          })
        ).status,
        label
      ).toBe('deleted');
      expect((await store.revealDynamicHint(SID_2, 'user', UID_A)).status, label).toBe('not_found');
      expect((await store.giveUpDynamicSession(SID_2, 'user', UID_A)).status, label).toBe('not_found');
      expect(
        (
          await store.saveGeneratedChallengeToLibrary({
            uid: UID_A,
            scenario,
            maxAttempts: 3,
            maxSavedPerUser: 50,
            initialSessionId: SID_2,
          })
        ).deleted,
        label
      ).toBe(true);
    }
  });

  it('LocalAtomicStore preserves tombstones across server restart and scrubs resurrected records on disk', async () => {
    const { store: store1, dir } = makeLocalStore();
    const scenario = makeScenario(UID_A, CID_1);
    const saved = await store1.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });
    await store1.createDynamicSession(makeSession(UID_A, SID_1, scenario));
    await store1.deleteSavedChallenge(UID_A, CID_1);

    // Simulate stale backup restoring scenario/entry files onto disk before restart
    fs.writeFileSync(path.join(dir, 'saved-scenarios.json'), JSON.stringify([scenario]));
    fs.writeFileSync(path.join(dir, 'user-saved-challenges.json'), JSON.stringify([saved.entry!]));

    // Restart server with fresh LocalAtomicStore reading same dataDir
    const { store: store2 } = makeLocalStore(dir);
    expect(await store2.isSavedChallengeDeleted(UID_A, CID_1)).toBe(true);
    expect(await store2.getDeletedChallengeIds(UID_A)).toContain(CID_1);
    expect((await store2.listUserSavedChallenges(UID_A, EMPTY_QUERY, 50)).summary.total).toBe(0);
    expect((await store2.getSavedChallengeForOwner(UID_A, CID_1)).status).toBe('deleted');
  });

  it('fails closed when tombstone persistence is corrupted or unavailable', async () => {
    const { dir } = makeLocalStore();
    fs.writeFileSync(path.join(dir, 'deleted-dynamic-challenges.json'), '{not-valid-json');
    const { store: corruptStore } = makeLocalStore(dir);
    await expect(corruptStore.isSavedChallengeDeleted(UID_A, CID_1)).rejects.toThrow();
    await expect(corruptStore.listUserSavedChallenges(UID_A, EMPTY_QUERY, 50)).rejects.toThrow();

    const fsStore = await makeFirestoreStore();
    adminState.failOnGetPrefix = 'deletedDynamicChallenges/';
    await expect(fsStore.isSavedChallengeDeleted(UID_A, CID_1)).rejects.toThrow(
      'Injected Firestore read failure'
    );
    await expect(fsStore.getSavedChallengeForOwner(UID_A, CID_1)).rejects.toThrow(
      'Injected Firestore read failure'
    );
  });

  it('HTTP routes return 410 challenge_deleted, block sealed-scenario rehydration, enforce owner isolation, and expose deletedIds in library', async () => {
    const { store, config } = makeLocalStore();
    const { app } = await createApp({
      config,
      store,
      gemini: makeDummyGemini(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      logger: new StructuredLogger(false),
      metrics: new MetricsRegistry(),
    });

    const scenario = makeScenario(UID_A, CID_1);
    await store.saveGeneratedChallengeToLibrary({
      uid: UID_A,
      scenario,
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: SID_1,
    });
    await store.createDynamicSession(makeSession(UID_A, SID_1, scenario));

    const sealedScenario = sealScenarioRecord(scenario, {
      isProduction: false,
      geminiApiKey: 'test-gemini-key',
      scenarioSealSecret: SECRET,
    });

    // Other user cannot delete
    const forbidRes = await request(app)
      .delete(`/api/dynamic-challenges/library/${CID_1}`)
      .set('Authorization', 'Bearer token-b');
    expect(forbidRes.status).toBe(403);

    // Owner deletes authoritatively
    const delRes = await request(app)
      .delete(`/api/dynamic-challenges/library/${CID_1}`)
      .set('Authorization', 'Bearer token-a');
    expect(delRes.status).toBe(200);
    expect(delRes.body).toMatchObject({ ok: true, deleted: true, challengeId: CID_1 });

    // Repeat delete is idempotent
    const delAgain = await request(app)
      .delete(`/api/dynamic-challenges/library/${CID_1}`)
      .set('Authorization', 'Bearer token-a');
    expect(delAgain.status).toBe(200);
    expect(delAgain.body).toMatchObject({ ok: true, deleted: true, challengeId: CID_1 });

    // Library listing includes deletedIds for multi-device reconciliation
    const listRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-a');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(0);
    expect(listRes.body.deletedIds).toContain(CID_1);

    // All stale read/write/session/rehydration paths MUST return 410 challenge_deleted
    const syncRes = await request(app)
      .get(`/api/dynamic-challenges/library/${CID_1}/sync`)
      .set('Authorization', 'Bearer token-a');
    expect(syncRes.status).toBe(410);
    expect(syncRes.body.errorCode).toBe('challenge_deleted');

    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${CID_1}/resume`)
      .set('Authorization', 'Bearer token-a')
      .send({ sealedScenario });
    expect(resumeRes.status).toBe(410);
    expect(resumeRes.body.errorCode).toBe('challenge_deleted');

    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${CID_1}/replay`)
      .set('Authorization', 'Bearer token-a')
      .send({ sealedScenario });
    expect(replayRes.status).toBe(410);
    expect(replayRes.body.errorCode).toBe('challenge_deleted');

    const reviewRes = await request(app)
      .post(`/api/dynamic-challenges/library/${CID_1}/review`)
      .set('Authorization', 'Bearer token-a')
      .send({ sealedScenario });
    expect(reviewRes.status).toBe(410);
    expect(reviewRes.body.errorCode).toBe('challenge_deleted');

    const draftRes = await request(app)
      .put(`/api/dynamic-challenges/library/${CID_1}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({ draftState: makeDraft('stale tab write') });
    expect(draftRes.status).toBe(410);
    expect(draftRes.body.errorCode).toBe('challenge_deleted');

    const favRes = await request(app)
      .patch(`/api/dynamic-challenges/library/${CID_1}/favorite`)
      .set('Authorization', 'Bearer token-a')
      .send({ favorite: true });
    expect(favRes.status).toBe(410);
    expect(favRes.body.errorCode).toBe('challenge_deleted');

    // Scenario was NOT resurrected by any sealedScenario payload
    expect((await store.listUserSavedChallenges(UID_A, EMPTY_QUERY, 50)).summary.total).toBe(0);
    expect(await store.isSavedChallengeDeleted(UID_A, CID_1)).toBe(true);
  });
});
