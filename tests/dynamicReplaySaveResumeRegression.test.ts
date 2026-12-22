import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../shared/eligibility';
import type { SavedInvestigationDraft } from '../src/types/game';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

const adminState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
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
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const staged: Array<() => void> = [];
      const tx = {
        async get(target: any) {
          return target.get();
        },
        set(ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) {
          const p = ref.path as string;
          staged.push(() => {
            const cur = options?.merge ? adminState.docs.get(p) ?? {} : {};
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        update(ref: any, data: Record<string, unknown>) {
          const p = ref.path as string;
          staged.push(() => {
            const cur = adminState.docs.get(p);
            if (!cur) throw new Error(`Document not found: ${p}`);
            adminState.docs.set(p, { ...structuredClone(cur), ...structuredClone(data) });
          });
        },
        delete(ref: any) {
          const p = ref.path as string;
          staged.push(() => {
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
    increment: (n: number) => n,
    serverTimestamp: () => '2026-12-21T19:00:00.000Z',
    arrayUnion: (...vals: unknown[]) => vals,
    delete: () => undefined,
  },
}));

describe('Dynamic Challenge Replay Save & Resume Regression (LocalAtomicStore & FirestoreStore + Eligibility)', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    adminState.docs.clear();
  });

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function buildBackendForStore(storeKind: 'LocalAtomicStore' | 'FirestoreStore') {
    const { LocalAtomicStore, createPersistenceStore } = await import('../server/store');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `breachroom-replay-reg-${storeKind}-`));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      fallbackChallengePoolEnabled: false,
      firestoreAdminEnabled: storeKind === 'FirestoreStore',
      firebaseProjectId: 'test-project',
    });
    const store =
      storeKind === 'LocalAtomicStore'
        ? new LocalAtomicStore(config)
        : await createPersistenceStore(config);

    const tokenVerifier: TokenVerifier = async (token: string) => {
      if (token === 'token-eligible') {
        return {
          uid: 'user-replay-eligible',
          email: 'eligible@breachroom.test',
          emailVerified: true,
          name: 'Eligible Tester',
        };
      }
      if (token === 'token-unaccepted') {
        return {
          uid: 'user-replay-unaccepted',
          email: 'unaccepted@breachroom.test',
          emailVerified: true,
          name: 'Unaccepted Tester',
        };
      }
      throw new Error('Invalid token');
    };

    const gemini: GeminiGateway = {
      generateScenario: vi.fn(async () => ({
        title: 'Perimeter TACACS+ Replay Persistence Case',
        domain: 'AAA, TACACS+ and RADIUS',
        difficulty: 'Medium' as const,
        environment: 'Enterprise Core',
        severity: 'High' as const,
        briefing: 'Investigate unauthorized VTY access during AAA outage.',
        objective: 'Select primary root cause and required remediation actions.',
        evidence: [
          { id: 'ev-1', label: 'Running Config', category: 'config', content: 'aaa fallback none' },
          { id: 'ev-2', label: 'Inbound ACL', category: 'firewall', content: 'permit tcp any any eq 22' },
        ],
        hints: ['Hint 1', 'Hint 2', 'Hint 3'] as [string, string, string],
        expectedAnswer: 'canonical',
        explanation: 'Full explanation grounded in ev-1 and ev-2.',
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
        evaluationCriteria: ['Verify root cause and remediation'],
        stepByStepExplanation: ['Inspect ev-1 and ev-2'],
        keyEvidenceSupportingSolution: ['ev-1', 'ev-2'],
        defensiveRecommendations: ['Replace fallback none with local'],
      })),
      askTutorStream: vi.fn(),
      managesGlobalBudget: false,
    } as unknown as GeminiGateway;

    const { app } = await createApp({
      config,
      store,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      tokenVerifier,
      gemini,
    });

    // Accept Phase 1.6 Terms & Age Eligibility for user-replay-eligible via real endpoint
    const acceptRes = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-eligible')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    expect(acceptRes.status, storeKind).toBe(200);
    expect(acceptRes.body.eligible, storeKind).toBe(true);

    return { app, store, config };
  }

  for (const storeKind of ['LocalAtomicStore', 'FirestoreStore'] as const) {
    it(`[${storeKind}] preserves saved replay drafts on Resume, supports subsequent draft replacements, guards Replay without saving, and leaves verified completion & bestScore untouched`, async () => {
      const { app } = await buildBackendForStore(storeKind);

      // 1. Generate and complete a Dynamic Challenge with 100% score (1000 pts)
      const genRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-eligible')
        .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
      expect(genRes.status).toBe(200);
      const { sessionId, challengeId } = genRes.body as { sessionId: string; challengeId: string };

      const originalCompletedDraft: SavedInvestigationDraft = {
        answer: 'Original completed answer',
        answerFormat: 'selection',
        selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
        optionOrderByField: {
          root_cause: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
          remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
        },
        notes: 'ORIGINAL COMPLETED ATTEMPT NOTES',
        bookmarkedEvidenceIds: ['ev-1'],
        markedLines: { 'ev-1': [1] },
        completed: true,
        updatedAt: '2026-12-21T19:01:00.000Z',
      };

      const submitRes = await request(app)
        .post(`/api/dynamic-challenges/${sessionId}/submit`)
        .set('Authorization', 'Bearer token-eligible')
        .send({
          answer: 'Original completed answer',
          answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
        });
      expect(submitRes.status).toBe(200);
      expect(submitRes.body.completed).toBe(true);
      expect(submitRes.body.correct).toBe(true);
      expect(submitRes.body.scorePercent).toBe(100);

      const saveCompletedDraftRes = await request(app)
        .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
        .set('Authorization', 'Bearer token-eligible')
        .send(originalCompletedDraft);
      expect(saveCompletedDraftRes.status).toBe(200);

      const reviewAfterComplete = await request(app)
        .get(`/api/dynamic-challenges/library/${challengeId}/review`)
        .set('Authorization', 'Bearer token-eligible');
      expect(reviewAfterComplete.status).toBe(200);
      const officialBestScore = reviewAfterComplete.body.entry.bestScore as number;
      const officialBestPct = reviewAfterComplete.body.entry.bestScorePercent as number;
      const officialCompletedAt = reviewAfterComplete.body.entry.completedAt as string;
      const completedDraftRev = reviewAfterComplete.body.draftState.revision as number;
      expect(officialBestScore).toBe(submitRes.body.pointsAwarded);
      expect(officialBestScore).toBeGreaterThan(0);
      expect(officialBestPct).toBe(100);
      expect(reviewAfterComplete.body.entry.status).toBe('completed');
      expect(reviewAfterComplete.body.entry.solved).toBe(true);
      expect(reviewAfterComplete.body.entry.hasInProgressReplayDraft).toBe(false);

      // 2. Scenario 6a: Click Replay WITHOUT saving -> must NOT overwrite the completed draftState or flip hasInProgressReplayDraft
      const unsavedReplay1 = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer token-eligible')
        .send({});
      expect(unsavedReplay1.status).toBe(200);
      expect(unsavedReplay1.body.entry.replayCount).toBe(1);
      expect(unsavedReplay1.body.draftState.selectedAnswers).toEqual(SAMPLE_CORRECT_DYNAMIC_ANSWERS);
      expect(unsavedReplay1.body.draftState.notes).toBe('ORIGINAL COMPLETED ATTEMPT NOTES');
      expect(unsavedReplay1.body.draftState.completed).toBe(true);
      expect(unsavedReplay1.body.draftState.revision).toBe(completedDraftRev);

      const libAfterUnsavedReplay = await request(app)
        .get('/api/dynamic-challenges/library')
        .set('Authorization', 'Bearer token-eligible');
      expect(libAfterUnsavedReplay.status).toBe(200);
      expect(libAfterUnsavedReplay.body.items[0].hasInProgressReplayDraft).toBe(false);

      // 3. Scenario 1: Enter distinct replay answers & notes -> Save Changes -> Library shows Resume -> Resume restores exact saved replay draft!
      const replayDraftA: SavedInvestigationDraft = {
        answer: 'Replay Draft A Summary',
        answerFormat: 'selection',
        selectedAnswers: {
          root_cause: 'opt_c',
          remediation: ['opt_b', 'opt_d'],
        },
        optionOrderByField: {
          root_cause: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
          remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d'],
        },
        notes: 'DISTINCT REPLAY DRAFT A NOTES',
        bookmarkedEvidenceIds: ['ev-2'],
        markedLines: { 'ev-2': [1] },
        completed: false,
        updatedAt: '2026-12-21T19:03:00.000Z',
      };

      const saveARes = await request(app)
        .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
        .set('Authorization', 'Bearer token-eligible')
        .send({
          ...replayDraftA,
          expectedRevision: completedDraftRev,
        });
      expect(saveARes.status).toBe(200);
      expect(saveARes.body.ok).toBe(true);
      expect(saveARes.body.revision).toBe(completedDraftRev + 1);
      const revA = saveARes.body.revision as number;

      const libAfterSaveA = await request(app)
        .get('/api/dynamic-challenges/library')
        .set('Authorization', 'Bearer token-eligible');
      expect(libAfterSaveA.status).toBe(200);
      expect(libAfterSaveA.body.items[0].hasInProgressReplayDraft).toBe(true);
      expect(libAfterSaveA.body.items[0].draftRevision).toBe(revA);
      expect(libAfterSaveA.body.items[0].bestScore).toBe(officialBestScore);
      expect(libAfterSaveA.body.items[0].bestScorePercent).toBe(officialBestPct);

      // Resume with preserveDraft: true MUST preserve selectedAnswers, notes, bookmarks, markedLines, revision, AND replayCount!
      const resumeARes = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer token-eligible')
        .send({ preserveDraft: true });
      expect(resumeARes.status).toBe(200);
      expect(resumeARes.body.entry.replayCount).toBe(1);
      expect(resumeARes.body.draftState.selectedAnswers).toEqual({
        root_cause: 'opt_c',
        remediation: ['opt_b', 'opt_d'],
      });
      expect(resumeARes.body.draftState.notes).toBe('DISTINCT REPLAY DRAFT A NOTES');
      expect(resumeARes.body.draftState.bookmarkedEvidenceIds).toEqual(['ev-2']);
      expect(resumeARes.body.draftState.markedLines).toEqual({ 'ev-2': [1] });
      expect(resumeARes.body.draftState.revision).toBe(revA);
      expect(resumeARes.body.draftState.completed).not.toBe(true);

      // 4. Scenario 2: Modify resumed replay draft -> Save Changes -> Resume restores updated Draft B (replacing Draft A)
      const replayDraftB: SavedInvestigationDraft = {
        ...replayDraftA,
        answer: 'Replay Draft B Summary',
        selectedAnswers: {
          root_cause: 'opt_d',
          remediation: ['opt_a', 'opt_d'],
        },
        notes: 'UPDATED REPLAY DRAFT B NOTES',
        bookmarkedEvidenceIds: ['ev-1', 'ev-2'],
        markedLines: { 'ev-1': [1], 'ev-2': [1] },
        updatedAt: '2026-12-21T19:05:00.000Z',
      };

      const saveBRes = await request(app)
        .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
        .set('Authorization', 'Bearer token-eligible')
        .send({
          ...replayDraftB,
          expectedRevision: revA,
        });
      expect(saveBRes.status).toBe(200);
      const revB = saveBRes.body.revision as number;
      expect(revB).toBe(revA + 1);

      const resumeBRes = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer token-eligible')
        .send({ preserveDraft: true });
      expect(resumeBRes.status).toBe(200);
      expect(resumeBRes.body.draftState.selectedAnswers).toEqual({
        root_cause: 'opt_d',
        remediation: ['opt_a', 'opt_d'],
      });
      expect(resumeBRes.body.draftState.notes).toBe('UPDATED REPLAY DRAFT B NOTES');
      expect(resumeBRes.body.draftState.bookmarkedEvidenceIds).toEqual(['ev-1', 'ev-2']);
      expect(resumeBRes.body.draftState.revision).toBe(revB);

      // 5. Scenario 6b: Starting a fresh Replay WITHOUT saving must NOT overwrite previously saved Draft B!
      const freshUnsavedReplay = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer token-eligible')
        .send({});
      expect(freshUnsavedReplay.status).toBe(200);
      expect(freshUnsavedReplay.body.entry.replayCount).toBe(2);
      expect(freshUnsavedReplay.body.draftState.selectedAnswers).toEqual(
        replayDraftB.selectedAnswers
      );
      expect(freshUnsavedReplay.body.draftState.notes).toBe('UPDATED REPLAY DRAFT B NOTES');
      expect(freshUnsavedReplay.body.draftState.revision).toBe(revB);

      const resumeAfterUnsavedFresh = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer token-eligible')
        .send({ preserveDraft: true });
      expect(resumeAfterUnsavedFresh.status).toBe(200);
      expect(resumeAfterUnsavedFresh.body.draftState.selectedAnswers).toEqual(
        replayDraftB.selectedAnswers
      );
      expect(resumeAfterUnsavedFresh.body.draftState.notes).toBe('UPDATED REPLAY DRAFT B NOTES');

      // 6. Scenario 8: Original verified completion status, bestScore, bestScorePercent, solved, and completedAt remain intact
      const finalCheck = await request(app)
        .get(`/api/dynamic-challenges/library/${challengeId}/review`)
        .set('Authorization', 'Bearer token-eligible');
      expect(finalCheck.status).toBe(200);
      expect(finalCheck.body.entry.status).toBe('completed');
      expect(finalCheck.body.entry.solved).toBe(true);
      expect(finalCheck.body.entry.gaveUp).toBe(false);
      expect(finalCheck.body.entry.bestScore).toBe(officialBestScore);
      expect(finalCheck.body.entry.bestScorePercent).toBe(officialBestPct);
      expect(finalCheck.body.entry.completedAt).toBe(officialCompletedAt);
      expect(finalCheck.body.latestEvaluation.scorePercent).toBe(100);
    });

    it(`[${storeKind}] enforces Phase 1.6 requireEligibility on replay/draft endpoints for unaccepted users while succeeding cleanly for eligible users`, async () => {
      const { app } = await buildBackendForStore(storeKind);

      const genBlocked = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-unaccepted')
        .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
      expect(genBlocked.status).toBe(403);
      expect(genBlocked.body.errorCode ?? genBlocked.body.code).toBe('eligibility_required');

      const genOk = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-eligible')
        .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
      expect(genOk.status).toBe(200);
      const { challengeId } = genOk.body as { challengeId: string };

      const saveOk = await request(app)
        .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
        .set('Authorization', 'Bearer token-eligible')
        .send({
          answer: 'Eligible draft',
          answerFormat: 'selection',
          selectedAnswers: { root_cause: 'opt_b' },
          notes: 'Eligible save succeeds without 403',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          updatedAt: '2026-12-21T19:10:00.000Z',
        });
      expect(saveOk.status).toBe(200);
      expect(saveOk.body.ok).toBe(true);
    });
  }
});
