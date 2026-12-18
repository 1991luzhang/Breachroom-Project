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
import {
  getGuestChallengeRecord,
  listLocalDynamicReplayDraftIds,
  loadLocalDynamicDraft,
  pickNewerInvestigationDraft,
  pickNewerSavedInvestigationDraft,
  queryGuestChallengeLibrary,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
  saveLocalDynamicDraft,
  updateGuestChallengeDraft,
  updateGuestChallengeReplayDraft,
} from '../src/utils/guestChallengeLibrary';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
  SavedInvestigationDraft,
} from '../src/types/game';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';

const giveUpMock = vi.fn();
const saveDraftServerMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const updateReplayDraftFirestoreMock = vi.fn();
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
    updateSavedChallengeReplayDraftInFirestore: (...args: unknown[]) =>
      updateReplayDraftFirestoreMock(...args),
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

describe('Dynamic Challenge replay answer persistence', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    activeMockUser = mockUser;
    giveUpMock.mockReset();
    saveDraftServerMock.mockReset();
    updateDraftFirestoreMock.mockReset();
    updateReplayDraftFirestoreMock.mockReset();
    saveChallengeFirestoreMock.mockReset();
    replaySavedChallengeMock.mockReset();
    reviewSavedChallengeMock.mockReset();
    fetchSavedChallengeLibraryMock.mockReset();
    recordSavedChallengeReplayInFirestoreMock.mockReset();

    saveDraftServerMock.mockResolvedValue({ ok: true, updatedAt: new Date().toISOString() });
    updateDraftFirestoreMock.mockResolvedValue(undefined);
    updateReplayDraftFirestoreMock.mockResolvedValue(undefined);
    saveChallengeFirestoreMock.mockResolvedValue(undefined);
    recordSavedChallengeReplayInFirestoreMock.mockResolvedValue(undefined);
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

  it('persists replay answers separately across 3 consecutive replays for registered users (server API, single & multi-select, logout/login & stale-write protection)', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-replay-api-'));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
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

    // Generate challenge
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
    expect(officialReview.body.entry.hasInProgressReplayDraft).toBe(false);

    // 3 consecutive replays (Answer 2 -> Answer 3 -> Answer 4)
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
        saveProgress: false, // View Solution directly without Save Progress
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
      const replaySessionId = replayStart.body.challenge.sessionId as string;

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
            isReplay: true,
            updatedAt: rp.saveTs,
          });
        expect(saveRes.status).toBe(200);

        const midReview = await request(app)
          .get(`/api/dynamic-challenges/library/${challengeId}/review`)
          .set('Authorization', 'Bearer valid-token');
        expect(midReview.body.entry.hasInProgressReplayDraft).toBe(true);
        expect(midReview.body.replayDraftState.selectedAnswers).toEqual(rp.selected);
        expect(midReview.body.draftState.selectedAnswers).toEqual(answer1);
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
            updatedAt: rp.giveUpTs,
          },
        });
      expect(rpGiveUp.status).toBe(200);

      // Verify review returns the newest replay answers and never mutates official attempt fields
      const afterReview = await request(app)
        .get(`/api/dynamic-challenges/library/${challengeId}/review`)
        .set('Authorization', 'Bearer valid-token');
      expect(afterReview.status).toBe(200);
      expect(afterReview.body.draftState.selectedAnswers).toEqual(answer1);
      expect(afterReview.body.draftState.notes).toBe('Official note 1');
      expect(afterReview.body.replayDraftState.selectedAnswers).toEqual(rp.selected);
      expect(afterReview.body.replayDraftState.notes).toBe(rp.note);
      expect(afterReview.body.replayDraftState.completed).toBe(true);
      expect(afterReview.body.entry.hasInProgressReplayDraft).toBe(false);
      expect(afterReview.body.entry.status).toBe('completed');
      expect(afterReview.body.entry.solved).toBe(false);
      expect(afterReview.body.entry.gaveUp).toBe(true);
      expect(afterReview.body.entry.bestScore).toBe(officialBestScore);
      expect(afterReview.body.entry.completedAt).toBe(officialCompletedAt);

      const effectiveReviewed = pickNewerInvestigationDraft(
        afterReview.body.draftState,
        afterReview.body.replayDraftState
      );
      expect(effectiveReviewed?.selectedAnswers).toEqual(rp.selected);
    }

    // Delayed stale replay write (from Replay 1) must NOT overwrite Answer 4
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
        isReplay: true,
        updatedAt: ts(10),
      });
    expect(staleRes.status).toBe(200);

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
    expect(postLoginReview.body.draftState.selectedAnswers).toEqual(answer1);
    expect(postLoginReview.body.replayDraftState.selectedAnswers).toEqual(replays[2].selected);
    expect(postLoginReview.body.replayDraftState.notes).toBe('Replay 3 note');
    expect(postLoginReview.body.entry.hasInProgressReplayDraft).toBe(false);
    expect(postLoginReview.body.entry.bestScore).toBe(officialBestScore);
    expect(postLoginReview.body.entry.completedAt).toBe(officialCompletedAt);
  });

  it('preserves guest replay answers separately across 3 consecutive replays and excludes completed replays from Resume Replay ids', () => {
    const challenge = makeChallenge({ challengeId: 'guest-replay-1', sessionId: 'guest-sess-1' });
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
      updateGuestChallengeReplayDraft(challenge.challengeId!, inProgressDraft);
      expect(listLocalDynamicReplayDraftIds(null).has(challenge.challengeId!)).toBe(true);
      expect(queryGuestChallengeLibrary({}).items[0]?.hasInProgressReplayDraft).toBe(true);

      const completedReplayDraft: SavedInvestigationDraft = {
        ...inProgressDraft,
        completed: true,
        updatedAt: seq.tDone,
      };
      updateGuestChallengeReplayDraft(challenge.challengeId!, completedReplayDraft);
      saveLocalDynamicDraft(null, challenge.challengeId!, completedReplayDraft, { isReplay: true });
      expect(listLocalDynamicReplayDraftIds(null).has(challenge.challengeId!)).toBe(false);
      expect(queryGuestChallengeLibrary({}).items[0]?.hasInProgressReplayDraft).toBe(false);

      const rec = getGuestChallengeRecord(challenge.challengeId!)!;
      expect(rec.draftState?.selectedAnswers).toEqual(answer1.selectedAnswers);
      expect(rec.bestScore).toBe(officialSnap.bestScore);
      expect(rec.solved).toBe(officialSnap.solved);
      expect(rec.gaveUp).toBe(officialSnap.gaveUp);
      expect(rec.completedAt).toBe(officialSnap.completedAt);

      const effective = pickNewerSavedInvestigationDraft(
        pickNewerInvestigationDraft(rec.draftState, rec.replayDraftState),
        loadLocalDynamicDraft(null, challenge.challengeId!),
        { allowReplayDraft: true }
      );
      expect(effective?.selectedAnswers).toEqual(seq.selected);
    }

    // Older replay write must not overwrite Answer 4
    updateGuestChallengeReplayDraft(challenge.challengeId!, {
      answer: 'Stale replay',
      answerFormat: 'selection',
      selectedAnswers: sequences[0].selected,
      notes: 'Stale',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: ts(5),
    });
    expect(getGuestChallengeRecord(challenge.challengeId!)?.replayDraftState?.selectedAnswers).toEqual(
      sequences[2].selected
    );
  });

  it('in workspace UI: Save Progress + View Solution during replay saves replayDraftState without overwriting official draftState or stats', async () => {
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
      expect(updateReplayDraftFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(updateDraftFirestoreMock).not.toHaveBeenCalled();
    expect(updateReplayDraftFirestoreMock.mock.calls[0]?.[2]?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
      remediation: ['opt_b', 'opt_c'],
    });
    await waitFor(() => {
      expect(saveDraftServerMock).toHaveBeenCalledTimes(1);
    });
    expect(saveDraftServerMock.mock.calls[0]?.[5]).toEqual({ isReplay: true });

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

    // Must save completed replay draft separately and NEVER call saveChallengeToFirestore (which holds official outcome)
    await waitFor(() => {
      expect(updateReplayDraftFirestoreMock).toHaveBeenCalledTimes(2);
    });
    expect(updateReplayDraftFirestoreMock.mock.calls[1]?.[2]?.completed).toBe(true);
    expect(updateReplayDraftFirestoreMock.mock.calls[1]?.[2]?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
      remediation: ['opt_b', 'opt_c'],
    });
    expect(saveChallengeFirestoreMock).not.toHaveBeenCalled();
    expect(updateDraftFirestoreMock).not.toHaveBeenCalled();
  });

  it('allows replayDraftState updates on completed savedChallenges in firestore.rules while locking official fields', () => {
    const rules = fs.readFileSync(path.resolve('firestore.rules'), 'utf8');
    expect(rules).toContain("'replayDraftState'");
    expect(rules).toMatch(/!?\('replayDraftState' in data\) \|\| data\.replayDraftState == null \|\| data\.replayDraftState is map/);
    const completedBlockMatch = rules.match(
      /Terminal-state-locked metadata updates[\s\S]*?affectedKeys\(\)\.hasOnly\(\[([\s\S]*?)\]\)/
    );
    expect(completedBlockMatch).toBeTruthy();
    const allowedKeys = completedBlockMatch![1];
    expect(allowedKeys).toContain("'replayDraftState'");
    expect(allowedKeys).not.toContain("'draftState'");
    expect(allowedKeys).not.toContain("'status'");
    expect(allowedKeys).not.toContain("'solved'");
    expect(allowedKeys).not.toContain("'gaveUp'");
    expect(allowedKeys).not.toContain("'completedAt'");
    expect(allowedKeys).not.toContain("'lastSubmittedAnswer'");
  });

  it('from Library UI: Review shows Answer 2 over Answer 1, Fresh Replay starts empty, and Resume Replay restores in-progress Answer 3', async () => {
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

    const answer1Draft: SavedInvestigationDraft = {
      answer: 'Answer 1',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_a', remediation: ['opt_a'] },
      notes: 'Official note',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: t1,
    };
    const answer2CompletedReplay: SavedInvestigationDraft = {
      answer: 'Answer 2',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_b', remediation: ['opt_b', 'opt_c'] },
      notes: 'Replay 1 note',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: {},
      completed: true,
      updatedAt: t2,
    };
    const answer3InProgressReplay: SavedInvestigationDraft = {
      answer: 'Answer 3',
      answerFormat: 'selection',
      selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_a', 'opt_c'] },
      notes: 'Replay 2 in progress',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      updatedAt: t3,
    };

    fetchSavedChallengeLibraryMock.mockResolvedValue({
      items: [summaryBase],
      totalFiltered: 1,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 50 },
    });

    reviewSavedChallengeMock.mockResolvedValueOnce({
      challenge: baseChallenge,
      entry: { ...summaryBase, hasInProgressReplayDraft: false },
      draftState: answer1Draft,
      replayDraftState: answer2CompletedReplay,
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
        replayDraftState: answer3InProgressReplay,
      })
      .mockResolvedValueOnce({
        challenge: makeChallenge({
          sessionId: '55555555-5555-4555-8555-555555555555',
          isReplay: true,
          unrankedPractice: true,
        }),
        entry: { ...summaryBase, replayCount: 4 },
        replayDraftState: answer3InProgressReplay,
      });

    const { container } = render(
      <Harness initialDraft={{ ...INITIAL_DYNAMIC_DRAFT, challenge: null }} />
    );

    // Open Challenge Library
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));

    // 1. Click Review -> must show Answer 2 (opt_b + opt_b, opt_c), NOT Answer 1 (opt_a)
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
    await waitFor(() => {
      const rootOptB = container.querySelector(
        '#dynamic-field-root_cause input[value="opt_b"]'
      ) as HTMLInputElement | null;
      expect(rootOptB?.checked).toBe(true);
    });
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

    // 2. Return to Library and click fresh Replay (inside overflow menu) -> must start EMPTY (no Answer 1, 2, or 3)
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
    const remInputsAfterFresh = Array.from(
      container.querySelectorAll('#dynamic-field-remediation input[type="checkbox"]')
    ) as HTMLInputElement[];
    expect(remInputsAfterFresh.every((el) => !el.checked)).toBe(true);

    // 3. Return to Library and click Resume Replay -> must restore in-progress Answer 3 (opt_c + opt_a, opt_c)
    fireEvent.click(screen.getByRole('button', { name: /Back to Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Resume Replay/i }));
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
