// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import type { DynamicSessionDraft, StructuredReportDraft } from '../src/types/game';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
} from './helpers/dynamicSelectionFixture';

const EMPTY_STRUCTURED_REPORT: StructuredReportDraft = {
  rootCause: '',
  supportingEvidence: '',
  impactAssessment: '',
  containment: '',
  remediation: '',
  verification: '',
};

const stableGetFreshToken = async () => 'mock-id-token';
const mockUser = {
  uid: 'uid-ui-recovery',
  email: 'analyst@example.com',
  displayName: 'Analyst',
  emailVerified: true,
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    getFreshToken: stableGetFreshToken,
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../src/utils/firestoreSync', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/firestoreSync')>(
    '../src/utils/firestoreSync'
  );
  return {
    ...actual,
    loadAllSavedChallengesWithTombstonesFromFirestore: vi.fn(async () => ({
      records: [],
      tombstones: new Set<string>(),
    })),
    loadEncounterHistoryFromFirestore: vi.fn(async () => []),
    saveChallengeToFirestore: vi.fn(async () => {}),
    updateSavedChallengeDraftInFirestore: vi.fn(async () => {}),
    updateSavedChallengeHintsInFirestore: vi.fn(async () => {}),
    getSavedChallengeHydrationFromFirestore: vi.fn(async () => null),
    backfillSavedChallengeSealsInFirestore: vi.fn(async () => {}),
  };
});

const CHALLENGE_ID = '55555555-5555-4555-8555-555555555555';
const FRESH_SESSION_ID = '66666666-6666-4666-8666-666666666666';
const STALE_UUID_SESSION_ID = '77777777-7777-4777-8777-777777777777';

function makeInitialDraft(sessionId: string, overrides: Partial<DynamicSessionDraft> = {}): DynamicSessionDraft {
  return {
    difficulty: 'Medium',
    selectedDomain: 'Cloud Security',
    challenge: {
      sessionId,
      challengeId: CHALLENGE_ID,
      incidentId: 'INC-UI-REC-01',
      environment: 'Cloud Production VPC',
      severity: 'High',
      title: 'IAM Role Assumption Abuse via SSRF',
      domain: 'Cloud Security',
      difficulty: 'Medium',
      briefing: 'Suspicious metadata service calls observed from web tier.',
      objective: 'Identify the compromised IAM role and containment actions.',
      evidence: [
        {
          id: 'ev-cloudtrail',
          label: 'CloudTrail Log',
          category: 'Audit Log',
          content: 'AssumeRole caller=web-app-role target=admin-backup-role',
        },
      ],
      hintsTotal: 3,
      hintsRevealed: 1,
      revealedHints: ['Check CloudTrail for unexpected AssumeRole calls.'],
      hintPenaltyPerHint: 75,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      maxScore: 1000,
      attemptsUsed: 0,
      maxAttempts: 3,
      attemptsRemaining: 3,
      servedFromFallbackPool: false,
      savedToLibrary: true,
      sealedScenario: 'brs1.mock.sealed.payload',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    },
    answer: 'Root Cause: SSRF exposed IMDS credentials.',
    answerFormat: 'selection',
    selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
    structuredReport: {
      ...EMPTY_STRUCTURED_REPORT,
      rootCause: 'SSRF on web tier leaked IMDSv1 role credentials.',
      containment: 'Enforce IMDSv2 and revoke active STS sessions.',
    },
    notes: 'Preserved analyst notes',
    bookmarkedEvidenceIds: ['ev-cloudtrail'],
    markedLines: { 'ev-cloudtrail': [1] },
    evaluation: null,
    isReviewMode: false,
    reviewEntry: null,
    attemptHistory: [],
    ...overrides,
  };
}

function StatefulWorkspaceHarness({
  initialDraft,
  onDraftChange,
}: {
  initialDraft: DynamicSessionDraft;
  onDraftChange?: (draft: DynamicSessionDraft) => void;
}) {
  const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
  onDraftChange?.(draft);
  return (
    <DynamicChallengeWorkspace
      draft={draft}
      onDraftChange={setDraft}
      onBackHome={() => {}}
      onRequestSignIn={() => {}}
    />
  );
}

