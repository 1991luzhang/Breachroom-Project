// @vitest-environment jsdom
import fs from 'fs';
import os from 'os';
import path from 'path';
import React, { useState } from 'react';
import request from 'supertest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';
import { seedTestUsersEligibility } from './helpers/eligibilityBackendHelper';
import {
  getGuestChallengeRecord,
  listLocalDynamicReplayDraftIds,
  loadLocalDynamicDraft,
  pickNewerSavedInvestigationDraft,
  queryGuestChallengeLibrary,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
  saveLocalDynamicDraft,
  updateGuestChallengeDraft,
} from '../src/utils/guestChallengeLibrary';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
  SavedInvestigationDraft,
} from '../src/types/game';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';

const giveUpMock = vi.fn();
const saveDraftServerMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();
const replaySavedChallengeMock = vi.fn();
const reviewSavedChallengeMock = vi.fn();
const fetchSavedChallengeLibraryMock = vi.fn();
const recordSavedChallengeReplayInFirestoreMock = vi.fn();

const mockUser = {
  uid: 'user-replay-fix',
  email: 'analyst@breachroom.local',
  emailVerified: true,
  displayName: 'Analyst',
  getIdToken: vi.fn(async () => 'valid-token'),
};

let activeMockUser: typeof mockUser | null = mockUser;
const stableGetFreshToken = vi.fn(async () => (activeMockUser ? 'valid-token' : null));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: activeMockUser,
    loading: false,
    authReady: true,
    getFreshToken: stableGetFreshToken,
    refreshUser: vi.fn(async () => {}),
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hover: vi.fn(),
    success: vi.fn(),
    unlock: vi.fn(),
    hint: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../src/utils/firestoreSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/firestoreSync')>(
    '../src/utils/firestoreSync'
  );
  return {
    ...actual,
    saveChallengeToFirestore: (...args: unknown[]) => saveChallengeFirestoreMock(...args),
    updateSavedChallengeDraftInFirestore: (...args: unknown[]) =>
      updateDraftFirestoreMock(...args),
    recordSavedChallengeReplayInFirestore: (...args: unknown[]) =>
      recordSavedChallengeReplayInFirestoreMock(...args),
    loadAllSavedChallengesWithTombstonesFromFirestore: vi.fn(async () => ({
      summaries: [],
      deletedIds: [],
      hasSealedById: {},
      hasCompletionProofById: {},
      rawDocsById: {},
    })),
    getSavedChallengeHydrationFromFirestore: vi.fn(async () => null),
  };
});

vi.mock('../src/utils/dynamicChallenges', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/dynamicChallenges')>(
    '../src/utils/dynamicChallenges'
  );
  return {
    ...actual,
    fetchDynamicStats: vi.fn(async () => ({
      challengesAttempted: 0,
      challengesSolved: 0,
      solutionsViewed: 0,
      accuracyPercent: 0,
      totalPoints: 0,
      byDifficulty: {},
      byDomain: {},
    })),
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: Boolean(activeMockUser),
      tier: activeMockUser ? 'free' : 'guest',
      status: 'none',
      dailyUsed: 0,
      dailyLimit: 5,
      monthlyUsed: 0,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
    })),
    fetchChallengeLibrary: (...args: unknown[]) => fetchSavedChallengeLibraryMock(...args),
    giveUpDynamicChallenge: (...args: unknown[]) => giveUpMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
    replaySavedChallenge: (...args: unknown[]) => replaySavedChallengeMock(...args),
    reviewSavedChallenge: (...args: unknown[]) => reviewSavedChallengeMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

function makeChallenge(
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId: '11111111-1111-4111-8111-111111111111',
    challengeId: '22222222-2222-4222-8222-222222222222',
    incidentId: 'INC-RP-1',
    environment: 'Enterprise Core Network',
    severity: 'High',
    title: 'TACACS+ Fallback Replay Scenario',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Medium',
    briefing: 'Investigate the AAA configuration issue.',
    objective: 'Identify root cause and controls.',
    evidence: [
      {
        id: 'ev-1',
        label: 'EDGE-R1 Running Config',
        category: 'config',
        content: 'aaa authentication login default group tacacs+ none',
      },
    ],
    topology: null,
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS.map((f) => ({
      ...f,
      options: f.options.map((o) => ({ ...o })),
    })),
    passingScorePercent: 80,
    recommendedReportSections: [],
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 0,
    servedFromFallbackPool: false,
    savedToLibrary: true,
    ...overrides,
  };
}

