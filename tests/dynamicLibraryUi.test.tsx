// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import type { DynamicSessionDraft } from '../src/types/game';
import * as firestoreSync from '../src/utils/firestoreSync';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const authState = {
  authReady: true,
  user: {
    uid: 'uid-lib-ui',
    email: 'analyst@example.com',
    displayName: 'Analyst',
    emailVerified: true,
  } as null | { uid: string; email: string; displayName: string; emailVerified: boolean },
  getFreshToken: async () => (authState.user ? 'mock-id-token' : null),
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

const SAMPLE_UNFINISHED_SUMMARY = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  incidentId: 'INC-LIB-101',
  title: 'BGP Route Leak on Edge Peering Router',
  domain: 'BGP & Routing Security',
  difficulty: 'Hard' as const,
  severity: 'Critical' as const,
  environment: 'ISP Edge Core',
  maxScore: 1750,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-10T12:00:00.000Z',
  status: 'unfinished' as const,
  solved: false,
  gaveUp: false,
  solutionUnlocked: false,
  bestScore: 450,
  bestScorePercent: 30,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 0,
  hintsRevealed: 1,
  favorite: true,
  lastPlayedAt: '2026-12-11T10:00:00.000Z',
  completedAt: null,
  hasDraft: true,
};

const SAMPLE_COMPLETED_SUMMARY = {
  challengeId: '22222222-2222-4222-8222-222222222222',
  incidentId: 'INC-LIB-202',
  title: 'Weak TACACS+ Fallback to Local None Authentication',
  domain: 'AAA, TACACS+ and RADIUS',
  difficulty: 'Easy' as const,
  severity: 'High' as const,
  environment: 'Campus Distribution Switch',
  maxScore: 1000,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-09T09:00:00.000Z',
  status: 'completed' as const,
  solved: true,
  gaveUp: false,
  solutionUnlocked: true,
  bestScore: 950,
  bestScorePercent: 95,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 2,
  hintsRevealed: 0,
  favorite: false,
  lastPlayedAt: '2026-12-11T08:00:00.000Z',
  completedAt: '2026-12-11T08:05:00.000Z',
  hasDraft: false,
};

function makeLibraryResponse(items = [SAMPLE_UNFINISHED_SUMMARY, SAMPLE_COMPLETED_SUMMARY]) {
  return {
    items,
    totalFiltered: items.length,
    page: 1,
    pageSize: 12,
    totalPages: 1,
    summary: {
      total: items.length,
      unfinished: items.filter((i) => i.status === 'unfinished').length,
      completed: items.filter((i) => i.status === 'completed').length,
      favorites: items.filter((i) => i.favorite).length,
      limit: 100,
    },
  };
}

