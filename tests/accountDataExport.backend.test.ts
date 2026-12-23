import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { AuthenticatedUser, TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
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

// ---------------------------------------------------------------------------
// Strict in-memory fake Admin Firestore supporting subcollections, Timestamp-
// like objects, transactions, batches, `.where(...)` queries, and injected
// read failures so FirestorePersistenceStore is verified alongside LocalAtomicStore.
// ---------------------------------------------------------------------------
const fakeFirestoreHolder = vi.hoisted(() => ({
  current: null as unknown,
}));

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'mock-app-export' }],
  getApp: () => ({ name: 'mock-app-export' }),
  initializeApp: () => ({ name: 'mock-app-export' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => ({
      toDate: () => new Date('2026-12-22T12:00:00.000Z'),
    }),
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  },
  getFirestore: () => fakeFirestoreHolder.current,
}));

function makeFakeAdminFirestore() {
  const docs = new Map<string, Record<string, unknown>>();
  let failOnCollectionPrefix: string | null = null;

  const assertNoUndefined = (obj: unknown, trail = ''): void => {
    if (obj === undefined) throw new Error(`Firestore undefined at ${trail}`);
    if (obj === null || typeof obj !== 'object' || obj instanceof Date) return;
    if (typeof (obj as { toDate?: unknown }).toDate === 'function') return;
    if (Array.isArray(obj)) {
      obj.forEach((v, i) => assertNoUndefined(v, `${trail}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      assertNoUndefined(v, trail ? `${trail}.${k}` : k);
    }
  };

  const checkFail = (targetPath: string) => {
    if (failOnCollectionPrefix && targetPath.startsWith(failOnCollectionPrefix)) {
      throw new Error(`Simulated Firestore read error on ${targetPath}`);
    }
  };

  const makeDocRef = (fullPath: string): {
    path: string;
    id: string;
    collection: (subCol: string) => ReturnType<typeof makeCollection>;
    get: () => Promise<{
      exists: boolean;
      id: string;
      data: () => Record<string, unknown> | undefined;
    }>;
    set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
    update: (data: Record<string, unknown>) => Promise<void>;
    delete: () => Promise<void>;
  } => ({
    path: fullPath,
    id: fullPath.split('/').pop() ?? '',
    collection(subCol: string) {
      return makeCollection(`${fullPath}/${subCol}`);
    },
    async get() {
      checkFail(fullPath);
      const data = docs.get(fullPath);
      return {
        exists: data !== undefined,
        id: fullPath.split('/').pop() ?? '',
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
      assertNoUndefined(data, fullPath);
      if (opts?.merge && docs.has(fullPath)) {
        docs.set(fullPath, { ...docs.get(fullPath)!, ...data });
      } else {
        docs.set(fullPath, { ...data });
      }
    },
    async update(data: Record<string, unknown>) {
      assertNoUndefined(data, fullPath);
      docs.set(fullPath, { ...(docs.get(fullPath) ?? {}), ...data });
    },
    async delete() {
      docs.delete(fullPath);
    },
  });

  const makeCollection = (colPath: string) => ({
    doc(id: string) {
      return makeDocRef(`${colPath}/${id}`);
    },
    orderBy(_field: string, _dir?: string) {
      return {
        orderBy(_f2: string, _d2?: string) {
          return this;
        },
        limit(n: number) {
          return {
            get: async () => {
              const all = await makeCollection(colPath).get();
              const sliced = all.docs.slice(0, n);
              return { empty: sliced.length === 0, size: sliced.length, docs: sliced };
            },
          };
        },
        get: () => makeCollection(colPath).get(),
      };
    },
    limit(n: number) {
      return {
        get: async () => {
          const all = await makeCollection(colPath).get();
          const sliced = all.docs.slice(0, n);
          return { empty: sliced.length === 0, size: sliced.length, docs: sliced };
        },
      };
    },
    async get() {
      checkFail(colPath);
      const prefix = `${colPath}/`;
      const matched: Array<{
        id: string;
        ref: ReturnType<typeof makeDocRef>;
        data: () => Record<string, unknown>;
      }> = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue;
        matched.push({ id: rest, ref: makeDocRef(k), data: () => ({ ...v }) });
      }
      return {
        empty: matched.length === 0,
        size: matched.length,
        docs: matched,
      };
    },
    where(field: string, op: string, value: unknown) {
      const filters: Array<{ field: string; op: string; value: unknown }> = [{ field, op, value }];
      let maxLimit = Infinity;
      const queryObj = {
        where(f: string, o: string, v: unknown) {
          filters.push({ field: f, op: o, value: v });
          return queryObj;
        },
        limit(n: number) {
          maxLimit = n;
          return queryObj;
        },
        async get() {
          checkFail(colPath);
          const prefix = `${colPath}/`;
          const matched: Array<{
            id: string;
            ref: ReturnType<typeof makeDocRef>;
            data: () => Record<string, unknown>;
          }> = [];
          for (const [k, v] of docs.entries()) {
            if (!k.startsWith(prefix)) continue;
            const rest = k.slice(prefix.length);
            if (rest.includes('/')) continue;
            const ok = filters.every((f) => {
              const actual = v[f.field];
              if (f.op === '<=') {
                return typeof actual === 'number' && typeof f.value === 'number' && actual <= f.value;
              }
              if (f.op === '==') return actual === f.value;
              return false;
            });
            if (ok) {
              matched.push({ id: rest, ref: makeDocRef(k), data: () => ({ ...v }) });
            }
          }
          const sliced = matched.slice(0, maxLimit);
          return {
            empty: sliced.length === 0,
            size: sliced.length,
            docs: sliced,
          };
        },
      };
      return queryObj;
    },
  });

  const db = {
    settings() {
      // no-op
    },
    collection(name: string) {
      return makeCollection(name);
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertNoUndefined(data, ref.path);
          ops.push(() => {
            if (opts?.merge && docs.has(ref.path)) {
              docs.set(ref.path, { ...docs.get(ref.path)!, ...data });
            } else {
              docs.set(ref.path, { ...data });
            }
          });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          assertNoUndefined(data, ref.path);
          ops.push(() => {
            docs.set(ref.path, { ...(docs.get(ref.path) ?? {}), ...data });
          });
        },
        delete(ref: { path: string }) {
          ops.push(() => docs.delete(ref.path));
        },
        async commit() {
          for (const fn of ops) fn();
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: ReturnType<typeof makeDocRef> | { get: () => Promise<unknown> }) => Promise<unknown>;
        set: (ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => void;
        update: (ref: { path: string }, data: Record<string, unknown>) => void;
        delete: (ref: { path: string }) => void;
      }) => Promise<T>
    ): Promise<T> {
      const writes: Array<() => void> = [];
      const tx = {
        async get(ref: ReturnType<typeof makeDocRef> | { get: () => Promise<unknown> }) {
          return ref.get();
        },
        set(ref: { path: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertNoUndefined(data, ref.path);
          writes.push(() => {
            if (opts?.merge && docs.has(ref.path)) {
              docs.set(ref.path, { ...docs.get(ref.path)!, ...data });
            } else {
              docs.set(ref.path, { ...data });
            }
          });
        },
        update(ref: { path: string }, data: Record<string, unknown>) {
          assertNoUndefined(data, ref.path);
          writes.push(() => {
            docs.set(ref.path, { ...(docs.get(ref.path) ?? {}), ...data });
          });
        },
        delete(ref: { path: string }) {
          writes.push(() => docs.delete(ref.path));
        },
      };
      const result = await fn(tx);
      for (const w of writes) w();
      return result;
    },
  };

  return {
    db,
    docs,
    setFailOnCollectionPrefix(prefix: string | null) {
      failOnCollectionPrefix = prefix;
    },
  };
}

const SECRET_SENTINELS = {
  geminiApiKey: 'AIzaSy_SUPER_SECRET_EXPORT_TEST_KEY_999',
  scenarioSealSecret: 'SEAL_SIGNING_SECRET_DO_NOT_EXPORT_888',
  metricsToken: 'METRICS_ADMIN_BEARER_SECRET_777',
  expectedAnswer: 'TOP_SECRET_CANONICAL_EXPECTED_ANSWER_666',
  gradingExplanation: 'HIDDEN_GRADING_RULE_EXPLANATION_555',
  hiddenHint: 'HIDDEN_CHALLENGE_HINT_TEXT_444',
  sealedBlob: 'SEALED_AES_GCM_CIPHERTEXT_BLOB_333',
  completionProof: 'HMAC_COMPLETION_PROOF_SIGNATURE_222',
  stripeCustomerId: 'cus_SECRET_STRIPE_ID_111',
};

const USERS: Record<string, AuthenticatedUser> = {
  'token-user-a': {
    uid: 'user-alpha-18',
    email: 'alpha@breachroom.test',
    emailVerified: true,
    name: 'Alpha Provider Name',
  },
  'token-user-b': {
    uid: 'user-bravo-18',
    email: 'bravo@breachroom.test',
    emailVerified: true,
    name: 'Bravo Confidential',
  },
  'token-empty': {
    uid: 'user-empty-18',
    email: 'fresh@breachroom.test',
    emailVerified: false,
    name: null,
  },
  'token-admin': {
    uid: 'user-admin-18',
    email: 'admin@breachroom.test',
    emailVerified: true,
    name: 'Security Admin',
  },
  'token-dev': {
    uid: 'user-dev-18',
    email: 'breachroom2026@gmail.com',
    emailVerified: true,
    name: 'Platform Developer',
  },
};

const mockTokenVerifier: TokenVerifier = async (token: string) => {
  const user = USERS[token];
  if (!user) throw new Error('Invalid token');
  return user;
};

const mockGemini: GeminiGateway = {
  async generateScenario() {
    throw new Error('Gemini must never be called during personal data export');
  },
  async askTutorStream() {
    throw new Error('Gemini must never be called during personal data export');
  },
};

function buildSavedScenarioForUid(
  ownerUid: string,
  challengeId: string,
  title: string
): SavedScenarioRecord {
  return {
    challengeId,
    incidentId: `INC-${challengeId.slice(-4).toUpperCase()}`,
    ownerUid,
    version: 2,
    generatedAt: '2026-12-20T09:00:00.000Z',
    source: 'live_generated',
    title,
    domain: 'Network Forensics',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core SOC',
    briefing: 'Investigate unauthorized SSH access during TACACS+ outage.',
    objective: 'Identify root cause and containment.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Router Syslog',
        category: 'Syslog',
        content: '2026-12-20T08:55:00Z EDGE-R1 %SEC_LOGIN-5-LOGIN_SUCCESS',
      },
    ],
    investigationFields: [
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: 'Select the verified root cause.',
        type: 'single_select',
        required: true,
        weight: 100,
        expectedSelectionCount: 1,
        options: [
          { id: 'opt_correct', label: 'AAA fallback to none allowed unauthenticated VTY login' },
          { id: 'opt_wrong', label: 'BGP hold timer expired on WAN interface' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'root_cause',
        canonicalAnswer: 'opt_correct',
        missedGuidance: SECRET_SENTINELS.gradingExplanation,
        critical: true,
        optionExplanations: {
          opt_correct: SECRET_SENTINELS.gradingExplanation,
          opt_wrong: SECRET_SENTINELS.gradingExplanation,
        },
      },
    ],
    maxScore: 1000,
    hints: [
      SECRET_SENTINELS.hiddenHint,
      SECRET_SENTINELS.hiddenHint,
      SECRET_SENTINELS.hiddenHint,
    ],
    expectedAnswer: SECRET_SENTINELS.expectedAnswer,
    acceptableAlternativeAnswers: [SECRET_SENTINELS.expectedAnswer],
    evaluationCriteria: [SECRET_SENTINELS.expectedAnswer],
    explanation: SECRET_SENTINELS.expectedAnswer,
    rootCause: SECRET_SENTINELS.expectedAnswer,
  };
}

describe('Phase 1.8 & 1.9 — Self-Service Personal Data Export (Backend & Security)', () => {
  let tmpDir: string;
  let fixedNowMs: number;
  let logBuffer: string[];
  let logger: StructuredLogger;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-p18-export-'));
    fixedNowMs = Date.parse('2026-12-22T14:30:00.000Z');
    // Freeze only Date so quota/token calls using Date.now() stay synchronized with nowFn
    // while Node/supertest socket timers remain real.
    vi.useFakeTimers({ now: fixedNowMs, toFake: ['Date'] });
    logBuffer = [];
    logger = new StructuredLogger();
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logBuffer.push(args.map((a) => String(a)).join(' '));
    });
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      logBuffer.push(args.map((a) => String(a)).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      logBuffer.push(args.map((a) => String(a)).join(' '));
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fakeFirestoreHolder.current = null;
  });

  function buildTestConfig(firestoreAdminEnabled = false) {
    return loadServerConfig({
      nodeEnv: 'test',
      dataDir: tmpDir,
      firestoreAdminEnabled,
      firebaseProjectId: 'breachroom-export-test',
      firebaseDatabaseId: 'export-test-db',
      geminiApiKey: SECRET_SENTINELS.geminiApiKey,
      scenarioSealSecret: SECRET_SENTINELS.scenarioSealSecret,
      metricsToken: SECRET_SENTINELS.metricsToken,
      adminEmails: ['admin@breachroom.test'],
      developerEmails: ['breachroom2026@gmail.com', 'admin@breachroom.test'],
    });
  }

  function buildApp(store: PersistenceStore, firestoreAdminEnabled = false) {
    return createApp({
      config: buildTestConfig(firestoreAdminEnabled),
      store,
      tokenVerifier: mockTokenVerifier,
      gemini: mockGemini,
      logger,
      enableFrontendMiddleware: false,
      nowFn: () => fixedNowMs,
    });
  }

  async function seedCommonStoreRecords(store: PersistenceStore) {
    // Seed legal acceptance for User A & User B
    await store.saveUserLegalAcceptance({
      uid: 'user-alpha-18',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: '2026-12-20T08:00:00.000Z',
      updatedAt: '2026-12-20T08:00:00.000Z',
    });
    await store.saveUserLegalAcceptance({
      uid: 'user-bravo-18',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: '2026-12-20T08:05:00.000Z',
      updatedAt: '2026-12-20T08:05:00.000Z',
    });

    // Seed guest eligibility token (must NEVER appear in any user export)
    await store.saveGuestEligibility({
      tokenHash: 'deadbeefcafebabe00112233445566778899aabbccddeeff0011223344556677',
      minimumAge: 18,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: '2026-12-22T01:00:00.000Z',
      expiresAt: '2026-12-23T01:00:00.000Z',
      expiresAtMs: fixedNowMs + 86_400_000,
    });

    // Seed Campaign progress & drafts for User A and User B
    const startA = await store.startCampaignSession({
      uid: 'user-alpha-18',
      roomId: 1,
      nowMs: fixedNowMs - 120_000,
    });
    expect(startA.status).toBe('ok');
    await store.completeVerifiedCampaignSession({
      uid: 'user-alpha-18',
      roomId: 1,
      sessionId: startA.session!.sessionId,
      callsign: 'AlphaCallsign',
      solutionValid: true,
      nowMs: fixedNowMs - 90_000,
    });
    await store.saveCampaignRoomDraft({
      uid: 'user-alpha-18',
      roomId: 1,
      puzzleState: { selectedRule: 'deny-telnet-wan' },
      notes: 'Alpha Room 1 replay investigation notes',
      isReplay: true,
      completed: false,
      hintsRevealed: 1,
      attemptsUsed: 0,
      nowMs: fixedNowMs - 60_000,
    });
    await store.markIntelRead('user-alpha-18', 'intel-01');

    const startB = await store.startCampaignSession({
      uid: 'user-bravo-18',
      roomId: 1,
      nowMs: fixedNowMs - 110_000,
    });
    await store.completeVerifiedCampaignSession({
      uid: 'user-bravo-18',
      roomId: 1,
      sessionId: startB.session!.sessionId,
      callsign: 'BravoSecretCallsign',
      solutionValid: true,
      nowMs: fixedNowMs - 80_000,
    });
    await store.saveCampaignRoomDraft({
      uid: 'user-bravo-18',
      roomId: 1,
      puzzleState: { selectedRule: 'bravo-private-answer' },
      notes: 'BRAVO_PRIVATE_CAMPAIGN_NOTES_DO_NOT_LEAK',
      isReplay: true,
      completed: false,
      nowMs: fixedNowMs - 50_000,
    });

    // Seed 15 Dynamic Challenges for User A (exceeds default pageSize=12 to verify zero pagination truncation!)
    for (let idx = 1; idx <= 15; idx += 1) {
      const cid = `alpha-dyn-ch-${String(idx).padStart(2, '0')}`;
      const scenario = buildSavedScenarioForUid(
        'user-alpha-18',
        cid,
        `Alpha Dynamic Investigation #${idx}`
      );
      await store.saveGeneratedChallengeToLibrary({
        uid: 'user-alpha-18',
        scenario,
        maxAttempts: 3,
        maxSavedPerUser: 50,
        initialSessionId: `sess-alpha-${idx}`,
      });
    }

    // Save draft + evaluated attempt on Challenge #01 (containing solutionBreakdown in stored evaluation to prove stripping!)
    await store.saveChallengeDraft('user-alpha-18', 'alpha-dyn-ch-01', {
      answer: 'root_cause: opt_correct',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_correct' },
      notes: 'Alpha Dynamic Investigation #1 personal notes',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
      elapsedSeconds: 95,
      playMode: 'learning',
      completed: false,
      updatedAt: '2026-12-22T10:00:00.000Z',
    });
    await store.recordSavedChallengeAttempt({
      uid: 'user-alpha-18',
      challengeId: 'alpha-dyn-ch-01',
      sessionId: 'sess-alpha-1',
      runMode: 'primary',
      attemptNumber: 1,
      submittedAnswer: 'root_cause: opt_correct',
      isFinal: true,
      evaluation: {
        sessionId: 'sess-alpha-1',
        resultStatus: 'correct',
        correct: true,
        scorePercent: 100,
        passingScorePercent: 80,
        score: 1000,
        pointsAwarded: 1000,
        maxScore: 1000,
        hintsUsed: 0,
        hintPenalty: 0,
        feedback: SECRET_SENTINELS.expectedAnswer,
        keyPointsCovered: [SECRET_SENTINELS.expectedAnswer],
        keyPointsMissed: [],
        attemptsUsed: 1,
        maxAttempts: 3,
        completed: true,
        alreadySubmitted: false,
        solutionBreakdown: {
          correctSolution: SECRET_SENTINELS.expectedAnswer,
          rootCause: SECRET_SENTINELS.expectedAnswer,
          stepByStepExplanation: [SECRET_SENTINELS.expectedAnswer],
          keyEvidence: [SECRET_SENTINELS.expectedAnswer],
          cybersecurityConcepts: ['AAA'],
          defensiveRecommendations: [SECRET_SENTINELS.expectedAnswer],
        },
      },
    });

    // Delete Challenge #15 to prove deleted/tombstoned challenges are NOT resurrected in exports
    await store.deleteSavedChallenge('user-alpha-18', 'alpha-dyn-ch-15');

    // Seed Dynamic Challenge for User B (must never leak into User A's export)
    await store.saveGeneratedChallengeToLibrary({
      uid: 'user-bravo-18',
      scenario: buildSavedScenarioForUid(
        'user-bravo-18',
        'bravo-dyn-secret',
        'BRAVO_SECRET_DYNAMIC_CHALLENGE'
      ),
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: 'sess-bravo-1',
    });

    // Record usage quotas for User A
    await store.checkAndConsumeGenerationQuota('user:user-alpha-18', 10, 50);
    await store.recordTokenUsage('user:user-alpha-18', 1250);
    await store.checkAndConsumeTutorQuota('user:user-alpha-18', 20, 100);
    await store.recordTutorTokenUsage('user:user-alpha-18', 420);
  }

  it('rejects unauthenticated, malformed, and guest-token requests with 401', async () => {
    const store = new LocalAtomicStore(buildTestConfig(false));
    const { app } = await buildApp(store);

    const noAuth = await request(app).get('/api/account/export');
    expect(noAuth.status).toBe(401);

    const forgedQueryNoAuth = await request(app).get(
      '/api/account/export?uid=user-alpha-18&email=alpha@breachroom.test'
    );
    expect(forgedQueryNoAuth.status).toBe(401);

    const badToken = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer invalid-token');
    expect(badToken.status).toBe(401);

    // Even a valid guest eligibility token must be rejected because personal data export is strictly for authenticated users
    const guestAccept = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(guestAccept.status).toBe(200);
    const guestToken = guestAccept.body.guestToken as string;

    const guestExport = await request(app)
      .get('/api/account/export')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(guestExport.status).toBe(401);
  });

  it('exports complete LocalAtomicStore data with honest coverage flags, strict account isolation, zero secrets/solutions, and zero mutations', async () => {
    const store = new LocalAtomicStore(buildTestConfig(false));
    await seedCommonStoreRecords(store);

    // Snapshot user state prior to export to prove strict read-only behavior
    const progressBefore = await store.getUserProgress('user-alpha-18');
    const dynamicBefore = await store.getSavedChallengeForOwner('user-alpha-18', 'alpha-dyn-ch-01');
    const genQuotaBefore = await store.getUsageQuota('user:user-alpha-18', fixedNowMs);
    const tutorQuotaBefore = await store.getTutorUsageQuota('user:user-alpha-18', fixedNowMs);

    const { app } = await buildApp(store, false);

    // Attempt cross-account override via query params & headers — server MUST ignore and export only verified token UID
    const res = await request(app)
      .get('/api/account/export?uid=user-bravo-18&email=bravo@breachroom.test')
      .set('Authorization', 'Bearer token-user-a')
      .set('X-Forwarded-User', 'user-bravo-18');

    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-type']).toContain('application/json');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="breachroom-data-export-2026-12-22.json"'
    );

    const rawBody = res.text;
    const payload = JSON.parse(rawBody);

    // 1. Metadata & Honest Local-Atomic Coverage Disclosure
    expect(payload.exportMetadata).toEqual({
      schemaVersion: '1.0',
      exportedAt: '2026-12-22T14:30:00.000Z',
      format: 'json',
    });
    expect(payload.dataCoverage.persistenceMode).toBe('local-atomic');
    expect(payload.dataCoverage.backendComplete).toBe(false);
    expect(payload.dataCoverage.includesBrowserOnlyStorage).toBe(false);
    expect(payload.dataCoverage.unavailableBackendSections).toContain('trainingAcademy');
    expect(payload.dataCoverage.unavailableBackendSections).toContain('aiAssistantConversations');

    // 2. Account & Legal Acceptance
    expect(payload.account.uid).toBe('user-alpha-18');
    expect(payload.account.email).toBe('alpha@breachroom.test');
    expect(payload.account.emailVerified).toBe(true);
    expect(payload.account.profile.campaignCallsign).toBe('AlphaCallsign');
    expect(payload.legalAcceptance.record).toMatchObject({
      minimumAge: 18,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(payload.legalAcceptance.currentPolicyStatus.isCurrent).toBe(true);

    // 3. Campaign Progress & Saved Notes/Answers
    expect(payload.campaign.callsign).toBe('AlphaCallsign');
    expect(payload.campaign.completedRooms).toHaveLength(1);
    expect(payload.campaign.completedRooms[0].roomId).toBe(1);
    expect(payload.campaign.roomDrafts).toHaveLength(1);
    expect(payload.campaign.roomDrafts[0].replayDraft).toMatchObject({
      roomId: 1,
      isReplay: true,
      puzzleState: { selectedRule: 'deny-telnet-wan' },
      notes: 'Alpha Room 1 replay investigation notes',
    });
    expect(payload.campaign.readIntelIds).toContain('intel-01');

    // 4. Client-Firestore-only sections are explicitly marked unavailable (never faked as empty arrays)
    expect(payload.trainingAcademy).toMatchObject({
      availableFromBackend: false,
      totalChallengesRecorded: null,
      records: null,
    });
    expect(payload.aiAssistantConversations).toMatchObject({
      availableFromBackend: false,
      totalThreads: null,
      totalMessages: null,
      threads: null,
    });

    // 5. Dynamic Challenges: all 14 non-deleted challenges exported (no 12-item pageSize truncation, deleted #15 excluded)
    expect(payload.dynamicChallenges.totalSavedChallenges).toBe(14);
    expect(payload.dynamicChallenges.savedChallenges).toHaveLength(14);
    expect(
      payload.dynamicChallenges.savedChallenges.some(
        (c: { challengeId: string }) => c.challengeId === 'alpha-dyn-ch-15'
      )
    ).toBe(false);
    const exportedCh1 = payload.dynamicChallenges.savedChallenges.find(
      (c: { challengeId: string }) => c.challengeId === 'alpha-dyn-ch-01'
    );
    expect(exportedCh1.draftState.notes).toBe('Alpha Dynamic Investigation #1 personal notes');
    expect(exportedCh1.draftState.selectedAnswers).toEqual({ root_cause: 'opt_correct' });
    expect(payload.dynamicChallenges.totalAttempts).toBe(1);
    expect(payload.dynamicChallenges.attempts[0]).toMatchObject({
      challengeId: 'alpha-dyn-ch-01',
      submittedAnswer: 'root_cause: opt_correct',
    });

    // 6. Leaderboard: user's own entry & rank only (never Bravo's callsign or UID)
    expect(payload.leaderboard.totalRankedPlayers).toBe(2);
    expect(payload.leaderboard.rank).toBe(1);
    expect(payload.leaderboard.entry.callsign).toBe('AlphaCallsign');

    // 7. Usage & Entitlements
    expect(payload.usageAndEntitlements.entitlement.effectiveTier).toBe('free');
    expect(payload.usageAndEntitlements.quotas.dynamicGeneration.dailyUsed).toBe(1);
    expect(payload.usageAndEntitlements.quotas.dynamicGeneration.totalTokens).toBe(1250);
    expect(payload.usageAndEntitlements.quotas.aiAssistant.dailyUsed).toBe(1);
    expect(payload.usageAndEntitlements.quotas.aiAssistant.totalTokens).toBe(420);

    // 8. Security exclusions & Account B isolation check across raw serialized JSON
    expect(rawBody).not.toContain('user-bravo-18');
    expect(rawBody).not.toContain('bravo@breachroom.test');
    expect(rawBody).not.toContain('BravoSecretCallsign');
    expect(rawBody).not.toContain('BRAVO_PRIVATE_CAMPAIGN_NOTES_DO_NOT_LEAK');
    expect(rawBody).not.toContain('BRAVO_SECRET_DYNAMIC_CHALLENGE');
    expect(rawBody).not.toContain('deadbeefcafebabe');
    for (const secretValue of Object.values(SECRET_SENTINELS)) {
      expect(rawBody).not.toContain(secretValue);
    }
    expect(rawBody).not.toContain('solutionBreakdown');
    expect(rawBody).not.toContain('sealedScenario');
    expect(rawBody).not.toContain('completionProof');
    expect(rawBody).not.toContain('gradingRules');
    expect(rawBody).not.toContain('expectedAnswer');

    // 9. Server logs must never contain exported personal data
    const allLogs = logBuffer.join('\n');
    expect(allLogs).not.toContain('Alpha Room 1 replay investigation notes');
    expect(allLogs).not.toContain('Alpha Dynamic Investigation #1 personal notes');
    expect(allLogs).not.toContain('alpha@breachroom.test');

    // 10. Read-only guarantee: user progress, drafts, and usage quotas unchanged
    expect(await store.getUserProgress('user-alpha-18')).toEqual(progressBefore);
    expect(await store.getSavedChallengeForOwner('user-alpha-18', 'alpha-dyn-ch-01')).toEqual(
      dynamicBefore
    );
    expect(await store.getUsageQuota('user:user-alpha-18', fixedNowMs)).toEqual(genQuotaBefore);
    expect(await store.getTutorUsageQuota('user:user-alpha-18', fixedNowMs)).toEqual(
      tutorQuotaBefore
    );
  });

  it('exports complete FirestorePersistenceStore data including Academy, AI Assistant (>100 messages without truncation), custom profile, and client-synced challenges while stripping Stripe/sealed/proof fields', async () => {
    const fakeFs = makeFakeAdminFirestore();
    fakeFirestoreHolder.current = fakeFs.db;

    const store = await createPersistenceStore(buildTestConfig(true));
    expect(store.mode).toBe('firestore-admin');

    await seedCommonStoreRecords(store);

    // Seed Firestore-specific documents for User A (and User B to verify strict isolation)
    await fakeFs.db.collection('users').doc('user-alpha-18').set({
      callsign: 'AlphaCallsign',
      createdAt: { toDate: () => new Date('2026-12-01T00:00:00.000Z') },
      updatedAt: { toDate: () => new Date('2026-12-21T00:00:00.000Z') },
    });
    await fakeFs.db
      .collection('users')
      .doc('user-alpha-18')
      .collection('private')
      .doc('info')
      .set({
        uid: 'user-alpha-18',
        email: 'alpha@breachroom.test',
        displayName: 'Alpha Custom Handle',
        displayNameSource: 'custom',
        createdAt: { toDate: () => new Date('2026-12-01T00:00:00.000Z') },
        updatedAt: { toDate: () => new Date('2026-12-21T05:00:00.000Z') },
      });

    // Subscription record with Stripe customer IDs (Stripe IDs must be stripped!)
    await fakeFs.db.collection('entitlements').doc('user-alpha-18').set({
      uid: 'user-alpha-18',
      tier: 'pro',
      status: 'active',
      currentPeriodEnd: '2027-01-22T00:00:00.000Z',
      stripeCustomerId: SECRET_SENTINELS.stripeCustomerId,
      stripeSubscriptionId: 'sub_SECRET_STRIPE_999',
      updatedAt: '2026-12-22T00:00:00.000Z',
    });

    // Seed Academy progress for User A (including static revealedHints field that must be excluded)
    await fakeFs.db
      .collection('users')
      .doc('user-alpha-18')
      .collection('academyProgress')
      .doc('aaa-01')
      .set({
        uid: 'user-alpha-18',
        challengeId: 'aaa-01',
        topicSlug: 'aaa-tacacs-radius',
        status: 'completed',
        completed: true,
        solutionViewed: false,
        favorite: true,
        attemptsCount: 2,
        bestScorePercent: 100,
        revealedHintIndexes: [0],
        revealedHints: [SECRET_SENTINELS.hiddenHint],
        bestAttempt: {
          attemptNumber: 2,
          scorePercent: 100,
          passed: true,
          submittedAt: '2026-12-21T11:00:00.000Z',
          answers: { verdict: 'malicious_spoof' },
          practiceMode: false,
        },
        draft: {
          answers: { verdict: 'malicious_spoof' },
          notes: 'Alpha Academy phishing notes',
          bookmarkedEvidenceIds: ['hdr-1'],
          markedLines: { 'hdr-1': [4, 7] },
          updatedAt: '2026-12-21T11:05:00.000Z',
        },
        lastPlayedAt: '2026-12-21T11:05:00.000Z',
        firstCompletedAt: '2026-12-21T11:00:00.000Z',
        createdAt: { toDate: () => new Date('2026-12-21T10:30:00.000Z') },
        updatedAt: { toDate: () => new Date('2026-12-21T11:05:00.000Z') },
      });

    // Seed client-synced savedChallenge in users/{uid}/savedChallenges with sealedScenario & completionProof (must include user metadata/draft & strip sealed/proof/solutions)
    await fakeFs.db
      .collection('users')
      .doc('user-alpha-18')
      .collection('savedChallenges')
      .doc('alpha-client-only-ch')
      .set({
        uid: 'user-alpha-18',
        challengeId: 'alpha-client-only-ch',
        incidentId: 'INC-CLIENT-77',
        title: 'Client-Synced Cloud Challenge',
        domain: 'Cloud IAM Security',
        difficulty: 'Hard',
        severity: 'Critical',
        environment: 'Production AWS Org',
        maxScore: 1000,
        source: 'live_generated',
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 925,
        bestScorePercent: 93,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 1,
        hintsRevealed: 1,
        favorite: true,
        generatedAt: '2026-12-21T12:00:00.000Z',
        lastPlayedAt: '2026-12-22T12:30:00.000Z',
        completedAt: '2026-12-21T12:20:00.000Z',
        investigationFields: [{ id: 'f1', label: 'Field 1' }],
        revealedHints: [SECRET_SENTINELS.hiddenHint],
        sealedScenario: SECRET_SENTINELS.sealedBlob,
        completionProof: SECRET_SENTINELS.completionProof,
        solutionBreakdown: { correctSolution: SECRET_SENTINELS.expectedAnswer },
        latestEvaluation: {
          resultStatus: 'correct',
          correct: true,
          scorePercent: 93,
          score: 925,
          pointsAwarded: 925,
          maxScore: 1000,
          hintsUsed: 1,
          hintPenalty: 75,
          completed: true,
          completionProof: SECRET_SENTINELS.completionProof,
        },
        draftState: {
          answer: 'f1: opt1',
          answerFormat: 'selection',
          selectedAnswers: { f1: 'opt1' },
          notes: 'Replay draft saved in client Firestore',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          completed: false,
          revision: 3,
          updatedAt: '2026-12-22T12:30:00.000Z',
        },
      });

    // Seed AI Assistant thread with 115 messages (exceeds normal 100-message UI query limit to prove zero silent truncation!)
    const threadRef = fakeFs.db
      .collection('users')
      .doc('user-alpha-18')
      .collection('tutorThreads')
      .doc('dynamic_alpha-client-only-ch');
    await threadRef.set({
      uid: 'user-alpha-18',
      threadKey: 'dynamic:alpha-client-only-ch',
      challengeType: 'dynamic',
      challengeTitle: 'Client-Synced Cloud Challenge',
      domain: 'Cloud IAM Security',
      lastMode: 'active_learning',
      messageCount: 115,
      createdAt: '2026-12-21T12:01:00.000Z',
      updatedAt: '2026-12-22T12:15:00.000Z',
    });
    for (let m = 1; m <= 115; m += 1) {
      const msgTime = new Date(Date.parse('2026-12-21T12:01:00.000Z') + m * 1000).toISOString();
      await threadRef
        .collection('messages')
        .doc(`msg-${String(m).padStart(3, '0')}`)
        .set({
          uid: 'user-alpha-18',
          threadId: 'dynamic_alpha-client-only-ch',
          role: m % 2 === 1 ? 'user' : 'assistant',
          text: `Alpha AI conversation message #${m}`,
          mode: 'active_learning',
          ...(m === 1
            ? {
                selectedEvidenceArtifactId: 'ev-iam-1',
                selectedEvidenceLabel: 'CloudTrail AssumeRole Log',
                selectedEvidenceLine: 12,
              }
            : {}),
          createdAt: msgTime,
        });
    }

    // Seed User B AI Assistant thread (must never leak)
    const bravoThread = fakeFs.db
      .collection('users')
      .doc('user-bravo-18')
      .collection('tutorThreads')
      .doc('global_assistant');
    await bravoThread.set({
      uid: 'user-bravo-18',
      threadKey: 'global:assistant',
      challengeType: 'general',
      challengeTitle: 'AI Assistant',
      domain: '',
      lastMode: 'active_learning',
      messageCount: 1,
      createdAt: '2026-12-21T12:00:00.000Z',
      updatedAt: '2026-12-21T12:00:00.000Z',
    });
    await bravoThread.collection('messages').doc('b-1').set({
      uid: 'user-bravo-18',
      role: 'user',
      text: 'BRAVO_CONFIDENTIAL_TUTOR_PROMPT',
      mode: 'active_learning',
      createdAt: '2026-12-21T12:00:00.000Z',
    });

    const { app } = await buildApp(store, true);
    const res = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-user-a');

    expect(res.status).toBe(200);
    const rawText = res.text;
    const payload = JSON.parse(rawText);

    expect(payload.dataCoverage).toMatchObject({
      persistenceMode: 'firestore-admin',
      backendComplete: true,
      includesBrowserOnlyStorage: false,
      unavailableBackendSections: [],
    });

    expect(payload.account.profile).toMatchObject({
      firestoreProfileAvailable: true,
      customDisplayName: 'Alpha Custom Handle',
      displayNameSource: 'custom',
      campaignCallsign: 'AlphaCallsign',
    });

    expect(payload.trainingAcademy.availableFromBackend).toBe(true);
    expect(payload.trainingAcademy.totalChallengesRecorded).toBe(1);
    expect(payload.trainingAcademy.records[0]).toMatchObject({
      challengeId: 'aaa-01',
      topicSlug: 'aaa-tacacs-radius',
      bestScorePercent: 100,
    });
    expect(payload.trainingAcademy.records[0].draft.notes).toBe('Alpha Academy phishing notes');

    // 14 server challenges + 1 client-only Firestore challenge = 15
    expect(payload.dynamicChallenges.totalSavedChallenges).toBe(15);
    const clientCh = payload.dynamicChallenges.savedChallenges.find(
      (c: { challengeId: string }) => c.challengeId === 'alpha-client-only-ch'
    );
    expect(clientCh).toBeDefined();
    expect(clientCh.draftState.notes).toBe('Replay draft saved in client Firestore');

    // All 115 AI Assistant messages exported chronologically without 100-item truncation
    expect(payload.aiAssistantConversations.availableFromBackend).toBe(true);
    expect(payload.aiAssistantConversations.totalThreads).toBe(1);
    expect(payload.aiAssistantConversations.totalMessages).toBe(115);
    expect(payload.aiAssistantConversations.threads[0].messages).toHaveLength(115);
    expect(payload.aiAssistantConversations.threads[0].messages[0].selectedEvidence).toEqual({
      artifactId: 'ev-iam-1',
      label: 'CloudTrail AssumeRole Log',
      lineNumber: 12,
    });

    // Pro subscription exported without Stripe identifiers
    expect(payload.usageAndEntitlements.entitlement.effectiveTier).toBe('pro');
    expect(payload.usageAndEntitlements.entitlement.subscriptionRecord).toEqual({
      tier: 'pro',
      status: 'active',
      currentPeriodEnd: '2027-01-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
    });

    for (const secretValue of Object.values(SECRET_SENTINELS)) {
      expect(rawText).not.toContain(secretValue);
    }
    expect(rawText).not.toContain('BRAVO_CONFIDENTIAL_TUTOR_PROMPT');
    expect(rawText).not.toContain('stripeCustomerId');
    expect(rawText).not.toContain('stripeSubscriptionId');
  });

  it('prevents administrators and developers from exporting any other user’s data even when passing target UID or admin tokens', async () => {
    const store = new LocalAtomicStore(buildTestConfig(false));
    await seedCommonStoreRecords(store);
    const { app } = await buildApp(store, false);

    for (const privilegedToken of ['token-admin', 'token-dev']) {
      const expectedUser = USERS[privilegedToken];
      const res = await request(app)
        .get('/api/account/export?uid=user-alpha-18&targetUid=user-alpha-18')
        .set('Authorization', `Bearer ${privilegedToken}`)
        .set('X-Metrics-Token', SECRET_SENTINELS.metricsToken);

      expect(res.status).toBe(200);
      const body = JSON.parse(res.text);
      expect(body.account.uid).toBe(expectedUser.uid);
      expect(body.account.email).toBe(expectedUser.email);
      expect(body.campaign.completedRooms).toEqual([]);
      expect(body.dynamicChallenges.savedChallenges).toEqual([]);
      expect(res.text).not.toContain('user-alpha-18');
      expect(res.text).not.toContain('AlphaCallsign');
    }
  });

  it('allows personal data export when user has missing or outdated legal acceptance while gameplay routes remain blocked', async () => {
    const store = new LocalAtomicStore(buildTestConfig(false));
    // Save outdated policy version for User A
    await store.saveUserLegalAcceptance({
      uid: 'user-alpha-18',
      minimumAge: 18,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: '2025-01-01',
      privacyVersion: '2025-01-01',
      acceptedAt: '2025-01-10T00:00:00.000Z',
      updatedAt: '2025-01-10T00:00:00.000Z',
    });

    const { app } = await buildApp(store, false);

    // Gameplay route must still enforce eligibility_required (403)
    const blockedCampaign = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(blockedCampaign.status).toBe(403);

    // Personal data export succeeds for outdated acceptance
    const outdatedExport = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-user-a');
    expect(outdatedExport.status).toBe(200);
    const outdatedJson = JSON.parse(outdatedExport.text);
    expect(outdatedJson.legalAcceptance.record.termsVersion).toBe('2025-01-01');
    expect(outdatedJson.legalAcceptance.currentPolicyStatus.isCurrent).toBe(false);

    // Personal data export also succeeds for brand-new empty account with NO legal acceptance record at all
    const emptyExport = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-empty');
    expect(emptyExport.status).toBe(200);
    const emptyJson = JSON.parse(emptyExport.text);
    expect(emptyJson.account.uid).toBe('user-empty-18');
    expect(emptyJson.legalAcceptance.record).toBeNull();
    expect(emptyJson.campaign.completedRooms).toEqual([]);
    expect(emptyJson.dynamicChallenges.savedChallenges).toEqual([]);
    expect(emptyJson.leaderboard.entry).toBeNull();
  });

  it('fails closed with 503 when storage reads fail and never returns a partial export', async () => {
    const fakeFs = makeFakeAdminFirestore();
    fakeFirestoreHolder.current = fakeFs.db;
    const store = await createPersistenceStore(buildTestConfig(true));
    await seedCommonStoreRecords(store);

    // Simulate failure mid-export on tutorThreads subcollection
    fakeFs.setFailOnCollectionPrefix('users/user-alpha-18/tutorThreads');

    const { app } = await buildApp(store, true);
    const res = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-user-a');

    expect(res.status).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBeUndefined();
    expect(res.body).toMatchObject({
      errorCode: 'account_export_unavailable',
      retryable: true,
    });
    expect(res.text).not.toContain('AlphaCallsign');
  });

  it('enforces export-specific rate limiting (429 with Retry-After) across repeated requests', async () => {
    const store = new LocalAtomicStore(buildTestConfig(false));
    const { app } = await buildApp(store, false);

    for (let i = 1; i <= 6; i += 1) {
      const okRes = await request(app)
        .get('/api/account/export')
        .set('Authorization', 'Bearer token-empty');
      expect(okRes.status).toBe(200);
    }

    const blocked = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-empty');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(blocked.body.errorCode).toBe('rate_limit_exceeded');

    // Rate limit is per-UID: User A can still export independently
    const otherUserOk = await request(app)
      .get('/api/account/export')
      .set('Authorization', 'Bearer token-user-a');
    expect(otherUserOk.status).toBe(200);
  });
});