function makeEval(
  sessionId: string,
  overrides: Partial<DynamicChallengeEvaluation> = {}
): DynamicChallengeEvaluation {
  return {
    sessionId,
    resultStatus: 'incorrect',
    correct: false,
    scorePercent: 0,
    score: 0,
    pointsAwarded: 0,
    maxScore: 1000,
    hintsUsed: 0,
    hintPenalty: 0,
    feedback: 'Solution revealed.',
    keyPointsCovered: [],
    keyPointsMissed: [],
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 0,
    canRetry: false,
    completed: true,
    gaveUp: true,
    solutionBreakdown: {
      correctSolution: 'Fix AAA fallback.',
      stepByStepExplanation: ['Inspect ev-1.'],
      keyEvidence: ['ev-1'],
      cybersecurityConcepts: ['AAA'],
      defensiveRecommendations: ['Use local fallback.'],
      canonicalAnswersByField: {
        root_cause: 'opt_a',
        remediation: ['opt_a', 'opt_b'],
      },
    },
    alreadySubmitted: false,
    ...overrides,
  };
}

function Harness({ initialDraft }: { initialDraft: DynamicSessionDraft }) {
  const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
  return (
    <DynamicChallengeWorkspace
      draft={draft}
      onDraftChange={setDraft}
      onBackHome={vi.fn()}
      onRequestSignIn={vi.fn()}
    />
  );
}