describe('DynamicChallengeWorkspace — Challenge Library UI, Resume, Replay, Review & Guest Mode', () => {
  beforeEach(() => {
    window.localStorage.clear();
    authState.user = {
      uid: 'uid-lib-ui',
      email: 'analyst@example.com',
      displayName: 'Analyst',
      emailVerified: true,
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('displays Generate New Challenge & Challenge Library switcher with counts, supports Resume, Review, Replay, and inline Delete without extra generation calls', async () => {
    let libraryItems = [SAMPLE_UNFINISHED_SUMMARY, SAMPLE_COMPLETED_SUMMARY];
    const calledUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calledUrls.push(`${method} ${url}`);

      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 2,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 2,
            challengesSolved: 1,
            totalPoints: 950,
            averageScorePercent: 63,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/library') && method === 'GET' && !url.includes('/review')) {
        return new Response(JSON.stringify(makeLibraryResponse(libraryItems)), { status: 200 });
      }
      if (url.includes('/resume') && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'sess-resumed-1',
              challengeId: SAMPLE_UNFINISHED_SUMMARY.challengeId,
              incidentId: SAMPLE_UNFINISHED_SUMMARY.incidentId,
              title: SAMPLE_UNFINISHED_SUMMARY.title,
              domain: SAMPLE_UNFINISHED_SUMMARY.domain,
              difficulty: SAMPLE_UNFINISHED_SUMMARY.difficulty,
              severity: SAMPLE_UNFINISHED_SUMMARY.severity,
              briefing: 'Edge BGP peer leaked internal prefixes.',
              objective: 'Identify the missing route-map filter.',
              evidence: [
                {
                  id: 'ev-bgp-1',
                  label: 'Edge Router Config',
                  category: 'Config',
                  content: 'router bgp 65001\n neighbor 198.51.100.2 remote-as 65002',
                },
              ],
              hintsTotal: 3,
              hintsRevealed: 1,
              revealedHints: ['Inspect outbound route-map on neighbor 198.51.100.2.'],
              hintPenaltyPerHint: 75,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1750,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
              investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
            },
            draftState: {
              selectedAnswers: {
                root_cause: 'opt_b',
                remediation: ['opt_a'],
              },
              answerFormat: 'selection',
              notes: 'Restored analyst note about AS 65002',
              bookmarkedEvidenceIds: ['ev-bgp-1'],
              markedLines: { 'ev-bgp-1': [2] },
              elapsedSeconds: 125,
              playMode: 'timed',
            },
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: SAMPLE_UNFINISHED_SUMMARY,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/review') && method === 'GET') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'review-2222',
              challengeId: SAMPLE_COMPLETED_SUMMARY.challengeId,
              incidentId: SAMPLE_COMPLETED_SUMMARY.incidentId,
              title: SAMPLE_COMPLETED_SUMMARY.title,
              domain: SAMPLE_COMPLETED_SUMMARY.domain,
              difficulty: SAMPLE_COMPLETED_SUMMARY.difficulty,
              severity: SAMPLE_COMPLETED_SUMMARY.severity,
              briefing: 'AAA login fallback permitted unauthenticated console logins.',
              objective: 'Identify and remediate the AAA method list.',
              evidence: [
                {
                  id: 'ev-aaa-1',
                  label: 'Switch Running Config',
                  category: 'Config',
                  content: 'aaa authentication login default group tacacs+ none',
                },
              ],
              hintsTotal: 3,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 75,
              expiresAt: SAMPLE_COMPLETED_SUMMARY.completedAt,
              maxScore: 1000,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
              investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
            },
            entry: SAMPLE_COMPLETED_SUMMARY,
            draftState: null,
            latestEvaluation: {
              sessionId: 'review-2222',
              resultStatus: 'correct',
              correct: true,
              scorePercent: 95,
              score: 950,
              pointsAwarded: 950,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Historical grading feedback loaded from archive.',
              keyPointsCovered: ['Removed none fallback'],
              keyPointsMissed: [],
              completed: true,
              canRetry: false,
              alreadySubmitted: true,
            },
            lastSubmittedAnswer: 'Replace none with local fallback and enable TACACS+ secret.',
            attemptHistory: [
              {
                attemptId: 'att-1',
                challengeId: SAMPLE_COMPLETED_SUMMARY.challengeId,
                sessionId: 'sess-orig',
                uid: 'uid-lib-ui',
                runMode: 'primary',
                attemptNumber: 1,
                submittedAnswer: 'Replace none with local fallback and enable TACACS+ secret.',
                evaluation: {
                  sessionId: 'sess-orig',
                  correct: true,
                  scorePercent: 95,
                  score: 950,
                  pointsAwarded: 950,
                  maxScore: 1000,
                  hintsUsed: 0,
                  hintPenalty: 0,
                  feedback: 'Historical grading feedback loaded from archive.',
                  keyPointsCovered: ['Removed none fallback'],
                  keyPointsMissed: [],
                  alreadySubmitted: false,
                },
                createdAt: '2026-12-11T08:05:00.000Z',
              },
            ],
            solutionBreakdown: {
              correctSolution: 'Replace "none" fallback with "local" in aaa authentication login default.',
              incidentSummary: 'AAA login fallback permitted unauthenticated console logins.',
              rootCause: 'The default AAA login method list fell back to "none" when TACACS+ was unreachable.',
              stepByStepExplanation: ['Inspect AAA login method list.'],
              remediationSteps: [
                'Replace "none" fallback with "local" in aaa authentication login default.',
              ],
              keyEvidence: ['Switch Running Config'],
              cybersecurityConcepts: ['AAA Hardening'],
              defensiveRecommendations: ['Never use none as an AAA fallback.'],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/replay') && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'sess-replay-1',
              challengeId: SAMPLE_COMPLETED_SUMMARY.challengeId,
              incidentId: SAMPLE_COMPLETED_SUMMARY.incidentId,
              title: SAMPLE_COMPLETED_SUMMARY.title,
              domain: SAMPLE_COMPLETED_SUMMARY.domain,
              difficulty: SAMPLE_COMPLETED_SUMMARY.difficulty,
              severity: SAMPLE_COMPLETED_SUMMARY.severity,
              briefing: 'AAA login fallback permitted unauthenticated console logins.',
              objective: 'Identify and remediate the AAA method list.',
              evidence: [
                {
                  id: 'ev-aaa-1',
                  label: 'Switch Running Config',
                  category: 'Config',
                  content: 'aaa authentication login default group tacacs+ none',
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
              isReplay: true,
              unrankedPractice: true,
              savedToLibrary: true,
              investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
            },
            entry: { ...SAMPLE_COMPLETED_SUMMARY, replayCount: 3 },
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${SAMPLE_UNFINISHED_SUMMARY.challengeId}`) && method === 'DELETE') {
        libraryItems = libraryItems.filter(
          (i) => i.challengeId !== SAMPLE_UNFINISHED_SUMMARY.challengeId
        );
        return new Response(
          JSON.stringify({ ok: true, deleted: true, challengeId: SAMPLE_UNFINISHED_SUMMARY.challengeId }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // Switch to Challenge Library tab and verify saved/unfinished/completed counts
    const libraryTab = await screen.findByRole('button', { name: /Challenge Library/i });
    await waitFor(() => {
      expect(libraryTab).toHaveTextContent('2');
    });
    fireEvent.click(libraryTab);

    expect(await screen.findByText('BGP Route Leak on Edge Peering Router')).toBeInTheDocument();
    expect(
      screen.getByText('Weak TACACS+ Fallback to Local None Authentication')
    ).toBeInTheDocument();

    // 1. Resume unfinished challenge -> restores draft selections, notes, and hint (legacy timed draft loads cleanly with no timer)
    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }));
    await waitFor(() => {
      const radio = document.querySelector(
        '#dynamic-field-root_cause input[value="opt_b"]'
      ) as HTMLInputElement | null;
      expect(radio?.checked).toBe(true);
    });
    expect(screen.getByDisplayValue('Restored analyst note about AS 65002')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Hint.*\(1\/3\)/i }));
    expect(screen.getByText(/Inspect outbound route-map on neighbor 198.51.100.2/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Elapsed challenge timer')).not.toBeInTheDocument();
    expect(screen.queryByText('02:05')).not.toBeInTheDocument();

    // 2. Return to Library via header overflow menu and open Review on completed challenge (0 generate/submit calls)
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
    expect(
      await screen.findByText(/^Completed Investigation Review · Best Score: 95%$/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Archived — No AI Quota Used/i)
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Historical grading feedback loaded from archive/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Replace "none" fallback with "local"/i)
    ).toBeInTheDocument();

    // 3. On re-entering via Review, Replay Challenge is on TOP (dynamic-top-replay-challenge-btn), not duplicated at bottom, with no attempts counter
    const topReplayBtn = screen.getByTestId('dynamic-top-replay-challenge-btn');
    expect(topReplayBtn).toHaveTextContent('Replay Challenge');
    expect(screen.queryByTestId('dynamic-replay-challenge-btn')).not.toBeInTheDocument();
    expect(screen.queryByText(/Attempts remaining/i)).not.toBeInTheDocument();
    fireEvent.click(topReplayBtn);
    expect(await screen.findByText(/Unranked Challenge Replay:/i)).toBeInTheDocument();

    // Verify zero calls to /generate or /submit occurred during Resume, Review, and Replay
    expect(calledUrls.some((u) => u.includes('/generate'))).toBe(false);
    expect(calledUrls.some((u) => u.includes('/submit'))).toBe(false);

    // 4. Inline Delete confirmation via row overflow menu in Library (no window.confirm)
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Challenge Library/i }));
    const moreBtn = await screen.findByRole('button', {
      name: `More actions for ${SAMPLE_UNFINISHED_SUMMARY.title}`,
    });
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole('menuitem', { name: `Delete ${SAMPLE_UNFINISHED_SUMMARY.title}` }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(
        screen.queryByText('BGP Route Leak on Edge Peering Router')
      ).not.toBeInTheDocument();
    });
  });

  it('seeds the single predefined sample challenge in guest Library without temporary storage warnings and prompts sign-up from locked setup', async () => {
    authState.user = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: false,
            tier: 'guest',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: null,
            monthlyUsed: 0,
            monthlyLimit: null,
            allowedDifficulties: ['Easy', 'Medium'],
            canGenerateDynamic: false,
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
        }),
        { status: 200 }
      );
    });

    const onRequestSignIn = vi.fn();
    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={onRequestSignIn}
      />
    );

    // Locked setup button opens registration without triggering generation
    const lockedGenBtn = await screen.findByTestId('dynamic-generate-locked-btn');
    expect(lockedGenBtn).toHaveTextContent('Sign up to unlock');
    fireEvent.click(lockedGenBtn);
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);

    // Library contains exactly the predefined sample challenge and no temporary storage banner
    fireEvent.click(screen.getByRole('button', { name: /Challenge Library/i }));
    expect(
      await screen.findByText(/Shadowed Split-Horizon DNS Tunneling Exfiltration/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/Temporary Browser Storage/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Sign In for Durable Library/i })).not.toBeInTheDocument();
  });

  it('never displays Cloud Synced when backend /library returns HTTP 500, reconciles via read-only /sync, and recovers once on Retry Sync', async () => {
    const saveFirestoreSpy = vi
      .spyOn(firestoreSync, 'saveChallengeToFirestore')
      .mockResolvedValue({ ok: true, status: 'written' });

    const loadFirestoreSpy = vi
      .spyOn(firestoreSync, 'loadAllSavedChallengesWithTombstonesFromFirestore')
      .mockResolvedValue({
        summaries: [SAMPLE_COMPLETED_SUMMARY],
        deletedIds: [],
        rawDocsById: {
          [SAMPLE_COMPLETED_SUMMARY.challengeId]: {
            ...SAMPLE_COMPLETED_SUMMARY,
            sealedScenario: 'brs1.mock.tag.cipher',
            completionProof: 'proof-ok',
          },
        },
        hasSealedById: { [SAMPLE_COMPLETED_SUMMARY.challengeId]: true },
        hasCompletionProofById: { [SAMPLE_COMPLETED_SUMMARY.challengeId]: true },
      });

    let failLibrary = true;
    let libraryGetCount = 0;
    const calledUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calledUrls.push(`${method} ${url}`);

      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 1,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 1,
            challengesSolved: 1,
            totalPoints: 950,
            averageScorePercent: 95,
          }),
          { status: 200 }
        );
      }
      if (
        url.includes(`/api/dynamic-challenges/library/${SAMPLE_UNFINISHED_SUMMARY.challengeId}/sync`) &&
        method === 'GET'
      ) {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: `sync-${SAMPLE_UNFINISHED_SUMMARY.challengeId}`,
              challengeId: SAMPLE_UNFINISHED_SUMMARY.challengeId,
              incidentId: SAMPLE_UNFINISHED_SUMMARY.incidentId,
              title: SAMPLE_UNFINISHED_SUMMARY.title,
              domain: SAMPLE_UNFINISHED_SUMMARY.domain,
              difficulty: SAMPLE_UNFINISHED_SUMMARY.difficulty,
              severity: SAMPLE_UNFINISHED_SUMMARY.severity,
              briefing: 'Edge BGP peer leaked internal prefixes.',
              objective: 'Identify the missing route-map filter.',
              evidence: [],
              hintsTotal: 3,
              hintsRevealed: 1,
              revealedHints: ['Inspect outbound route-map.'],
              hintPenaltyPerHint: 75,
              expiresAt: SAMPLE_UNFINISHED_SUMMARY.generatedAt,
              maxScore: 1750,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
            },
            entry: SAMPLE_UNFINISHED_SUMMARY,
            draftState: null,
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            solutionBreakdown: null,
          }),
          { status: 200 }
        );
      }
      if (url.startsWith('/api/dynamic-challenges/library') && method === 'GET') {
        libraryGetCount += 1;
        if (failLibrary) {
          return new Response(
            JSON.stringify({ error: 'Internal server error.', requestId: 'req-ui-500-1' }),
            { status: 500 }
          );
        }
        return new Response(
          JSON.stringify(makeLibraryResponse([SAMPLE_UNFINISHED_SUMMARY, SAMPLE_COMPLETED_SUMMARY])),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // Must display Sync Failed (NOT Cloud Synced) even though Firestore returned a document
    expect(await screen.findByText('Sync Failed')).toBeInTheDocument();
    expect(screen.queryByText(/Cloud Synced/i)).not.toBeInTheDocument();

    // Switch to Library tab -> preserves Firestore challenge and displays error + Retry Sync
    fireEvent.click(screen.getByRole('button', { name: /Challenge Library/i }));
    expect(
      await screen.findByText('Weak TACACS+ Fallback to Local None Authentication')
    ).toBeInTheDocument();
    expect(screen.getByText('Cloud sync failed')).toBeInTheDocument();
    expect(screen.getByText(/Internal server error\. \(Ref: req-ui-500-1\)/)).toBeInTheDocument();
    const retrySyncBtn = screen.getByRole('button', { name: /Retry Sync/i });

    // Recover backend and click Retry Sync -> triggers ONE refresh and uses read-only /sync (never /resume)
    failLibrary = false;
    const beforeRetryCount = libraryGetCount;
    fireEvent.click(retrySyncBtn);

    expect(await screen.findByText('Cloud synced')).toBeInTheDocument();
    expect(screen.queryByText('Sync Failed')).not.toBeInTheDocument();
    expect(libraryGetCount).toBe(beforeRetryCount + 1);
    expect(
      calledUrls.some(
        (u) => u === `GET /api/dynamic-challenges/library/${SAMPLE_UNFINISHED_SUMMARY.challengeId}/sync`
      )
    ).toBe(true);
    expect(calledUrls.some((u) => u.includes('/resume'))).toBe(false);
    expect(saveFirestoreSpy).toHaveBeenCalledTimes(1);
    expect(loadFirestoreSpy).toHaveBeenCalled();
  });

  it('shows Replay Challenge in the Dynamic workspace after completing or viewing solution and starts an unranked replay', async () => {
    authState.user = {
      uid: 'replay-test-user',
      email: 'replay@example.com',
      displayName: 'Replay Tester',
      emailVerified: true,
    };
    const origSessionId = '44444444-4444-4444-8444-444444444444';
    const replaySessionId = '55555555-5555-4555-8555-555555555555';
    const replayCalls: string[] = [];

    const initialChallenge = {
      sessionId: origSessionId,
      challengeId: null,
      incidentId: 'INC-GUEST-01',
      title: 'DNS Cache Poisoning on Recursive Resolver',
      domain: 'DNS Security',
      difficulty: 'Easy' as const,
      severity: 'Medium' as const,
      briefing: 'Corporate recursive resolver returned spoofed records for internal portal.',
      objective: 'Identify the misconfigured resolver setting and recommend remediation.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Resolver named.conf',
          category: 'Config',
          content: 'options {\n  dnssec-validation no;\n  recursion yes;\n};',
        },
      ],
      hintsTotal: 3,
      hintsRevealed: 0,
      revealedHints: [],
      hintPenaltyPerHint: 75,
      expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      maxScore: 1000,
      attemptsUsed: 0,
      maxAttempts: 3,
      attemptsRemaining: 3,
      savedToLibrary: false,
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    };

    const initialEvaluation = {
      sessionId: origSessionId,
      resultStatus: 'incorrect' as const,
      correct: false,
      scorePercent: 0,
      score: 0,
      pointsAwarded: 0,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Official solution revealed.',
      whatYouGotRight: [],
      whatYouMissed: ['Enable DNSSEC validation and source port randomization.'],
      keyPointsCovered: [],
      keyPointsMissed: [],
      recommendedNextSteps: [],
      attemptsUsed: 0,
      maxAttempts: 3,
      attemptsRemaining: 0,
      canRetry: false,
      completed: true,
      gaveUp: true,
      solutionBreakdown: {
        correctSolution: 'Enable dnssec-validation auto and restrict recursion to internal subnets.',
        incidentSummary: 'Disabling DNSSEC validation allows spoofed responses to be cached.',
        stepByStepExplanation: ['Inspect named.conf for dnssec-validation no.'],
        keyEvidence: ['Resolver named.conf shows dnssec-validation no.'],
        cybersecurityConcepts: ['DNSSEC'],
        defensiveRecommendations: ['Set dnssec-validation auto;'],
      },
      alreadySubmitted: false,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            dailyLimit: 5,
            monthlyLimit: 30,
            remainingDaily: 4,
            remainingMonthly: 29,
            libraryCount: 1,
            libraryLimit: 100,
            unlimitedQuota: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({ totalCompleted: 1, totalPoints: 0, bestScore: 0 }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/${origSessionId}/replay`) && method === 'POST') {
        replayCalls.push(url);
        return new Response(
          JSON.stringify({
            challenge: {
              ...initialChallenge,
              sessionId: replaySessionId,
              isReplay: true,
              unrankedPractice: true,
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const initialDraft: DynamicSessionDraft = {
      difficulty: 'Easy',
      selectedDomain: 'Any Domain',
      challenge: initialChallenge,
      answer: 'My previous attempt draft',
      answerFormat: 'selection',
      selectedAnswers: {},
      notes: 'Previous notes',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: {},
      evaluation: initialEvaluation,
      isReviewMode: false,
      reviewEntry: null,
      attemptHistory: [],
    };

    function Harness() {
      const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
      return (
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onSwitchToCampaign={vi.fn()}
          onRequestSignIn={vi.fn()}
          draft={draft}
          onDraftChange={setDraft}
        />
      );
    }

    render(<Harness />);

    // Replay Challenge button is visible directly in the post-solution navigation bar
    const replayBtn = await screen.findByTestId('dynamic-replay-challenge-btn');
    expect(replayBtn).toHaveTextContent('Replay Challenge');
    expect(screen.getByText(/Official solution revealed\./i)).toBeInTheDocument();

    // Clicking Replay Challenge starts a fresh unranked replay session and resets prior evaluation/answers
    fireEvent.click(replayBtn);
    expect(await screen.findByText(/Unranked Challenge Replay:/i)).toBeInTheDocument();
    expect(replayCalls).toHaveLength(1);
    expect(screen.queryByText(/Official solution revealed\./i)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Previous root cause')).not.toBeInTheDocument();
  });
});
