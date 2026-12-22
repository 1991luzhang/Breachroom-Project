// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { User } from 'firebase/auth';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEligibleTestApp as createApp } from './helpers/eligibilityTestHelper';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { hasSelectionGradingTasks } from '../server/dynamicGrader';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  canGradeDynamicSelectionDeterministically,
  runLegacyDynamicPurge,
  type PurgeCollectionRef,
  type PurgeDocRef,
  type PurgeDocSnapshot,
  type PurgeFirestoreDb,
  type PurgeQuerySnapshot,
} from '../server/migration/purgeLegacyDynamic';
import { unsealScenarioRecord } from '../server/sealedScenario';
import { LocalAtomicStore } from '../server/store';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';
import type { DynamicChallengePublic } from '../src/types/game';
import {
  loadLocalDynamicStats,
  purgeLegacyLocalDynamicState,
  reconcileLocalDynamicStatsFromValidChallenges,
} from '../src/utils/dynamicChallenges';
import {
  deleteGuestChallenge,
  getGuestChallengeRecord,
  listLocalDynamicReplayDraftIds,
  loadLocalDynamicDraft,
  purgeLegacyGuestLibraryState,
  queryGuestChallengeLibrary,
  saveGuestChallengeToLocalLibrary,
} from '../src/utils/guestChallengeLibrary';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
  withSelectionTasks,
} from './helpers/dynamicSelectionFixture';

// ---------------------------------------------------------------------------
// Browser Firebase Client Mocks (isolated to src/utils/firestoreSync tests)
// ---------------------------------------------------------------------------
const {
  clientAuthState,
  clientFirestoreState,
} = vi.hoisted(() => ({
  clientAuthState: { currentUser: null as User | null },
  clientFirestoreState: {
    docs: new Map<string, Record<string, unknown>>(),
    deletedPaths: [] as string[],
    batchSets: [] as Array<{ path: string; data: Record<string, unknown> }>,
    committedBatchOpCounts: [] as number[],
    txCalls: 0,
  },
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
    getDoc: vi.fn(async (ref: { path: string }) => {
      const data = clientFirestoreState.docs.get(ref.path);
      return {
        id: ref.path.split('/').pop() || '',
        exists: () => data !== undefined,
        data: () => (data ? structuredClone(data) : undefined),
      };
    }),
    getDocs: vi.fn(async (colRef: { path: string }) => {
      const prefix = `${colRef.path}/`;
      const matched: Array<{ id: string; data: () => Record<string, unknown> }> = [];
      for (const [docPath, docData] of clientFirestoreState.docs.entries()) {
        if (!docPath.startsWith(prefix)) continue;
        const remainder = docPath.slice(prefix.length);
        if (remainder.includes('/')) continue;
        matched.push({
          id: remainder,
          data: () => structuredClone(docData),
        });
      }
      return {
        empty: matched.length === 0,
        size: matched.length,
        docs: matched,
      };
    }),
    setDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
      clientFirestoreState.docs.set(ref.path, structuredClone(data));
    }),
    updateDoc: vi.fn(async (ref: { path: string }, data: Record<string, unknown>) => {
      const cur = clientFirestoreState.docs.get(ref.path) ?? {};
      clientFirestoreState.docs.set(ref.path, { ...cur, ...structuredClone(data) });
    }),
    runTransaction: vi.fn(async (_db: unknown, cb: (tx: unknown) => Promise<unknown>) => {
      clientFirestoreState.txCalls += 1;
      return cb({
        get: vi.fn(async (ref: { path: string }) => {
          const data = clientFirestoreState.docs.get(ref.path);
          return {
            exists: () => data !== undefined,
            data: () => (data ? structuredClone(data) : undefined),
          };
        }),
        set: vi.fn((ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          const cur = opts?.merge ? clientFirestoreState.docs.get(ref.path) ?? {} : {};
          clientFirestoreState.docs.set(ref.path, { ...cur, ...structuredClone(data) });
        }),
        update: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
          const cur = clientFirestoreState.docs.get(ref.path) ?? {};
          clientFirestoreState.docs.set(ref.path, { ...cur, ...structuredClone(data) });
        }),
        delete: vi.fn((ref: { path: string }) => {
          clientFirestoreState.deletedPaths.push(ref.path);
          clientFirestoreState.docs.delete(ref.path);
        }),
      });
    }),
    writeBatch: vi.fn(() => {
      const pending: Array<() => void> = [];
      return {
        set: vi.fn((ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          pending.push(() => {
            clientFirestoreState.batchSets.push({ path: ref.path, data: structuredClone(data) });
            const cur = opts?.merge ? clientFirestoreState.docs.get(ref.path) ?? {} : {};
            clientFirestoreState.docs.set(ref.path, { ...cur, ...structuredClone(data) });
          });
        }),
        update: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
          pending.push(() => {
            const cur = clientFirestoreState.docs.get(ref.path) ?? {};
            clientFirestoreState.docs.set(ref.path, { ...cur, ...structuredClone(data) });
          });
        }),
        delete: vi.fn((ref: { path: string }) => {
          pending.push(() => {
            clientFirestoreState.deletedPaths.push(ref.path);
            clientFirestoreState.docs.delete(ref.path);
          });
        }),
        commit: vi.fn(async () => {
          if (pending.length > 500) {
            throw new Error(`Firestore WriteBatch exceeded 500-operation limit (${pending.length} ops)`);
          }
          clientFirestoreState.committedBatchOpCounts.push(pending.length);
          for (const op of pending) op();
        }),
      };
    }),
    serverTimestamp: vi.fn(() => ({ _methodName: 'serverTimestamp' })),
    deleteField: vi.fn(() => ({ _methodName: 'deleteField' })),
  };
});