describe('Dynamic Challenge single draftState answer persistence (Academy-aligned)', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    activeMockUser = mockUser;
    giveUpMock.mockReset();
    saveDraftServerMock.mockReset();
    updateDraftFirestoreMock.mockReset();
    saveChallengeFirestoreMock.mockReset();
    replaySavedChallengeMock.mockReset();
    reviewSavedChallengeMock.mockReset();
    fetchSavedChallengeLibraryMock.mockReset();
    recordSavedChallengeReplayInFirestoreMock.mockReset();

    saveDraftServerMock.mockResolvedValue({ ok: true, status: 'written', updatedAt: new Date().toISOString() });
    updateDraftFirestoreMock.mockResolvedValue({ ok: true, status: 'written', draftRevision: 1 });
    saveChallengeFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
    recordSavedChallengeReplayInFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
    fetchSavedChallengeLibraryMock.mockResolvedValue({
      items: [],
      totalFiltered: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 50 },
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('maintains only the latest draftState across 3 consecutive replays for registered users (server API, single & multi-select, logout/login & stale-write protection)', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-replay-api-'));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    await seedTestUsersEligibility(store, 'user-replay-fix');
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      tokenVerifier: (async () => ({
        uid: 'user-replay-fix',
        email: 'analyst@breachroom.local',
        emailVerified: true,
      })) as unknown as NonNullable<Parameters<typeof createApp>[0]>['tokenVerifier'],
      gemini: {
        generateScenario: vi.fn(async () => ({
          title: 'TACACS+ Fallback Replay Scenario',
          domain: 'AAA, TACACS+ and RADIUS',
          difficulty: 'Medium',
          environment: 'Enterprise Core',
          severity: 'High',
          briefing: 'Investigate the incident.',
          objective: 'Identify root cause and remediation.',
          evidence: [{ id: 'ev-1', label: 'Config', category: 'config', content: 'aaa test' }],
          hints: ['Hint 1', 'Hint 2', 'Hint 3'] as [string, string, string],
          expectedAnswer: 'canonical',
          explanation: 'Full explanation grounded in ev-1.',
          investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
          gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
          evaluationCriteria: ['Verify root cause'],
          stepByStepExplanation: ['Step 1'],
          keyEvidenceSupportingSolution: ['ev-1'],
          defensiveRecommendations: ['Fix 1'],
        })),
        askTutorStream: vi.fn(),
        managesGlobalBudget: false,
      } as unknown as NonNullable<Parameters<typeof createApp>[0]>['gemini'],
    });

    const baseMs = Date.now() - 60_000;
    const ts = (offsetSec: number) => new Date(baseMs + offsetSec * 1000).toISOString();

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-token')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    expect(gen.status).toBe(200);
    const { sessionId, challengeId } = gen.body as { sessionId: string; challengeId: string };

    // Official attempt: Answer 1 -> View Solution
    const answer1 = {
      root_cause: 'opt_a',
      remediation: ['opt_a'],
    };
    const officialGiveUp = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer valid-token')
      .send({
        draftState: {
          answer: 'Answer 1',
          answerFormat: 'selection',
          selectedAnswers: answer1,
          notes: 'Official note 1',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          updatedAt: ts(1),
        },
      });
    expect(officialGiveUp.status).toBe(200);

    const officialReview = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer valid-token');
    expect(officialReview.status).toBe(200);
    const officialCompletedAt = officialReview.body.entry.completedAt;
    const officialBestScore = officialReview.body.entry.bestScore;
    expect(officialReview.body.draftState.selectedAnswers).toEqual(answer1);
    expect(officialReview.body.draftState.completed).toBe(true);
    expect('replayDraftState' in officialReview.body).toBe(false);
    expect(officialReview.body.entry.hasInProgressReplayDraft).toBe(false);

    // 3 consecutive replays (Answer 2 -> Answer 3 -> Answer 4) overwrite the single draftState
    const replays = [
      {
        label: 'Answer 2',
        selected: { root_cause: 'opt_b', remediation: ['opt_b', 'opt_c'] },
        note: 'Replay 1 note',
        saveProgress: true,
        saveTs: ts(10),
        giveUpTs: ts(12),
      },
      {
        label: 'Answer 3',
        selected: { root_cause: 'opt_c', remediation: ['opt_a', 'opt_c'] },
        note: 'Replay 2 note',
        saveProgress: true,
        saveTs: ts(20),
        giveUpTs: ts(22),
      },
      {
        label: 'Answer 4',
        selected: { root_cause: 'opt_d', remediation: ['opt_b', 'opt_d'] },
        note: 'Replay 3 note',
        saveProgress: false,
        saveTs: ts(30),
        giveUpTs: ts(32),
      },
    ];

    for (const rp of replays) {
      const replayStart = await request(app)
        .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
        .set('Authorization', 'Bearer valid-token')
        .send({});
      expect(replayStart.status).toBe(200);
      expect('replayDraftState' in replayStart.body).toBe(false);
      const replaySessionId = replayStart.body.challenge.sessionId as string;

      let currentRev =
        typeof replayStart.body.draftState?.revision === 'number'
          ? replayStart.body.draftState.revision
          : undefined;

      if (rp.saveProgress) {
        const saveRes = await request(app)
          .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
          .set('Authorization', 'Bearer valid-token')
          .send({
            answer: rp.label,
            answerFormat: 'selection',
            selectedAnswers: rp.selected,
            notes: rp.note,
            bookmarkedEvidenceIds: ['ev-1'],
            markedLines: {},
            ...(currentRev !== undefined ? { expectedRevision: currentRev } : {}),
            updatedAt: rp.saveTs,
          });
        expect(saveRes.status).toBe(200);
        if (typeof saveRes.body.revision === 'number') {
          currentRev = saveRes.body.revision;
        }

        const midReview = await request(app)
          .get(`/api/dynamic-challenges/library/${challengeId}/review`)
          .set('Authorization', 'Bearer valid-token');
        expect(midReview.body.entry.hasInProgressReplayDraft).toBe(true);
        expect(midReview.body.draftState.selectedAnswers).toEqual(rp.selected);
        expect('replayDraftState' in midReview.body).toBe(false);
      }

      const rpGiveUp = await request(app)
        .post(`/api/dynamic-challenges/${replaySessionId}/give-up`)
        .set('Authorization', 'Bearer valid-token')
        .send({
          draftState: {
            answer: rp.label,
            answerFormat: 'selection',
            selectedAnswers: rp.selected,
            notes: rp.note,
            bookmarkedEvidenceIds: ['ev-1'],
            markedLines: {},
            ...(currentRev !== undefined ? { revision: currentRev } : {}),
            updatedAt: rp.giveUpTs,
          },
        });
      expect(rpGiveUp.status).toBe(200);

      const afterReview = await request(app)
        .get(`/api/dynamic-challenges/library/${challengeId}/review`)
        .set('Authorization', 'Bearer valid-token');
      expect(afterReview.status).toBe(200);
      expect(afterReview.body.draftState.selectedAnswers).toEqual(rp.selected);
      expect(afterReview.body.draftState.notes).toBe(rp.note);
      expect(afterReview.body.draftState.completed).toBe(true);
      expect('replayDraftState' in afterReview.body).toBe(false);
      expect(afterReview.body.entry.hasInProgressReplayDraft).toBe(false);
      expect(afterReview.body.entry.status).toBe('completed');
      expect(afterReview.body.entry.solved).toBe(false);
      expect(afterReview.body.entry.gaveUp).toBe(true);
      expect(afterReview.body.entry.bestScore).toBe(officialBestScore);
      expect(afterReview.body.entry.completedAt).toBe(officialCompletedAt);
    }

    // Delayed stale write must NOT overwrite Answer 4
    const staleRes = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer valid-token')
      .send({
        answer: 'Answer 2',
        answerFormat: 'selection',
        selectedAnswers: replays[0].selected,
        notes: replays[0].note,
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: ts(10),
      });
    expect(staleRes.status).toBe(409);
    expect(staleRes.body.errorCode).toBe('draft_conflict');

    // Simulate logout & login on a brand-new server instance reading the same persisted store
    const restartedStore = new LocalAtomicStore(config);
    const { app: restartedApp } = await createApp({
      config,
      store: restartedStore,
      logger,
      metrics,
      tokenVerifier: (async () => ({
        uid: 'user-replay-fix',
        email: 'analyst@breachroom.local',
        emailVerified: true,
      })) as unknown as NonNullable<Parameters<typeof createApp>[0]>['tokenVerifier'],
      gemini: {
        generateScenario: vi.fn(),
        askTutorStream: vi.fn(),
        managesGlobalBudget: false,
      } as unknown as NonNullable<Parameters<typeof createApp>[0]>['gemini'],
    });

    const postLoginReview = await request(restartedApp)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer valid-token');
    expect(postLoginReview.status).toBe(200);
    expect(postLoginReview.body.draftState.selectedAnswers).toEqual(replays[2].selected);
    expect(postLoginReview.body.draftState.notes).toBe('Replay 3 note');
    expect('replayDraftState' in postLoginReview.body).toBe(false);
    expect(postLoginReview.body.entry.hasInProgressReplayDraft).toBe(false);
    expect(postLoginReview.body.entry.bestScore).toBe(officialBestScore);
    expect(postLoginReview.body.entry.completedAt).toBe(officialCompletedAt);
  });

  it('maintains a single latest draftState for guests across 3 consecutive replays and migrates legacy replayDraftState on read', () => {
    const challenge = makeChallenge({
      challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
      sessionId: 'guest-sess-1',
    });
    saveGuestChallengeToLocalLibrary(challenge);

    const baseMs = Date.now() - 30_000;
    const ts = (offsetSec: number) => new Date(baseMs + offsetSec * 1000).toISOString();

    const answer1: SavedInvestigationDraft = {
      answer: 'Answer 1',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_a', remediation: ['opt_a'] },
      notes: 'Official guest note',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      completed: true,
      updatedAt: ts(1),
    };
    updateGuestChallengeDraft(challenge.challengeId!, answer1);
    recordGuestChallengeEvaluation(
      challenge.challengeId!,
      'Answer 1',
      makeEval(challenge.sessionId)
    );

    const officialSnap = getGuestChallengeRecord(challenge.challengeId!)!;
    expect(officialSnap.status).toBe('completed');
    expect(officialSnap.draftState?.selectedAnswers).toEqual(answer1.selectedAnswers);

    const sequences = [
      { selected: { root_cause: 'opt_b', remediation: ['opt_b', 'opt_c'] }, tSave: ts(5), tDone: ts(6) },
      { selected: { root_cause: 'opt_c', remediation: ['opt_a', 'opt_c'] }, tSave: ts(10), tDone: ts(11) },
      { selected: { root_cause: 'opt_d', remediation: ['opt_b', 'opt_d'] }, tSave: ts(15), tDone: ts(16) },
    ];

    for (const seq of sequences) {
      const inProgressDraft: SavedInvestigationDraft = {
        answer: 'Replay save',
        answerFormat: 'selection',
        selectedAnswers: seq.selected,
        notes: 'In progress replay',
        bookmarkedEvidenceIds: ['ev-1'],
        markedLines: {},
        updatedAt: seq.tSave,
      };
      saveLocalDynamicDraft(null, challenge.challengeId!, inProgressDraft, { isReplay: true });
      updateGuestChallengeDraft(challenge.challengeId!, inProgressDraft);
      expect(listLocalDynamicReplayDraftIds(null).has(challenge.challengeId!)).toBe(true);
      expect(queryGuestChallengeLibrary({}).items[0]?.hasInProgressReplayDraft).toBe(true);

      const completedDraft: SavedInvestigationDraft = {
        ...inProgressDraft,
        completed: true,
        updatedAt: seq.tDone,
      };
      updateGuestChallengeDraft(challenge.challengeId!, completedDraft);
      saveLocalDynamicDraft(null, challenge.challengeId!, completedDraft, { isReplay: true });
      expect(listLocalDynamicReplayDraftIds(null).has(challenge.challengeId!)).toBe(false);
      expect(queryGuestChallengeLibrary({}).items[0]?.hasInProgressReplayDraft).toBe(false);

      const rec = getGuestChallengeRecord(challenge.challengeId!)!;
      expect(rec.draftState?.selectedAnswers).toEqual(seq.selected);
      expect('replayDraftState' in rec).toBe(false);
      expect(rec.bestScore).toBe(officialSnap.bestScore);
      expect(rec.solved).toBe(officialSnap.solved);
      expect(rec.gaveUp).toBe(officialSnap.gaveUp);
      expect(rec.completedAt).toBe(officialSnap.completedAt);

      const effective = pickNewerSavedInvestigationDraft(
        rec.draftState,
        loadLocalDynamicDraft(null, challenge.challengeId!)
      );
      expect(effective?.selectedAnswers).toEqual(seq.selected);
    }

    // Older write must not overwrite Answer 4
    updateGuestChallengeDraft(challenge.challengeId!, {
      answer: 'Stale replay',
      answerFormat: 'selection',
      selectedAnswers: sequences[0].selected,
      notes: 'Stale',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: ts(5),
    });
    expect(getGuestChallengeRecord(challenge.challengeId!)?.draftState?.selectedAnswers).toEqual(
      sequences[2].selected
    );

    // Legacy localStorage record with newer replayDraftState seamlessly migrates into single draftState on read
    const storageKey = 'breachroom_guest_challenge_library_v1';
    const raw = JSON.parse(window.localStorage.getItem(storageKey) || '[]') as Array<
      Record<string, unknown>
    >;
    raw[0].draftState = answer1;
    raw[0].replayDraftState = {
      ...answer1,
      selectedAnswers: sequences[2].selected,
      updatedAt: ts(25),
    };
    window.localStorage.setItem(storageKey, JSON.stringify(raw));
    const migrated = getGuestChallengeRecord(challenge.challengeId!)!;
    expect(migrated.draftState?.selectedAnswers).toEqual(sequences[2].selected);
    expect('replayDraftState' in migrated).toBe(false);
  });

  it('in workspace UI: Save Progress + View Solution during replay writes single draftState without overwriting official outcome', async () => {
    const replayChallenge = makeChallenge({
      sessionId: '33333333-3333-4333-8333-333333333333',
      isReplay: true,
      unrankedPractice: true,
    });
    giveUpMock.mockResolvedValueOnce(
      makeEval(replayChallenge.sessionId, { isReplay: true, unrankedPractice: true })
    );

    const { container } = render(
      <Harness
        initialDraft={{
          ...INITIAL_DYNAMIC_DRAFT,
          challenge: replayChallenge,
          answerFormat: 'selection',
          selectedAnswers: {},
          optionOrderByField: {},
        }}
      />
    );

    // Select Answer 2 (single-select + multi-select)
    const rootOptB = container.querySelector(
      '#dynamic-field-root_cause input[value="opt_b"]'
    ) as HTMLInputElement;
    const remOptB = container.querySelector(
      '#dynamic-field-remediation input[value="opt_b"]'
    ) as HTMLInputElement;
    const remOptC = container.querySelector(
      '#dynamic-field-remediation input[value="opt_c"]'
    ) as HTMLInputElement;
    fireEvent.click(rootOptB);
    fireEvent.click(remOptB);
    fireEvent.click(remOptC);

    // Click Save Progress
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock.mock.calls[0]?.[2]?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
      remediation: ['opt_b', 'opt_c'],
    });
    await waitFor(() => {
      expect(saveDraftServerMock).toHaveBeenCalledTimes(1);
    });
    expect(saveDraftServerMock.mock.calls[0]?.[5]).toBeUndefined();

    // Click View Solution
    fireEvent.click(screen.getByRole('button', { name: /^View Solution$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & View Solution/i }));

    await waitFor(() => {
      expect(giveUpMock).toHaveBeenCalledTimes(1);
    });
    expect(giveUpMock.mock.calls[0]?.[2]?.draftState?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
      remediation: ['opt_b', 'opt_c'],
    });
    expect(giveUpMock.mock.calls[0]?.[2]?.draftState?.completed).toBe(true);

    // Must save completed single draftState and NEVER call saveChallengeToFirestore (which holds official outcome)
    await waitFor(() => {
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(2);
    });
    expect(updateDraftFirestoreMock.mock.calls[1]?.[2]?.completed).toBe(true);
    expect(updateDraftFirestoreMock.mock.calls[1]?.[2]?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
      remediation: ['opt_b', 'opt_c'],
    });
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();
  });

  it('allows single draftState and hasDraft updates on completed savedChallenges in firestore.rules while locking official fields', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    const completedBlockMatch = rules.match(
      /Terminal-state-locked metadata updates[\s\S]*?affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/
    );
    expect(completedBlockMatch).toBeTruthy();
    const allowedKeys = completedBlockMatch![1];
    expect(allowedKeys).toContain("'draftState'");
    expect(allowedKeys).toContain("'hasDraft'");
    expect(allowedKeys).not.toContain("'replayDraftState'");
    expect(allowedKeys).not.toContain("'status'");
    expect(allowedKeys).not.toContain("'solved'");
    expect(allowedKeys).not.toContain("'gaveUp'");
    expect(allowedKeys).not.toContain("'completedAt'");
    expect(allowedKeys).not.toContain("'lastSubmittedAnswer'");
  });

  it('from Library UI: Review shows latest draftState, Fresh Replay clears single draftState (preserving optionOrderByField), and Resume Replay restores unfinished draftState', async () => {
    const baseMs = Date.now() - 20_000;
    const t1 = new Date(baseMs + 1000).toISOString();
    const t2 = new Date(baseMs + 5000).toISOString();
    const t3 = new Date(baseMs + 10000).toISOString();
    const baseChallenge = makeChallenge();
    const summaryBase = {
      challengeId: baseChallenge.challengeId!,
      incidentId: baseChallenge.incidentId!,
      title: baseChallenge.title,
      domain: baseChallenge.domain,
      difficulty: baseChallenge.difficulty,
      severity: 'High' as const,
      environment: baseChallenge.environment!,
      maxScore: 1000,
      source: 'live_generated' as const,
      version: 1,
      generatedAt: t1,
      status: 'completed' as const,
      solved: false,
      gaveUp: true,
      solutionUnlocked: true,
      bestScore: 0,
      bestScorePercent: 0,
      attemptsCount: 1,
      maxAttempts: 3,
      replayCount: 2,
      hintsRevealed: 0,
      favorite: false,
      lastPlayedAt: t2,
      completedAt: t1,
      hasDraft: true,
      hasInProgressReplayDraft: true,
    };

    const preservedOrder = {
      root_cause: ['opt_b', 'opt_a', 'opt_c', 'opt_d'],
    };
    const answer2CompletedDraft: SavedInvestigationDraft = {
      answer: 'Answer 2',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_b', remediation: ['opt_b', 'opt_c'] },
      optionOrderByField: preservedOrder,
      notes: 'Replay 1 note',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: {},
      completed: true,
      updatedAt: t2,
    };
    const answer3InProgressDraft: SavedInvestigationDraft = {
      answer: 'Answer 3',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_a', 'opt_c'] },
      optionOrderByField: preservedOrder,
      notes: 'Replay 2 in progress',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: t3,
    };

    fetchSavedChallengeLibraryMock.mockResolvedValue({
      items: [{ ...summaryBase, hasInProgressReplayDraft: false }],
      totalFiltered: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 50 },
    });

    reviewSavedChallengeMock.mockResolvedValueOnce({
      challenge: baseChallenge,
      entry: { ...summaryBase, hasInProgressReplayDraft: false },
      draftState: answer2CompletedDraft,
      latestEvaluation: makeEval(baseChallenge.sessionId),
      lastSubmittedAnswer: 'Answer 1',
      attemptHistory: [],
      solutionBreakdown: makeEval(baseChallenge.sessionId).solutionBreakdown,
    });

    replaySavedChallengeMock
      .mockResolvedValueOnce({
        challenge: makeChallenge({
          sessionId: '44444444-4444-4444-8444-444444444444',
          isReplay: true,
          unrankedPractice: true,
        }),
        entry: { ...summaryBase, replayCount: 3 },
        draftState: answer2CompletedDraft,
      })
      .mockResolvedValueOnce({
        challenge: makeChallenge({
          sessionId: '55555555-5555-4555-8555-555555555555',
          isReplay: true,
          unrankedPractice: true,
        }),
        entry: { ...summaryBase, replayCount: 4 },
        draftState: answer3InProgressDraft,
      });

    const { container } = render(
      <Harness initialDraft={{ ...INITIAL_DYNAMIC_DRAFT, challenge: null }} />
    );

    // Open Challenge Library
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));

    // 1. Click Review -> must scroll to top and show latest draftState Answer 2 (opt_b + opt_b, opt_c)
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
      await waitFor(() => {
        const rootOptB = container.querySelector(
          '#dynamic-field-root_cause input[value="opt_b"]'
        ) as HTMLInputElement | null;
        expect(rootOptB?.checked).toBe(true);
      });
      expect(scrollToSpy).toHaveBeenCalledWith(
        expect.objectContaining({ top: 0 })
      );
    } finally {
      scrollToSpy.mockRestore();
    }
    expect(
      (container.querySelector('#dynamic-field-root_cause input[value="opt_a"]') as HTMLInputElement)
        .checked
    ).toBe(false);
    expect(
      (
        container.querySelector(
          '#dynamic-field-remediation input[value="opt_b"]'
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (
        container.querySelector(
          '#dynamic-field-remediation input[value="opt_c"]'
        ) as HTMLInputElement
      ).checked
    ).toBe(true);

    // 2. Return to Library and click fresh Replay -> starts EMPTY AND clears single draftState while preserving optionOrderByField
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    fireEvent.click(
      await screen.findByRole('button', { name: /More actions for TACACS\+ Fallback Replay Scenario/i })
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: /Replay Challenge/i }));
    await waitFor(() => {
      const rootInputs = Array.from(
        container.querySelectorAll('#dynamic-field-root_cause input[type="radio"]')
      ) as HTMLInputElement[];
      expect(rootInputs.length).toBeGreaterThan(0);
      expect(rootInputs.every((el) => !el.checked)).toBe(true);
    });
    await waitFor(() => {
      expect(saveDraftServerMock).toHaveBeenCalledTimes(1);
      expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(saveDraftServerMock.mock.calls[0]?.[1]?.selectedAnswers).toEqual({});
    expect(saveDraftServerMock.mock.calls[0]?.[1]?.optionOrderByField).toEqual(preservedOrder);
    expect(updateDraftFirestoreMock.mock.calls[0]?.[2]?.selectedAnswers).toEqual({});
    expect(updateDraftFirestoreMock.mock.calls[0]?.[2]?.optionOrderByField).toEqual(preservedOrder);
    const remInputsAfterFresh = Array.from(
      container.querySelectorAll('#dynamic-field-remediation input[type="checkbox"]')
    ) as HTMLInputElement[];
    expect(remInputsAfterFresh.every((el) => !el.checked)).toBe(true);

    // 3. Return to Library and click Resume Replay -> restores in-progress single draftState Answer 3 (opt_c + opt_a, opt_c)
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    // Restore summary flag to simulate an in-progress draft saved elsewhere
    fetchSavedChallengeLibraryMock.mockResolvedValue({
      items: [summaryBase],
      totalFiltered: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 50 },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Refresh/i }));
    const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
    expect(screen.queryByRole('button', { name: /^Review$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resume Replay$/i })).not.toBeInTheDocument();
    fireEvent.click(resumeBtn);
    await waitFor(() => {
      const rootOptC = container.querySelector(
        '#dynamic-field-root_cause input[value="opt_c"]'
      ) as HTMLInputElement | null;
      expect(rootOptC?.checked).toBe(true);
    });
    expect(
      (
        container.querySelector(
          '#dynamic-field-remediation input[value="opt_a"]'
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (
        container.querySelector(
          '#dynamic-field-remediation input[value="opt_c"]'
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
  });
});