describe('DynamicChallengeWorkspace automatic session recovery UX', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('proactively restores a valid UUID session when an unfinished saved challenge opens with a synthetic fs- sessionId while preserving notes, answer, hints, and evidence', async () => {
    let latestDraft = makeInitialDraft(`fs-${CHALLENGE_ID}`);
    const resumeCalls: string[] = [];
    const submitUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 1,
            monthlyLimit: 40,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${CHALLENGE_ID}/resume`)) {
        resumeCalls.push(url);
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (!body.sealedScenario) {
          return new Response(JSON.stringify({ error: 'Saved challenge not found.' }), {
            status: 404,
          });
        }
        return new Response(
          JSON.stringify({
            challenge: {
              ...latestDraft.challenge,
              sessionId: FRESH_SESSION_ID,
            },
            draftState: null,
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: {
              challengeId: CHALLENGE_ID,
              incidentId: 'INC-UI-REC-01',
              title: latestDraft.challenge!.title,
              domain: 'Cloud Security',
              difficulty: 'Medium',
              severity: 'High',
              environment: 'Cloud Production VPC',
              maxScore: 1000,
              source: 'live_generated',
              version: 1,
              generatedAt: new Date().toISOString(),
              status: 'unfinished',
              solved: false,
              gaveUp: false,
              solutionUnlocked: false,
              bestScore: 0,
              bestScorePercent: 0,
              attemptsCount: 0,
              maxAttempts: 3,
              replayCount: 0,
              hintsRevealed: 1,
              favorite: false,
              lastPlayedAt: new Date().toISOString(),
              completedAt: null,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/submit')) {
        submitUrls.push(url);
        return new Response(
          JSON.stringify({
            sessionId: FRESH_SESSION_ID,
            resultStatus: 'correct',
            correct: true,
            scorePercent: 92,
            score: 845,
            pointsAwarded: 845,
            maxScore: 1000,
            hintsUsed: 1,
            hintPenalty: 75,
            feedback: 'Solid root-cause and IMDSv2 containment.',
            whatYouGotRight: ['Identified SSRF to IMDSv1'],
            whatYouMissed: [],
            recommendedNextSteps: [],
            attemptsUsed: 1,
            maxAttempts: 3,
            attemptsRemaining: 2,
            canRetry: false,
            completed: true,
            gaveUp: false,
            alreadySubmitted: false,
            solutionBreakdown: {
              correctSolution: 'Enforce IMDSv2 and revoke temporary credentials.',
              stepByStepExplanation: ['Step 1'],
              keyEvidence: ['CloudTrail Log'],
              cybersecurityConcepts: ['IMDSv2'],
              defensiveRecommendations: ['Require IMDSv2'],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [], summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 } }), { status: 200 });
    });

    render(
      <StatefulWorkspaceHarness
        initialDraft={latestDraft}
        onDraftChange={(next) => {
          latestDraft = next;
        }}
      />
    );

    // Proactive recovery replaces synthetic fs- sessionId with server UUID without losing user state
    await waitFor(() => {
      expect(latestDraft.challenge?.sessionId).toBe(FRESH_SESSION_ID);
    });
    expect(resumeCalls.length).toBeGreaterThanOrEqual(2); // 404 -> sealed rehydration
    expect(latestDraft.notes).toBe('Preserved analyst notes');
    expect(latestDraft.bookmarkedEvidenceIds).toEqual(['ev-cloudtrail']);
    expect(latestDraft.challenge?.hintsRevealed).toBe(1);
    expect(latestDraft.selectedAnswers?.root_cause).toBe('opt_a');

    // Submit uses the recovered server UUID directly
    const submitBtn = screen.getByRole('button', { name: /submit/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(submitUrls).toEqual([`/api/dynamic-challenges/${FRESH_SESSION_ID}/submit`]);
    });
    await waitFor(() => {
      expect(latestDraft.evaluation?.correct).toBe(true);
    });
  });

  it('recovers automatically on HTTP 400 invalid_session_id with a single retry preserving X-Idempotency-Key, and does NOT retry unrelated HTTP 400 errors', async () => {
    let latestDraft = makeInitialDraft(STALE_UUID_SESSION_ID);
    const submitCalls: Array<{ url: string; idemKey: string | null }> = [];
    let failWithUnrelated400 = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 1,
            monthlyLimit: 40,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${CHALLENGE_ID}/resume`)) {
        return new Response(
          JSON.stringify({
            challenge: {
              ...latestDraft.challenge,
              sessionId: FRESH_SESSION_ID,
            },
            draftState: null,
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: {
              challengeId: CHALLENGE_ID,
              incidentId: 'INC-UI-REC-01',
              title: latestDraft.challenge!.title,
              domain: 'Cloud Security',
              difficulty: 'Medium',
              severity: 'High',
              environment: 'Cloud Production VPC',
              maxScore: 1000,
              source: 'live_generated',
              version: 1,
              generatedAt: new Date().toISOString(),
              status: 'unfinished',
              solved: false,
              gaveUp: false,
              solutionUnlocked: false,
              bestScore: 0,
              bestScorePercent: 0,
              attemptsCount: 0,
              maxAttempts: 3,
              replayCount: 0,
              hintsRevealed: 1,
              favorite: false,
              lastPlayedAt: new Date().toISOString(),
              completedAt: null,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/submit')) {
        const headers = new Headers(init?.headers);
        submitCalls.push({ url, idemKey: headers.get('X-Idempotency-Key') });
        if (failWithUnrelated400) {
          return new Response(
            JSON.stringify({ error: 'Answer cannot be empty.' }),
            { status: 400 }
          );
        }
        if (url.includes(STALE_UUID_SESSION_ID)) {
          return new Response(
            JSON.stringify({
              error: 'Invalid challenge session ID format.',
              errorCode: 'invalid_session_id',
              recoverableSession: true,
              attemptConsumed: false,
              answerPreserved: true,
            }),
            { status: 400 }
          );
        }
        return new Response(
          JSON.stringify({
            sessionId: FRESH_SESSION_ID,
            resultStatus: 'partially_correct',
            correct: false,
            scorePercent: 60,
            score: 525,
            pointsAwarded: 525,
            maxScore: 1000,
            hintsUsed: 1,
            hintPenalty: 75,
            feedback: 'Add verification steps.',
            whatYouGotRight: ['Root cause'],
            whatYouMissed: ['Verification'],
            recommendedNextSteps: ['Describe verification'],
            attemptsUsed: 1,
            maxAttempts: 3,
            attemptsRemaining: 2,
            canRetry: true,
            completed: false,
            gaveUp: false,
            alreadySubmitted: false,
            solutionBreakdown: null,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [], summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 } }), { status: 200 });
    });

    render(
      <StatefulWorkspaceHarness
        initialDraft={latestDraft}
        onDraftChange={(next) => {
          latestDraft = next;
        }}
      />
    );

    // 1. Trigger submit -> receives 400 invalid_session_id -> recovers -> retries ONCE with SAME idempotency key
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));

    await waitFor(() => {
      expect(submitCalls).toHaveLength(2);
    });
    expect(submitCalls[0].url).toContain(STALE_UUID_SESSION_ID);
    expect(submitCalls[1].url).toContain(FRESH_SESSION_ID);
    expect(submitCalls[0].idemKey).toBeTruthy();
    expect(submitCalls[1].idemKey).toBe(submitCalls[0].idemKey);
    await waitFor(() => {
      expect(latestDraft.challenge?.sessionId).toBe(FRESH_SESSION_ID);
      expect(latestDraft.evaluation?.attemptsUsed).toBe(1);
    });

    // 2. Unrelated HTTP 400 must NOT trigger recovery or retry
    failWithUnrelated400 = true;
    const countBefore = submitCalls.length;
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => {
      expect(screen.getByText(/Answer cannot be empty/i)).toBeInTheDocument();
    });
    expect(submitCalls.length).toBe(countBefore + 1);
  });

  it('applies identical automatic recovery on Hint reveal and Solution Reveal (give-up) when session is invalid or expired', async () => {
    let latestDraft = makeInitialDraft(STALE_UUID_SESSION_ID);
    const hintUrls: string[] = [];
    const giveUpUrls: string[] = [];
    let currentRecoveredSession = FRESH_SESSION_ID;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 1,
            monthlyLimit: 40,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${CHALLENGE_ID}/resume`)) {
        return new Response(
          JSON.stringify({
            challenge: {
              ...latestDraft.challenge,
              sessionId: currentRecoveredSession,
            },
            draftState: null,
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: {
              challengeId: CHALLENGE_ID,
              incidentId: 'INC-UI-REC-01',
              title: latestDraft.challenge!.title,
              domain: 'Cloud Security',
              difficulty: 'Medium',
              severity: 'High',
              environment: 'Cloud Production VPC',
              maxScore: 1000,
              source: 'live_generated',
              version: 1,
              generatedAt: new Date().toISOString(),
              status: 'unfinished',
              solved: false,
              gaveUp: false,
              solutionUnlocked: false,
              bestScore: 0,
              bestScorePercent: 0,
              attemptsCount: 0,
              maxAttempts: 3,
              replayCount: 0,
              hintsRevealed: latestDraft.challenge!.hintsRevealed,
              favorite: false,
              lastPlayedAt: new Date().toISOString(),
              completedAt: null,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/hints')) {
        hintUrls.push(url);
        if (url.includes(STALE_UUID_SESSION_ID)) {
          return new Response(
            JSON.stringify({
              error: 'Invalid challenge session ID format.',
              errorCode: 'invalid_session_id',
              recoverableSession: true,
              attemptConsumed: false,
              answerPreserved: true,
            }),
            { status: 400 }
          );
        }
        return new Response(
          JSON.stringify({
            sessionId: FRESH_SESSION_ID,
            hintsTotal: 3,
            hintsRevealed: 2,
            revealedHints: [
              'Check CloudTrail for unexpected AssumeRole calls.',
              'Inspect IMDSv1 access logs on the web tier.',
            ],
            hintPenalty: 150,
            locked: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/give-up')) {
        giveUpUrls.push(url);
        if (url.includes(FRESH_SESSION_ID)) {
          currentRecoveredSession = '88888888-8888-4888-8888-888888888888';
          return new Response(
            JSON.stringify({
              error: 'Your security session timed out.',
              errorCode: 'session_expired',
              recoverableSession: true,
              attemptConsumed: false,
              answerPreserved: true,
            }),
            { status: 410 }
          );
        }
        return new Response(
          JSON.stringify({
            sessionId: currentRecoveredSession,
            resultStatus: 'incorrect',
            correct: false,
            scorePercent: 0,
            score: 0,
            pointsAwarded: 0,
            maxScore: 1000,
            hintsUsed: 2,
            hintPenalty: 150,
            feedback: 'Solution unlocked.',
            whatYouGotRight: [],
            whatYouMissed: [],
            recommendedNextSteps: [],
            attemptsUsed: 0,
            maxAttempts: 3,
            attemptsRemaining: 0,
            canRetry: false,
            completed: true,
            gaveUp: true,
            alreadySubmitted: false,
            solutionBreakdown: {
              correctSolution: 'Enforce IMDSv2 and revoke active STS tokens.',
              stepByStepExplanation: ['Step 1'],
              keyEvidence: ['CloudTrail Log'],
              cybersecurityConcepts: ['IMDSv2'],
              defensiveRecommendations: ['Require IMDSv2'],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          items: [],
          summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
        }),
        { status: 200 }
      );
    });

    render(
      <StatefulWorkspaceHarness
        initialDraft={latestDraft}
        onDraftChange={(next) => {
          latestDraft = next;
        }}
      />
    );

    // 1. Open Hint panel and reveal next hint -> recovers from 400 invalid_session_id and succeeds
    const hintButton = screen.getByRole('button', { name: /Hint \(1\/3\)/i });
    fireEvent.click(hintButton);
    const revealNextBtn = await screen.findByRole('button', { name: /Reveal Next Hint/i });
    fireEvent.click(revealNextBtn);

    await waitFor(() => {
      expect(hintUrls).toEqual([
        `/api/dynamic-challenges/${STALE_UUID_SESSION_ID}/hints`,
        `/api/dynamic-challenges/${FRESH_SESSION_ID}/hints`,
      ]);
    });
    await waitFor(() => {
      expect(latestDraft.challenge?.hintsRevealed).toBe(2);
      expect(latestDraft.challenge?.sessionId).toBe(FRESH_SESSION_ID);
    });

    // 2. Give up / Reveal Solution -> recovers from 410 session_expired and unlocks solution debrief
    const viewSolutionBtn = screen.getByRole('button', { name: /^View Solution$/i });
    fireEvent.click(viewSolutionBtn);
    const confirmBtn = await screen.findByRole('button', { name: /Confirm & View Solution/i });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(giveUpUrls).toEqual([
        `/api/dynamic-challenges/${FRESH_SESSION_ID}/give-up`,
        `/api/dynamic-challenges/88888888-8888-4888-8888-888888888888/give-up`,
      ]);
    });
    await waitFor(() => {
      expect(latestDraft.evaluation?.gaveUp).toBe(true);
      expect(latestDraft.evaluation?.solutionBreakdown?.correctSolution).toContain('IMDSv2');
    });
  });
});
