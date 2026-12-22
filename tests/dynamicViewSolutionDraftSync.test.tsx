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
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
} from '../src/types/game';
import { INITIAL_DYNAMIC_DRAFT } from '../src/components/dynamic/dynamicWorkspaceHelpers';

const giveUpMock = vi.fn();
const saveDraftServerMock = vi.fn();
const updateDraftFirestoreMock = vi.fn();
const saveChallengeFirestoreMock = vi.fn();

const mockUser = {
  uid: 'user-vs-sync',
  email: 'analyst@breachroom.local',
  emailVerified: true,
  displayName: 'Analyst',
  getIdToken: vi.fn(async () => 'valid-token'),
};

const stableGetFreshToken = vi.fn(async () => 'valid-token');
vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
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
      authenticated: true,
      tier: 'free',
      status: 'none',
      dailyUsed: 0,
      dailyLimit: 5,
      monthlyUsed: 0,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
    })),
    fetchSavedChallengeLibrary: vi.fn(async () => ({
      items: [],
      total: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      limit: 50,
    })),
    giveUpDynamicChallenge: (...args: unknown[]) => giveUpMock(...args),
    saveChallengeDraftToServer: (...args: unknown[]) => saveDraftServerMock(...args),
  };
});

import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';

function makeChallenge(
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId: '11111111-1111-4111-8111-111111111111',
    challengeId: '22222222-2222-4222-8222-222222222222',
    incidentId: 'INC-VS-1',
    environment: 'Enterprise Core Network',
    severity: 'High',
    title: 'TACACS+ Fallback Exposure',
    domain: 'AAA / Identity',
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

describe('Dynamic mode View Solution draft synchronization', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    giveUpMock.mockReset();
    saveDraftServerMock.mockReset();
    updateDraftFirestoreMock.mockReset();
    saveChallengeFirestoreMock.mockReset();
    saveDraftServerMock.mockResolvedValue({ ok: true, status: 'written', updatedAt: new Date().toISOString() });
    updateDraftFirestoreMock.mockResolvedValue({ ok: true, status: 'written', draftRevision: 1 });
    saveChallengeFirestoreMock.mockResolvedValue({ ok: true, status: 'written' });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists latest draft atomically on /give-up and ignores delayed stale PUT /draft overwrites', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-vs-draft-'));
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    await seedTestUsersEligibility(store, 'user-vs-sync');
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();

    const { app } = await createApp({
      config,
      store,
      logger,
      metrics,
      tokenVerifier: (async () => ({
        uid: 'user-vs-sync',
        email: 'analyst@breachroom.local',
        emailVerified: true,
      })) as unknown as NonNullable<Parameters<typeof createApp>[0]>['tokenVerifier'],
      gemini: {
        generateScenario: vi.fn(async () => ({
          title: 'TACACS+ Fallback Exposure',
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

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer valid-token')
      .send({ domain: 'AAA, TACACS+ and RADIUS', difficulty: 'Medium' });
    expect(gen.status).toBe(200);
    const { sessionId, challengeId } = gen.body as { sessionId: string; challengeId: string };

    const olderIso = new Date(Date.now() - 10_000).toISOString();
    const newerIso = new Date(Date.now() - 1_000).toISOString();

    // 1. Save earlier draft A (opt_c)
    const draftARes = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer valid-token')
      .send({
        answer: 'Old answer',
        answerFormat: 'selection',
        selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_c'] },
        notes: 'Old note',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: olderIso,
      });
    expect(draftARes.status).toBe(200);

    // 2. Give up / View Solution with newer draft B (opt_a + opt_a, opt_b)
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer valid-token')
      .send({
        draftState: {
          answer: 'Latest answer',
          answerFormat: 'selection',
          selectedAnswers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] },
          notes: 'Updated note',
          bookmarkedEvidenceIds: ['ev-1'],
          markedLines: {},
          updatedAt: newerIso,
        },
      });
    expect(giveUpRes.status).toBe(200);
    expect(giveUpRes.body.gaveUp).toBe(true);

    // 3. Simulate delayed out-of-order PUT /draft carrying older draft A
    const staleDraftRes = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer valid-token')
      .send({
        answer: 'Old answer',
        answerFormat: 'selection',
        selectedAnswers: { root_cause: 'opt_c', remediation: ['opt_c'] },
        notes: 'Old note',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: olderIso,
      });
    expect(staleDraftRes.status).toBe(409);
    expect(staleDraftRes.body.errorCode).toBe('draft_conflict');

    // 4. Review must return the up-to-date answers from draft B, never stale draft A
    const reviewRes = await request(app)
      .get(`/api/dynamic-challenges/library/${challengeId}/review`)
      .set('Authorization', 'Bearer valid-token');
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.draftState.selectedAnswers).toEqual({
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    });
    expect(reviewRes.body.draftState.notes).toBe('Updated note');
    expect(reviewRes.body.draftState.bookmarkedEvidenceIds).toEqual(['ev-1']);
  });

  it('sends latest selections on View Solution before debounce and blocks delayed Save Progress server writes from reverting them', async () => {
    const challenge = makeChallenge();
    let resolveDelayedFirestoreDraft!: () => void;
    updateDraftFirestoreMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDelayedFirestoreDraft = resolve;
        })
    );

    const giveUpEval: DynamicChallengeEvaluation = {
      sessionId: challenge.sessionId,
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
    };
    giveUpMock.mockResolvedValueOnce(giveUpEval);

    const { container } = render(
      <Harness
        initialDraft={{
          ...INITIAL_DYNAMIC_DRAFT,
          challenge,
          answerFormat: 'selection',
          selectedAnswers: { root_cause: 'opt_a' },
          optionOrderByField: {},
        }}
      />
    );

    // Trigger Save Progress with old answer (opt_a) whose Firestore write hangs
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    expect(updateDraftFirestoreMock).toHaveBeenCalledTimes(1);

    // Immediately change answer to opt_b and confirm View Solution
    const optB = container.querySelector(
      '#dynamic-field-root_cause input[value="opt_b"]'
    ) as HTMLInputElement;
    fireEvent.click(optB);
    expect(optB.checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /^View Solution$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & View Solution/i }));

    await waitFor(() => {
      expect(giveUpMock).toHaveBeenCalledTimes(1);
    });

    // Latest answer (opt_b) must be sent atomically with giveUpDynamicChallenge
    expect(giveUpMock.mock.calls[0]?.[2]).toMatchObject({
      draftState: {
        selectedAnswers: { root_cause: 'opt_b' },
      },
    });

    // Now the earlier Save Progress Firestore write finally resolves:
    // it must NOT call saveChallengeDraftToServer with stale opt_a!
    resolveDelayedFirestoreDraft();
    await new Promise((r) => setTimeout(r, 20));

    for (const call of saveDraftServerMock.mock.calls) {
      expect(call[1]?.selectedAnswers?.root_cause).not.toBe('opt_a');
    }

    // Firestore final save and rendered workspace both preserve opt_b
    await waitFor(() => {
      expect(saveChallengeFirestoreMock).toHaveBeenCalledTimes(1);
    });
    expect(saveChallengeFirestoreMock.mock.calls[0]?.[1]?.draftState?.selectedAnswers).toEqual({
      root_cause: 'opt_b',
    });
    expect(optB.checked).toBe(true);
  });
});