vi.mock('../src/utils/firebase', () => ({
  auth: clientAuthState,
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
  isFirestorePermissionError: () => false,
  handleFirestoreError: vi.fn((err: unknown) => {
    throw err;
  }),
}));

import {
  getSavedChallengeHydrationFromFirestore,
  loadAllSavedChallengesWithTombstonesFromFirestore,
  saveChallengeToFirestore,
} from '../src/utils/firestoreSync';

// ---------------------------------------------------------------------------
// In-Memory Firestore Mock for runLegacyDynamicPurge
// ---------------------------------------------------------------------------
function makeInMemoryPurgeDb(): {
  db: PurgeFirestoreDb;
  store: Map<string, Record<string, unknown>>;
} {
  const store = new Map<string, Record<string, unknown>>();

  const makeDocRef = (docPath: string): PurgeDocRef => {
    const id = docPath.split('/').pop() || '';
    return {
      id,
      path: docPath,
      async get(): Promise<PurgeDocSnapshot> {
        const d = store.get(docPath);
        return {
          id,
          exists: d !== undefined,
          ref: makeDocRef(docPath),
          data: () => (d ? structuredClone(d) : undefined),
        };
      },
      async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
        const cur = options?.merge ? store.get(docPath) ?? {} : {};
        store.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async delete() {
        store.delete(docPath);
      },
      collection(subName: string): PurgeCollectionRef {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
    };
  };

  const makeCollectionRef = (colPath: string): PurgeCollectionRef => ({
    doc(id: string): PurgeDocRef {
      return makeDocRef(`${colPath}/${id}`);
    },
    async get(): Promise<PurgeQuerySnapshot> {
      const prefix = `${colPath}/`;
      const docs: PurgeDocSnapshot[] = [];
      for (const [p, d] of store.entries()) {
        if (!p.startsWith(prefix)) continue;
        const tail = p.slice(prefix.length);
        if (tail.includes('/')) continue;
        docs.push({
          id: tail,
          exists: true,
          ref: makeDocRef(p),
          data: () => structuredClone(d),
        });
      }
      return { docs, size: docs.length };
    },
  });

  const db: PurgeFirestoreDb = {
    collection(name: string) {
      return makeCollectionRef(name);
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: PurgeDocRef, data: Record<string, unknown>, options?: { merge?: boolean }) {
          const p = ref.path!;
          ops.push(() => {
            const cur = options?.merge ? store.get(p) ?? {} : {};
            store.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete(ref: PurgeDocRef) {
          const p = ref.path!;
          ops.push(() => {
            store.delete(p);
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
  };

  return { db, store };
}

function makeVerifiedFirebaseUser(uid: string): User {
  return {
    uid,
    email: `${uid}@example.com`,
    displayName: `Analyst ${uid}`,
    emailVerified: true,
    getIdToken: vi.fn(async () => `tok-${uid}`),
    getIdTokenResult: vi.fn(async () => ({ claims: { email_verified: true } })),
  } as unknown as User;
}

function makeSelectionPublicChallenge(
  challengeId: string,
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId: `sess-${challengeId}`,
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    title: `Selection Challenge ${challengeId}`,
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    briefing: 'Selection challenge briefing.',
    objective: 'Select root cause and remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'AAA Config',
        category: 'Config',
        content: 'aaa authentication login default group tacacs+ none',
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
    ...overrides,
  };
}

function makeLegacyFreeTextPublicChallenge(challengeId: string): DynamicChallengePublic {
  return {
    sessionId: `sess-${challengeId}`,
    challengeId,
    incidentId: `INC-${challengeId.slice(0, 6).toUpperCase()}`,
    title: `Legacy Free-Text ${challengeId}`,
    domain: 'Firewall and ACL Security',
    difficulty: 'Easy',
    severity: 'Medium',
    environment: 'Legacy Branch',
    briefing: 'Legacy free-text briefing.',
    objective: 'Write a free-text report.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Legacy Config',
        category: 'Config',
        content: 'access-list 101 permit ip any any',
      },
    ],
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 3,
  };
}

describe('Permanent Removal of Legacy Free-Text Dynamic Challenges', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    clientAuthState.currentUser = null;
    clientFirestoreState.docs.clear();
    clientFirestoreState.deletedPaths.length = 0;
    clientFirestoreState.batchSets.length = 0;
    clientFirestoreState.committedBatchOpCounts.length = 0;
    clientFirestoreState.txCalls = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('performs dry-run inventory, backs up affected records, purges all legacy dynamic data in Firestore & local dataDir, reconciles stats, updates tombstones, and leaves Campaign & Academy untouched', async () => {
    const { db, store } = makeInMemoryPurgeDb();
    const uid = 'uid-purge-user-1';
    const legacyId1 = 'legacy-chal-001';
    const legacyId2 = 'legacy-chal-002';
    const validId = 'valid-selection-001';

    const campaignRoomDoc = {
      uid,
      callsign: 'ZeroTrustOps',
      completedRooms: {
        '1': { roomId: 1, bestScore: 1000, bestTimeSeconds: 45, verified: true, outcome: 'solved' },
      },
    };
    const academyDoc = {
      uid,
      challengeId: 'aaa-01',
      topicSlug: 'aaa-tacacs-radius',
      status: 'completed',
      completed: true,
      bestScorePercent: 100,
    };
    const campaignSessionDoc = { sessionId: 'camp-sess-1', uid, roomId: 1, status: 'completed' };
    const leaderboardDoc = { uid, callsign: 'ZeroTrustOps', score: 1000, roomsCleared: 1 };
    const campaignThreadDoc = {
      uid,
      threadKey: 'campaign:room-1',
      challengeType: 'campaign',
      messages: [{ role: 'user', text: 'Analyze Room 1' }],
    };
    const academyThreadDoc = {
      uid,
      threadKey: 'academy:aaa-01',
      challengeType: 'academy',
      messages: [{ role: 'user', text: 'Analyze Academy' }],
    };
    const validDynamicThreadDoc = {
      uid,
      threadKey: `dynamic:${validId}`,
      challengeType: 'dynamic',
    };
    const legacyDynamicThreadDoc = {
      uid,
      threadKey: `dynamic:${legacyId1}`,
      challengeType: 'dynamic',
    };

    const baseEvidence = [
      { id: 'ev-1', label: 'AAA Config', category: 'Config', content: 'aaa authentication login default group tacacs+ none' },
    ];

    // Users + Campaign + Academy protected records
    store.set(`users/${uid}`, { uid, email: 'analyst@example.com' });
    store.set(`users/${uid}/progress/campaign`, campaignRoomDoc);
    store.set(`users/${uid}/academyProgress/aaa-01`, academyDoc);
    store.set(`campaignSessions/camp-sess-1`, campaignSessionDoc);
    store.set(`leaderboard/${uid}`, leaderboardDoc);
    store.set(`users/${uid}/tutorThreads/campaign_room-1`, campaignThreadDoc);
    store.set(`users/${uid}/tutorThreads/academy_aaa-01`, academyThreadDoc);
    store.set(`users/${uid}/tutorThreads/dynamic_${validId}`, validDynamicThreadDoc);
    store.set(`users/${uid}/tutorThreads/dynamic_${legacyId1}`, legacyDynamicThreadDoc);
    store.set(`users/${uid}/tutorThreads/dynamic_${legacyId1}/messages/msg-1`, {
      role: 'user',
      content: 'Legacy tutor message',
    });

    // Legacy & Valid savedScenarios
    store.set(`savedScenarios/${legacyId1}`, {
      challengeId: legacyId1,
      ownerUid: uid,
      title: 'Legacy Scenario 1',
      domain: 'AAA, TACACS+ and RADIUS',
      difficulty: 'Easy',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Legacy solution',
      evaluationCriteria: ['Legacy criterion'],
      explanation: 'Legacy explanation',
      maxScore: 1000,
      source: 'live_generated',
      version: 1,
      generatedAt: '2026-10-01T00:00:00.000Z',
    });
    store.set(`savedScenarios/${legacyId2}`, {
      challengeId: legacyId2,
      ownerUid: uid,
      title: 'Legacy Flagged Scenario 2',
      domain: 'DNS Security',
      difficulty: 'Medium',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Legacy solution 2',
      evaluationCriteria: ['Legacy criterion'],
      explanation: 'Legacy explanation 2',
      isLegacyFreeText: true,
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
      maxScore: 1000,
      source: 'live_generated',
      version: 1,
      generatedAt: '2026-10-02T00:00:00.000Z',
    });
    store.set(`savedScenarios/${validId}`, {
      challengeId: validId,
      ownerUid: uid,
      title: 'Valid Selection Scenario',
      domain: 'AAA, TACACS+ and RADIUS',
      difficulty: 'Medium',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Selection canonical',
      evaluationCriteria: ['Identify root cause'],
      explanation: 'Selection explanation',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
      maxScore: 1000,
      source: 'live_generated',
      version: 2,
      generatedAt: '2026-12-01T00:00:00.000Z',
    });

    // Cached pool: 1 legacy, 1 valid
    store.set('validatedFallbackPool/pool-legacy-1', {
      poolId: 'pool-legacy-1',
      title: 'Legacy Cached Scenario',
      domain: 'Firewall and ACL Security',
      difficulty: 'Easy',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Legacy',
      evaluationCriteria: ['Crit'],
      explanation: 'Exp',
    });
    store.set('validatedFallbackPool/pool-valid-1', {
      poolId: 'pool-valid-1',
      title: 'Valid Cached Selection Scenario',
      domain: 'AAA, TACACS+ and RADIUS',
      difficulty: 'Easy',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Valid',
      evaluationCriteria: ['Crit'],
      explanation: 'Exp',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    });

    // userSavedChallenges + client mirror users/*/savedChallenges
    store.set(`userSavedChallenges/${uid}__${legacyId1}`, {
      uid,
      challengeId: legacyId1,
      title: 'Legacy Scenario 1',
      difficulty: 'Easy',
      status: 'completed',
      solved: true,
      gaveUp: false,
      bestScore: 900,
      bestScorePercent: 90,
      attemptsCount: 1,
      maxScore: 1000,
    });
    store.set(`userSavedChallenges/${uid}__${legacyId2}`, {
      uid,
      challengeId: legacyId2,
      title: 'Legacy Flagged Scenario 2',
      difficulty: 'Medium',
      status: 'unfinished',
      solved: false,
      gaveUp: false,
      bestScore: 0,
      bestScorePercent: 0,
      attemptsCount: 0,
      maxScore: 1000,
    });
    store.set(`userSavedChallenges/${uid}__${validId}`, {
      uid,
      challengeId: validId,
      title: 'Valid Selection Scenario',
      difficulty: 'Medium',
      status: 'completed',
      solved: true,
      gaveUp: false,
      bestScore: 800,
      bestScorePercent: 80,
      attemptsCount: 1,
      maxScore: 1000,
    });
    store.set(`users/${uid}/savedChallenges/${legacyId1}`, {
      uid,
      challengeId: legacyId1,
      title: 'Legacy Scenario 1',
      answerFormat: 'structured',
      draftState: { answer: 'old freeform', answerFormat: 'structured', structuredReport: { rootCause: 'x' } },
      latestEvaluation: { scorePercent: 90, pointsAwarded: 900, correct: true },
    });
    store.set(`users/${uid}/savedChallenges/${validId}`, {
      uid,
      challengeId: validId,
      title: 'Valid Selection Scenario',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      draftState: {
        answer: '',
        answerFormat: 'selection',
        selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
        notes: 'Keep me',
        bookmarkedEvidenceIds: [],
        markedLines: {},
      },
      status: 'completed',
      solved: true,
      bestScore: 800,
      bestScorePercent: 80,
      attemptsCount: 1,
    });

    // dynamicSessions + dynamicChallengeAttempts
    store.set('dynamicSessions/sess-legacy-1', {
      sessionId: 'sess-legacy-1',
      ownerType: 'user',
      ownerId: uid,
      subjectKey: `user:${uid}`,
      savedChallengeId: legacyId1,
      title: 'Legacy Scenario 1',
      difficulty: 'Easy',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Legacy',
      evaluationCriteria: ['Crit'],
      explanation: 'Exp',
      bestScore: 900,
      attemptsUsed: 1,
      completed: true,
    });
    store.set('dynamicSessions/sess-valid-1', {
      sessionId: 'sess-valid-1',
      ownerType: 'user',
      ownerId: uid,
      subjectKey: `user:${uid}`,
      savedChallengeId: validId,
      title: 'Valid Selection Scenario',
      difficulty: 'Medium',
      briefing: 'Brief',
      objective: 'Obj',
      evidence: baseEvidence,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Valid',
      evaluationCriteria: ['Crit'],
      explanation: 'Exp',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
      bestScore: 800,
      attemptsUsed: 1,
      completed: true,
    });
    store.set(`dynamicChallengeAttempts/${uid}__${legacyId1}__att1`, {
      uid,
      challengeId: legacyId1,
      sessionId: 'sess-legacy-1',
      attemptNumber: 1,
      scorePercent: 90,
    });
    store.set(`dynamicChallengeAttempts/${uid}__${validId}__att1`, {
      uid,
      challengeId: validId,
      sessionId: 'sess-valid-1',
      attemptNumber: 1,
      scorePercent: 80,
    });

    // Inflated dynamicStats before purge (includes legacy 900 pts alongside valid 800 pts)
    const { sha256Hex } = await import('../server/migration/localToFirestore');
    const userStatsDocId = sha256Hex(`user:${uid}`);
    store.set(`dynamicStats/${userStatsDocId}`, {
      challengesAttempted: 2,
      challengesSolved: 2,
      totalPoints: 1700,
      evaluatedSessionsCount: 2,
      totalScorePercentSum: 170,
      averageScorePercent: 85,
      updatedAt: 1000,
    });

    // Local dataDir mirror + protected local campaign files
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-purge-local-'));
    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-purge-backup-'));
    tempDirs.push(dataDir, backupDir);

    const localCampaignData = [{ sessionId: 'camp-local-1', roomId: 1 }];
    const localProgressData = [{ uid, callsign: 'ZeroTrustOps', completedRooms: { '1': { bestScore: 1000 } } }];
    const localLeaderboardData = [{ uid, callsign: 'ZeroTrustOps', score: 1000 }];
    fs.writeFileSync(path.join(dataDir, 'campaign-sessions.json'), JSON.stringify(localCampaignData));
    fs.writeFileSync(path.join(dataDir, 'users-progress.json'), JSON.stringify(localProgressData));
    fs.writeFileSync(path.join(dataDir, 'verified-leaderboard.json'), JSON.stringify(localLeaderboardData));
    fs.writeFileSync(
      path.join(dataDir, 'saved-scenarios.json'),
      JSON.stringify([
        store.get(`savedScenarios/${legacyId1}`),
        store.get(`savedScenarios/${validId}`),
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'validated-fallback-pool.json'),
      JSON.stringify([
        store.get('validatedFallbackPool/pool-legacy-1'),
        store.get('validatedFallbackPool/pool-valid-1'),
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'user-saved-challenges.json'),
      JSON.stringify([
        store.get(`userSavedChallenges/${uid}__${legacyId1}`),
        store.get(`userSavedChallenges/${uid}__${validId}`),
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'dynamic-sessions.json'),
      JSON.stringify([
        store.get('dynamicSessions/sess-legacy-1'),
        store.get('dynamicSessions/sess-valid-1'),
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'dynamic-attempts.json'),
      JSON.stringify([
        { attemptId: 'a1', challengeId: legacyId1, sessionId: 'sess-legacy-1', uid },
        { attemptId: 'a2', challengeId: validId, sessionId: 'sess-valid-1', uid },
      ])
    );
    fs.writeFileSync(
      path.join(dataDir, 'dynamic-stats.json'),
      JSON.stringify({
        [`user:${uid}`]: store.get(`dynamicStats/${userStatsDocId}`),
      })
    );

    // 1. Dry-run MUST report everything cleanly WITHOUT mutating Firestore or local files
    const snapshotSizeBefore = store.size;
    const dryReport = await runLegacyDynamicPurge({ db, dataDir, dryRun: true });
    expect(dryReport.dryRun).toBe(true);
    expect(dryReport.counts.savedScenarios.legacy).toBeGreaterThanOrEqual(2);
    expect(dryReport.counts.validatedFallbackPool.legacy).toBeGreaterThanOrEqual(1);
    expect(dryReport.counts.dynamicTutorThreads.legacy).toBe(1);
    expect(dryReport.counts.campaignUntouchedVerified).toBe(true);
    expect(dryReport.counts.academyUntouchedVerified).toBe(true);
    expect(store.size).toBe(snapshotSizeBefore);

    // 2. Apply cleanup with backup
    const applyReport = await runLegacyDynamicPurge({
      db,
      dataDir,
      dryRun: false,
      backupDir,
    });
    expect(applyReport.dryRun).toBe(false);
    expect(applyReport.counts.tombstonesUpdated).toBe(1);
    expect(applyReport.counts.campaignUntouchedVerified).toBe(true);
    expect(applyReport.counts.academyUntouchedVerified).toBe(true);

    // Backups created on disk BEFORE/DURING cleanup
    expect(fs.existsSync(path.join(backupDir, 'firestore-backup.json'))).toBe(true);
    expect(fs.existsSync(path.join(backupDir, 'local-store-backup.json'))).toBe(true);
    const fsBackup = JSON.parse(
      fs.readFileSync(path.join(backupDir, 'firestore-backup.json'), 'utf-8')
    ) as Record<string, unknown[]>;
    expect(fsBackup.savedScenarios.length).toBe(2);
    expect(fsBackup.validatedFallbackPool.length).toBe(1);
    expect(fsBackup.tutorThreads.length).toBe(1);

    // Legacy Firestore records & tutor thread messages are permanently gone
    expect(store.has(`savedScenarios/${legacyId1}`)).toBe(false);
    expect(store.has(`savedScenarios/${legacyId2}`)).toBe(false);
    expect(store.has('validatedFallbackPool/pool-legacy-1')).toBe(false);
    expect(store.has(`userSavedChallenges/${uid}__${legacyId1}`)).toBe(false);
    expect(store.has(`userSavedChallenges/${uid}__${legacyId2}`)).toBe(false);
    expect(store.has(`users/${uid}/savedChallenges/${legacyId1}`)).toBe(false);
    expect(store.has('dynamicSessions/sess-legacy-1')).toBe(false);
    expect(store.has(`dynamicChallengeAttempts/${uid}__${legacyId1}__att1`)).toBe(false);
    expect(store.has(`users/${uid}/tutorThreads/dynamic_${legacyId1}`)).toBe(false);
    expect(store.has(`users/${uid}/tutorThreads/dynamic_${legacyId1}/messages/msg-1`)).toBe(false);

    // Selection-based records & tutor threads are preserved intact
    expect(store.has(`savedScenarios/${validId}`)).toBe(true);
    expect(store.has('validatedFallbackPool/pool-valid-1')).toBe(true);
    expect(store.has(`userSavedChallenges/${uid}__${validId}`)).toBe(true);
    expect(store.has(`users/${uid}/savedChallenges/${validId}`)).toBe(true);
    expect(store.has('dynamicSessions/sess-valid-1')).toBe(true);
    expect(store.has(`dynamicChallengeAttempts/${uid}__${validId}__att1`)).toBe(true);
    expect(store.has(`users/${uid}/tutorThreads/dynamic_${validId}`)).toBe(true);

    // Tombstone updated so deleted legacy IDs never resurrect on client cloud sync
    const tombstone = store.get(`users/${uid}/private/deletedChallenges`) as {
      deletedIds?: string[];
    };
    expect(tombstone?.deletedIds).toEqual(expect.arrayContaining([legacyId1, legacyId2]));

    // Reconciled dynamicStats excludes legacy 900 points and retains only valid 800 points (80%)
    const statsAfter = store.get(`dynamicStats/${userStatsDocId}`) as Record<string, unknown>;
    expect(statsAfter.challengesAttempted).toBe(1);
    expect(statsAfter.challengesSolved).toBe(1);
    expect(statsAfter.totalPoints).toBe(800);
    expect(statsAfter.averageScorePercent).toBe(80);

    // Campaign & Academy Firestore and local files remain 100% untouched
    expect(store.get(`users/${uid}/progress/campaign`)).toEqual(campaignRoomDoc);
    expect(store.get(`users/${uid}/academyProgress/aaa-01`)).toEqual(academyDoc);
    expect(store.get('campaignSessions/camp-sess-1')).toEqual(campaignSessionDoc);
    expect(store.get(`leaderboard/${uid}`)).toEqual(leaderboardDoc);
    expect(store.get(`users/${uid}/tutorThreads/campaign_room-1`)).toEqual(campaignThreadDoc);
    expect(store.get(`users/${uid}/tutorThreads/academy_aaa-01`)).toEqual(academyThreadDoc);

    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'campaign-sessions.json'), 'utf-8'))).toEqual(
      localCampaignData
    );
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'users-progress.json'), 'utf-8'))).toEqual(
      localProgressData
    );
    expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'verified-leaderboard.json'), 'utf-8'))).toEqual(
      localLeaderboardData
    );

    // Local Dynamic JSON files only hold selection challenges + reconciled stats
    const remainingLocalScenarios = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'saved-scenarios.json'), 'utf-8')
    ) as Array<{ challengeId: string; investigationFields?: unknown; gradingRules?: unknown }>;
    expect(remainingLocalScenarios.map((s) => s.challengeId)).toEqual([validId]);
    for (const sc of remainingLocalScenarios) {
      expect(canGradeDynamicSelectionDeterministically(sc.investigationFields, sc.gradingRules).ok).toBe(
        true
      );
    }

    // 3. Post-purge verification dry-run confirms ZERO legacy records remain
    const verifyReport = await runLegacyDynamicPurge({ db, dataDir, dryRun: true });
    expect(verifyReport.flaggedItems).toEqual([]);
    expect(verifyReport.preservedItems.length).toBeGreaterThanOrEqual(2);
    for (const item of verifyReport.preservedItems) {
      expect(item.isLegacy).toBe(false);
    }
  });

  it('prevents legacy challenges from resurrecting via Firestore cloud sync and purges legacy localStorage, drafts, tutor threads, and stale v1/v2 ledgers', async () => {
    const uid = 'uid-sync-purge-1';
    const user = makeVerifiedFirebaseUser(uid);
    clientAuthState.currentUser = user;

    const legacyId = 'chal-legacy-resurrect-1';
    const validId = 'chal-valid-selection-1';

    // 1. Seed mixed Firestore library docs + legacy tutor thread
    clientFirestoreState.docs.set(`users/${uid}/savedChallenges/${legacyId}`, {
      uid,
      challengeId: legacyId,
      incidentId: 'INC-LEG1',
      title: 'Old Free-Text Report',
      domain: 'Firewall and ACL Security',
      difficulty: 'Easy',
      severity: 'Medium',
      environment: 'Branch',
      maxScore: 1000,
      source: 'live_generated',
      status: 'completed',
      solved: true,
      gaveUp: false,
      solutionUnlocked: true,
      bestScore: 850,
      bestScorePercent: 85,
      attemptsCount: 1,
      maxAttempts: 3,
      replayCount: 0,
      hintsRevealed: 0,
      favorite: false,
      hasDraft: false,
      generatedAt: '2026-09-01T00:00:00.000Z',
      lastPlayedAt: '2026-09-01T01:00:00.000Z',
      completedAt: '2026-09-01T01:00:00.000Z',
      briefing: 'Legacy brief',
      objective: 'Legacy obj',
      isLegacyFreeText: true,
    });
    clientFirestoreState.docs.set(`users/${uid}/savedChallenges/${validId}`, {
      uid,
      challengeId: validId,
      incidentId: 'INC-SEL1',
      title: 'Valid Selection Report',
      domain: 'AAA, TACACS+ and RADIUS',
      difficulty: 'Medium',
      severity: 'High',
      environment: 'Core',
      maxScore: 1000,
      source: 'live_generated',
      status: 'completed',
      solved: true,
      gaveUp: false,
      solutionUnlocked: true,
      bestScore: 950,
      bestScorePercent: 95,
      attemptsCount: 1,
      maxAttempts: 3,
      replayCount: 0,
      hintsRevealed: 0,
      favorite: false,
      hasDraft: false,
      generatedAt: '2026-12-01T00:00:00.000Z',
      lastPlayedAt: '2026-12-01T01:00:00.000Z',
      completedAt: '2026-12-01T01:00:00.000Z',
      briefing: 'Selection brief',
      objective: 'Selection obj',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    });
    clientFirestoreState.docs.set(`users/${uid}/tutorThreads/dynamic_${legacyId}`, {
      uid,
      challengeType: 'dynamic',
      threadKey: `dynamic:${legacyId}`,
    });

    const syncResult = await loadAllSavedChallengesWithTombstonesFromFirestore(user);
    expect(syncResult).not.toBeNull();
    expect(syncResult!.summaries.map((s) => s.challengeId)).toEqual([validId]);
    expect(syncResult!.purgedLegacyIds).toContain(legacyId);
    expect(syncResult!.deletedIds).toContain(legacyId);

    // Non-selection Firestore challenge cannot be hydrated or saved back
    expect(await getSavedChallengeHydrationFromFirestore(user, legacyId)).toBeNull();
    const txBeforeBlockedSave = clientFirestoreState.txCalls;
    await saveChallengeToFirestore(user, {
      challenge: makeLegacyFreeTextPublicChallenge('chal-blocked-write'),
    });
    expect(clientFirestoreState.txCalls).toBe(txBeforeBlockedSave);

    // Local signed-in drafts, tutor threads, v1 ledger & v2 ledger reconciliation
    window.localStorage.setItem('breachroom_dynamic_ledger_v1', JSON.stringify({ old: { attempted: true } }));
    window.localStorage.setItem(
      `breachroom_dynamic_ledger_v2:user:${uid}`,
      JSON.stringify({
        [legacyId]: { attempted: true, solved: true, evaluated: true, bestScore: 850, bestScorePercent: 85 },
        [validId]: { attempted: true, solved: true, evaluated: true, bestScore: 950, bestScorePercent: 95 },
      })
    );
    window.localStorage.setItem(
      `breachroom_dynamic_saved_drafts_v1:user:${uid}`,
      JSON.stringify({
        [legacyId]: { draft: { answer: 'old freeform', answerFormat: 'freeform', notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-10-01T00:00:00.000Z' }, updatedAt: '2026-10-01T00:00:00.000Z' },
        [validId]: { draft: { answer: '', answerFormat: 'selection', selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS, notes: 'ok', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-12-01T00:00:00.000Z' }, updatedAt: '2026-12-01T00:00:00.000Z' },
      })
    );
    window.localStorage.setItem(
      `breachroom_tutor_threads_v1:${uid}`,
      JSON.stringify({
        [`dynamic:${legacyId}`]: [{ role: 'user', text: 'legacy msg' }],
        [`dynamic:${validId}`]: [{ role: 'user', text: 'valid msg' }],
        'campaign:room-1': [{ role: 'user', text: 'campaign msg' }],
      })
    );

    purgeLegacyLocalDynamicState(uid, syncResult!.purgedLegacyIds);
    const reconciledSignedIn = reconcileLocalDynamicStatsFromValidChallenges(uid, syncResult!.summaries);
    expect(reconciledSignedIn.challengesAttempted).toBe(1);
    expect(reconciledSignedIn.challengesSolved).toBe(1);
    expect(reconciledSignedIn.totalPoints).toBe(950);
    expect(reconciledSignedIn.averageScorePercent).toBe(95);
    expect(window.localStorage.getItem('breachroom_dynamic_ledger_v1')).toBeNull();
    expect(loadLocalDynamicDraft(uid, legacyId)).toBeNull();
    expect(loadLocalDynamicDraft(uid, validId)).not.toBeNull();
    const threadsAfter = JSON.parse(
      window.localStorage.getItem(`breachroom_tutor_threads_v1:${uid}`) || '{}'
    ) as Record<string, unknown>;
    expect(threadsAfter[`dynamic:${legacyId}`]).toBeUndefined();
    expect(threadsAfter[`dynamic:${validId}`]).toBeDefined();
    expect(threadsAfter['campaign:room-1']).toBeDefined();

    // 2. Guest mode localStorage purge, draft scrub, tutor thread scrub & block saving non-selection
    const guestLegacyId = 'guest-legacy-1';
    const guestValidId = GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID;
    window.localStorage.setItem(
      'breachroom_guest_challenge_library_v1',
      JSON.stringify([
        {
          challengeId: guestLegacyId,
          challenge: makeLegacyFreeTextPublicChallenge(guestLegacyId),
          status: 'completed',
          solved: true,
          gaveUp: false,
          solutionUnlocked: true,
          bestScore: 700,
          bestScorePercent: 70,
          attemptsCount: 1,
          maxAttempts: 3,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: '2026-09-01T00:00:00.000Z',
          completedAt: '2026-09-01T00:00:00.000Z',
          generatedAt: '2026-09-01T00:00:00.000Z',
          draftState: { answer: 'legacy answer', answerFormat: 'freeform', notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-09-01T00:00:00.000Z' },
          replayDraftState: { answer: 'legacy replay', answerFormat: 'structured', notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-09-01T00:00:00.000Z' },
          latestEvaluation: null,
          lastSubmittedAnswer: null,
          attemptHistory: [],
        },
        {
          challengeId: guestValidId,
          challenge: makeSelectionPublicChallenge(guestValidId),
          status: 'completed',
          solved: true,
          gaveUp: false,
          solutionUnlocked: true,
          bestScore: 900,
          bestScorePercent: 90,
          attemptsCount: 1,
          maxAttempts: 3,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: '2026-12-01T00:00:00.000Z',
          completedAt: '2026-12-01T00:00:00.000Z',
          generatedAt: '2026-12-01T00:00:00.000Z',
          draftState: { answer: '', answerFormat: 'selection', selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS, notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-12-01T00:00:00.000Z' },
          latestEvaluation: null,
          lastSubmittedAnswer: null,
          attemptHistory: [],
        },
      ])
    );
    window.localStorage.setItem(
      'breachroom_tutor_threads_v1:guest',
      JSON.stringify({
        [`dynamic:${guestLegacyId}`]: [{ role: 'user', text: 'guest legacy' }],
        [`dynamic:${guestValidId}`]: [{ role: 'user', text: 'guest valid' }],
      })
    );

    const guestPurge = purgeLegacyGuestLibraryState();
    expect(guestPurge.purgedChallengeIds).toEqual(expect.arrayContaining([guestLegacyId]));
    expect(guestPurge.remainingRecords.map((r) => r.challengeId)).toEqual([guestValidId]);
    expect(getGuestChallengeRecord(guestLegacyId)).toBeNull();
    expect(getGuestChallengeRecord(guestValidId)).not.toBeNull();
    expect(listLocalDynamicReplayDraftIds(null).has(guestLegacyId)).toBe(false);

    const guestThreads = JSON.parse(
      window.localStorage.getItem('breachroom_tutor_threads_v1:guest') || '{}'
    ) as Record<string, unknown>;
    expect(guestThreads[`dynamic:${guestLegacyId}`]).toBeUndefined();
    expect(guestThreads[`dynamic:${guestValidId}`]).toBeDefined();

    const guestReconciled = reconcileLocalDynamicStatsFromValidChallenges(
      null,
      queryGuestChallengeLibrary({}).items
    );
    expect(guestReconciled.totalPoints).toBe(900);
    expect(loadLocalDynamicStats(null).totalPoints).toBe(900);

    // Non-selection guest challenge cannot be saved
    const blockedGuestSave = saveGuestChallengeToLocalLibrary(
      makeLegacyFreeTextPublicChallenge('guest-blocked-non-sel')
    );
    expect(blockedGuestSave.saved).toBe(false);
    deleteGuestChallenge(guestValidId);
  });

  it('keeps legacy Firestore cleanup batches strictly under Firestore 500-operation limit when >500 total deletes and tombstones are queued', async () => {
    const uid = 'uid-legacy-batch-limit';
    const user = makeVerifiedFirebaseUser(uid);
    clientAuthState.currentUser = user;

    // 100 legacy docs where docId !== challengeId generates:
    // - 200 safePurgedDocIds -> 400 deletes (savedChallenges + dynamicActivity)
    // - 100 safePurgedIds -> 100 tutorThread deletes
    // - 1 tombstone set -> 501 total operations (previously exceeded Firestore's 500-op cap in one batch)
    for (let idx = 0; idx < 100; idx += 1) {
      const docId = `legacy_doc_${idx}`;
      const challengeId = `legacy_chal_${idx}`;
      clientFirestoreState.docs.set(`users/${uid}/savedChallenges/${docId}`, {
        uid,
        challengeId,
        title: `Legacy Challenge ${idx}`,
        isLegacyFreeText: true,
      });
      clientFirestoreState.docs.set(`users/${uid}/dynamicActivity/${docId}`, {
        uid,
        challengeId: docId,
      });
      clientFirestoreState.docs.set(`users/${uid}/tutorThreads/dynamic_${challengeId}`, {
        uid,
        challengeType: 'dynamic',
        threadKey: `dynamic:${challengeId}`,
      });
    }

    const result = await loadAllSavedChallengesWithTombstonesFromFirestore(user);
    expect(result).not.toBeNull();
    expect(result!.purgedLegacyIds).toHaveLength(100);

    // Wait for background cleanup microtasks to commit all batches
    await vi.waitFor(() => {
      expect(
        clientFirestoreState.batchSets.some(
          (entry) => entry.path === `users/${uid}/private/deletedChallenges`
        )
      ).toBe(true);
    });

    expect(clientFirestoreState.committedBatchOpCounts.length).toBeGreaterThanOrEqual(2);
    for (const opCount of clientFirestoreState.committedBatchOpCounts) {
      expect(opCount).toBeLessThanOrEqual(500);
      expect(opCount).toBeLessThanOrEqual(401);
    }
    expect(
      clientFirestoreState.committedBatchOpCounts.reduce((sum, n) => sum + n, 0)
    ).toBe(501);
    expect(clientFirestoreState.docs.has(`users/${uid}/savedChallenges/legacy_doc_99`)).toBe(false);
    expect(clientFirestoreState.docs.has(`users/${uid}/dynamicActivity/legacy_doc_99`)).toBe(false);
    expect(clientFirestoreState.docs.has(`users/${uid}/tutorThreads/dynamic_legacy_chal_99`)).toBe(
      false
    );
  });

  it('enforces selection-based deterministic grading across generate, seal/unseal, and submit endpoints', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-purge-api-'));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 10,
      validatedPoolInstantServe: false,
      fallbackChallengePoolEnabled: true,
    });
    const store = new LocalAtomicStore(config);

    // Verify all validated pool scenarios support deterministic selection grading
    const pool = await store.getValidatedPoolScenarios();
    expect(pool.length).toBeGreaterThan(0);
    for (const item of pool) {
      expect(hasSelectionGradingTasks(item)).toBe(true);
      expect(
        canGradeDynamicSelectionDeterministically(item.investigationFields, item.gradingRules).ok
      ).toBe(true);
    }

    const tokenVerifier: TokenVerifier = async (tok: string) => {
      if (tok === 'tok-alice') {
        return { uid: 'uid-alice', email: 'alice@example.com', emailVerified: true, name: 'Alice' };
      }
      throw new Error('Unauthorized');
    };

    const gemini: GeminiGateway = {
      async generateScenario({ domain, difficulty }) {
        return withSelectionTasks(
          {
            title: `Generated Selection Scenario (${difficulty})`,
            domain: domain || 'AAA, TACACS+ and RADIUS',
            briefing: 'Briefing',
            objective: 'Objective',
            evidence: [
              { id: 'ev-1', label: 'Config', category: 'Config', content: 'aaa authentication login default group tacacs+ none' },
            ],
            hints: ['H1', 'H2', 'H3'],
            expectedAnswer: 'Replace none with local.',
            evaluationCriteria: ['Identify fallback'],
            explanation: 'Explanation.',
            tokensUsed: 120,
          },
          difficulty
        );
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer tok-alice')
      .send({ difficulty: 'Easy', preferValidatedPool: true });
    expect(genRes.status).toBe(200);
    expect(Array.isArray(genRes.body.investigationFields)).toBe(true);
    expect(genRes.body.investigationFields.length).toBeGreaterThan(0);

    // Sealed token on saved scenario unseals only valid selection challenges
    const listRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer tok-alice');
    expect(listRes.status).toBe(200);
    expect(listRes.body.items).toHaveLength(1);
    const savedId = listRes.body.items[0].challengeId as string;
    const savedRec = await store.getSavedChallengeForOwner('uid-alice', savedId);
    expect(savedRec).not.toBeNull();
    if (!savedRec?.scenario) throw new Error('Expected saved challenge');
    expect(hasSelectionGradingTasks(savedRec.scenario)).toBe(true);

    // Submitting deterministic selection answers succeeds
    const answers: Record<string, string | string[]> = {};
    for (const rule of savedRec.scenario.gradingRules ?? []) {
      answers[rule.fieldId] = Array.isArray(rule.canonicalAnswer)
        ? [...rule.canonicalAnswer]
        : rule.canonicalAnswer;
    }
    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${genRes.body.sessionId}/submit`)
      .set('Authorization', 'Bearer tok-alice')
      .send({ answers });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.correct).toBe(true);

    // Direct non-selection session injected into store is blocked on submit with 400 selection_tasks_required
    const legacyBlockedSessId = '66666666-6666-4666-8666-666666666666';
    await store.createDynamicSession({
      sessionId: legacyBlockedSessId,
      ownerType: 'user',
      ownerId: 'uid-alice',
      title: 'Legacy Non-Selection Session',
      domain: 'Firewall and ACL Security',
      difficulty: 'Easy',
      briefing: 'Briefing',
      objective: 'Objective',
      evidence: [{ id: 'ev-1', label: 'ACL', category: 'Config', content: 'permit ip any any' }],
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Legacy',
      evaluationCriteria: ['Crit'],
      explanation: 'Exp',
      createdAt: Date.now(),
      expiresAt: Date.now() + 3600_000,
      attemptsUsed: 0,
      maxAttempts: 3,
      maxScore: 1000,
      hintsRevealed: 0,
      gaveUp: false,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });
    const blockedRes = await request(app)
      .post(`/api/dynamic-challenges/${legacyBlockedSessId}/submit`)
      .set('Authorization', 'Bearer tok-alice')
      .send({ answer: 'Legacy free text' });
    expect(blockedRes.status).toBe(400);
    expect(blockedRes.body.errorCode).toBe('selection_tasks_required');

    // Non-selection sealed payload fails unsealSchema validation
    expect(() =>
      unsealScenarioRecord('brs1.invalid.token.sig', 'uid-alice', savedId, config)
    ).toThrow();
  });
});
