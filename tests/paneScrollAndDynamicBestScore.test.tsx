// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import type { AcademyChallengePublic } from '../shared/academy';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { DynamicChallengeLibrary } from '../src/components/DynamicChallengeLibrary';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { Room01Phishing } from '../src/components/puzzles/Room01Phishing';
import { Room02Hashing } from '../src/components/puzzles/Room02Hashing';
import { Room03Firewall } from '../src/components/puzzles/Room03Firewall';
import { Room04PacketForensics } from '../src/components/puzzles/Room04PacketForensics';
import { Room05SqlInjection } from '../src/components/puzzles/Room05SqlInjection';
import { Room06DnsTls } from '../src/components/puzzles/Room06DnsTls';
import { Room07JwtMfa } from '../src/components/puzzles/Room07JwtMfa';
import { Room08Ransomware } from '../src/components/puzzles/Room08Ransomware';
import { Room09CloudSsrf } from '../src/components/puzzles/Room09CloudSsrf';
import { Room10SupplyChain } from '../src/components/puzzles/Room10SupplyChain';

const authState = {
  user: {
    uid: 'uid-best-scroll',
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

const FULL_CATALOG = buildAcademyCatalogResponse();
const ACADEMY_DEF = getAcademyChallengeById('aaa-01')!;
const ACADEMY_SUMMARY = FULL_CATALOG.challenges.find((c) => c.challengeId === 'aaa-01')!;

const ACADEMY_PUBLIC: AcademyChallengePublic = {
  challengeId: ACADEMY_DEF.challengeId,
  incidentId: ACADEMY_DEF.incidentId,
  topicSlug: ACADEMY_DEF.topicSlug,
  topicTitle: ACADEMY_SUMMARY.topicTitle,
  topicOrder: ACADEMY_SUMMARY.topicOrder,
  orderInTopic: ACADEMY_DEF.orderInTopic,
  title: ACADEMY_DEF.title,
  difficulty: ACADEMY_DEF.difficulty,
  severity: ACADEMY_DEF.severity,
  environment: ACADEMY_DEF.environment,
  estimatedMinutes: ACADEMY_DEF.estimatedMinutes,
  tags: [...ACADEMY_DEF.tags],
  learningObjectives: [...ACADEMY_DEF.learningObjectives],
  briefing: ACADEMY_DEF.briefing,
  objective: ACADEMY_DEF.objective,
  evidence: ACADEMY_DEF.evidence,
  topology: ACADEMY_DEF.topology,
  investigationFields: ACADEMY_DEF.investigationFields,
  hintsTotal: ACADEMY_DEF.hints.length,
  references: ACADEMY_DEF.solution.references,
  mitreTechniques: ACADEMY_DEF.solution.mitreTechniques,
};

const UNFINISHED_SUMMARY = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  incidentId: 'INC-DYN-301',
  title: 'BGP Prefix Hijack on Core Transit Edge',
  domain: 'BGP & Routing Security',
  difficulty: 'Medium' as const,
  severity: 'High' as const,
  environment: 'ISP Core Edge',
  maxScore: 1500,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-15T10:00:00.000Z',
  status: 'unfinished' as const,
  solved: false,
  gaveUp: false,
  solutionUnlocked: false,
  bestScore: 0,
  bestScorePercent: 30,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 0,
  hintsRevealed: 0,
  favorite: false,
  lastPlayedAt: '2026-12-16T08:00:00.000Z',
  completedAt: null,
  hasDraft: true,
};

const COMPLETED_SUMMARY = {
  challengeId: '22222222-2222-4222-8222-222222222222',
  incidentId: 'INC-DYN-302',
  title: 'TACACS+ Fallback Misconfiguration',
  domain: 'AAA, TACACS+ and RADIUS',
  difficulty: 'Easy' as const,
  severity: 'High' as const,
  environment: 'Campus Core Switch',
  maxScore: 1000,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-14T09:00:00.000Z',
  status: 'completed' as const,
  solved: true,
  gaveUp: false,
  solutionUnlocked: true,
  bestScore: 950,
  bestScorePercent: 95,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 1,
  hintsRevealed: 0,
  favorite: true,
  lastPlayedAt: '2026-12-16T09:00:00.000Z',
  completedAt: '2026-12-16T09:05:00.000Z',
  hasDraft: false,
};

function configureScrollMetrics(
  el: HTMLElement,
  metrics: { clientHeight: number; scrollHeight: number; scrollTop: number }
) {
  let currentScrollTop = metrics.scrollTop;
  Object.defineProperty(el, 'clientHeight', {
    configurable: true,
    get: () => metrics.clientHeight,
  });
  Object.defineProperty(el, 'scrollHeight', {
    configurable: true,
    get: () => metrics.scrollHeight,
  });
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => currentScrollTop,
    set: (next: number) => {
      currentScrollTop = next;
    },
  });
}

function dispatchWheel(target: HTMLElement, deltaY: number): WheelEvent {
  const wheelEvent = new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    deltaY,
    deltaMode: 0,
  });
  target.dispatchEvent(wheelEvent);
  return wheelEvent;
}

describe('Dynamic Best Score Parity & Isolated Left/Right Pane Hover-Scrolling (All 3 Modes)', () => {
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 1280,
    });
    authState.user = {
      uid: 'uid-best-scroll',
      email: 'analyst@example.com',
      displayName: 'Analyst',
      emailVerified: true,
    };
  });

  afterEach(() => {
    cleanup();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    vi.restoreAllMocks();
  });

  it('displays Best Score % on Dynamic Challenge Library cards for both Completed and Draft/Unfinished entries (even when bestScore points are 0)', () => {
    render(
      <DynamicChallengeLibrary
        authenticated={true}
        libraryData={{
          items: [UNFINISHED_SUMMARY, COMPLETED_SUMMARY],
          totalFiltered: 2,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: { total: 2, unfinished: 1, completed: 1, favorites: 1, limit: 100 },
        }}
        loading={false}
        error={null}
        query={{
          status: 'all',
          difficulty: 'all',
          domain: 'All Domains',
          q: '',
          favoriteOnly: false,
          sortBy: 'lastPlayedAt',
          page: 1,
          pageSize: 12,
        }}
        onQueryChange={vi.fn()}
        onResetFilters={vi.fn()}
        onRefresh={vi.fn()}
        onResume={vi.fn()}
        onReplay={vi.fn()}
        onReview={vi.fn()}
        onToggleFavorite={vi.fn()}
        onDelete={vi.fn()}
        onGoToGenerator={vi.fn()}
        onRequestSignIn={vi.fn()}
        busyChallengeId={null}
        busyAction={null}
      />
    );

    expect(screen.getByText('Draft saved · Best 30%')).toBeInTheDocument();
    expect(screen.getByText('Solved · Best 95%')).toBeInTheDocument();

    // Also verify Best Score % in the card overflow menu
    fireEvent.click(
      screen.getByRole('button', { name: `More actions for ${UNFINISHED_SUMMARY.title}` })
    );
    expect(screen.getByText(/Best Score: 30%/i)).toBeInTheDocument();
  });

  it('shows Best Score in Dynamic workspace across Active, Review, and Replay states, never overwrites a higher best score with a lower attempt, and isolates Dynamic left/right pane scroll', async () => {
    let submitCallCount = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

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
        return new Response(
          JSON.stringify({
            items: [UNFINISHED_SUMMARY, COMPLETED_SUMMARY],
            totalFiltered: 2,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            summary: { total: 2, unfinished: 1, completed: 1, favorites: 1, limit: 100 },
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${UNFINISHED_SUMMARY.challengeId}/resume`) && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'sess-dyn-active-1',
              challengeId: UNFINISHED_SUMMARY.challengeId,
              incidentId: UNFINISHED_SUMMARY.incidentId,
              title: UNFINISHED_SUMMARY.title,
              domain: UNFINISHED_SUMMARY.domain,
              difficulty: UNFINISHED_SUMMARY.difficulty,
              severity: UNFINISHED_SUMMARY.severity,
              briefing: 'Transit router accepted unauthorized prefix announcement.',
              objective: 'Identify the missing RPKI / prefix-list filter.',
              evidence: [
                {
                  id: 'ev-1',
                  label: 'Edge BGP Config',
                  category: 'Config',
                  content: 'router bgp 65010\n neighbor 198.51.100.2 remote-as 65099',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1500,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
            },
            draftState: {
              answer: 'Initial partial investigation answer looking at neighbor 198.51.100.2',
              answerFormat: 'freeform',
              notes: '',
              bookmarkedEvidenceIds: [],
              markedLines: {},
            },
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: UNFINISHED_SUMMARY,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/sess-dyn-active-1/submit') && method === 'POST') {
        submitCallCount += 1;
        const nextPercent = submitCallCount === 1 ? 65 : 40;
        return new Response(
          JSON.stringify({
            sessionId: 'sess-dyn-active-1',
            resultStatus: 'partial',
            correct: false,
            scorePercent: nextPercent,
            score: 0,
            pointsAwarded: 0,
            maxScore: 1500,
            hintsUsed: 0,
            hintPenalty: 0,
            feedback: `Partial finding (${nextPercent}%).`,
            keyPointsCovered: ['Identified BGP neighbor'],
            keyPointsMissed: ['Missing RPKI ROA validation'],
            canRetry: true,
            completed: false,
            alreadySubmitted: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${COMPLETED_SUMMARY.challengeId}/review`) && method === 'GET') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'review-sess-2',
              challengeId: COMPLETED_SUMMARY.challengeId,
              incidentId: COMPLETED_SUMMARY.incidentId,
              title: COMPLETED_SUMMARY.title,
              domain: COMPLETED_SUMMARY.domain,
              difficulty: COMPLETED_SUMMARY.difficulty,
              severity: COMPLETED_SUMMARY.severity,
              briefing: 'AAA fallback allowed unauthenticated login.',
              objective: 'Fix AAA method list.',
              evidence: [
                {
                  id: 'ev-2',
                  label: 'Switch Config',
                  category: 'Config',
                  content: 'aaa authentication login default group tacacs+ none',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: COMPLETED_SUMMARY.completedAt,
              maxScore: 1000,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
            },
            entry: COMPLETED_SUMMARY,
            draftState: null,
            latestEvaluation: {
              sessionId: 'review-sess-2',
              resultStatus: 'correct',
              correct: true,
              scorePercent: 95,
              score: 950,
              pointsAwarded: 950,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Archived solution verified.',
              keyPointsCovered: ['Removed none fallback'],
              keyPointsMissed: [],
              completed: true,
              canRetry: false,
              alreadySubmitted: true,
            },
            lastSubmittedAnswer: 'Replace none with local.',
            attemptHistory: [],
            solutionBreakdown: {
              correctSolution: 'Use local fallback instead of none.',
              stepByStepExplanation: ['Check AAA config.'],
              keyEvidence: ['Switch Config'],
              cybersecurityConcepts: ['AAA'],
              defensiveRecommendations: ['Remove none fallback.'],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/replay') && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'replay-sess-2',
              challengeId: COMPLETED_SUMMARY.challengeId,
              incidentId: COMPLETED_SUMMARY.incidentId,
              title: COMPLETED_SUMMARY.title,
              domain: COMPLETED_SUMMARY.domain,
              difficulty: COMPLETED_SUMMARY.difficulty,
              severity: COMPLETED_SUMMARY.severity,
              briefing: 'AAA fallback allowed unauthenticated login.',
              objective: 'Fix AAA method list.',
              evidence: [
                {
                  id: 'ev-2',
                  label: 'Switch Config',
                  category: 'Config',
                  content: 'aaa authentication login default group tacacs+ none',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1000,
              attemptsUsed: 0,
              maxAttempts: 3,
              attemptsRemaining: 3,
              isReplay: true,
              unrankedPractice: true,
              savedToLibrary: true,
            },
            entry: COMPLETED_SUMMARY,
          }),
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

    // Open Challenge Library and resume unfinished challenge (Best 30%)
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    expect(await screen.findByText('Draft saved · Best 30%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Resume$/i }));

    // Active workspace displays Best Score: 30%
    const bestBanner = await screen.findByTestId('dynamic-best-score-banner');
    expect(bestBanner).toHaveTextContent('Best Score: 30%');

    // Verify Dynamic left & right panes isolate scroll on desktop
    const dynLeftPane = screen.getByTestId('workspace-left-scroll-pane');
    const dynRightPane = screen.getByTestId('workspace-right-scroll-pane');
    configureScrollMetrics(dynLeftPane, { clientHeight: 500, scrollHeight: 420, scrollTop: 0 });
    configureScrollMetrics(dynRightPane, { clientHeight: 500, scrollHeight: 1100, scrollTop: 180 });
    const dynLeftWheel = dispatchWheel(dynLeftPane, 100);
    expect(dynLeftWheel.defaultPrevented).toBe(true);
    expect(dynRightPane.scrollTop).toBe(180);

    // Submit higher partial attempt (65%) -> updates Best Score to 65%
    fireEvent.click(screen.getByRole('button', { name: /^Submit Answer$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('dynamic-best-score-banner')).toHaveTextContent('Best Score: 65%');
    });

    // Re-submit lower partial attempt (40%) -> preserves Best Score: 65%
    fireEvent.click(screen.getByRole('button', { name: /^Re-submit Answer$/i }));
    await waitFor(() => {
      expect(screen.getByText(/Partial finding \(40%\)\./i)).toBeInTheDocument();
    });
    expect(screen.getByTestId('dynamic-best-score-banner')).toHaveTextContent('Best Score: 65%');

    // Switch back to Challenge Library and open Review on completed challenge (Best 95%)
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));

    expect(
      await screen.findByText(
        /Completed Investigation Review \(Archived — No AI Quota Used\) · Best Score: 95%/i
      )
    ).toBeInTheDocument();

    // Start Replay -> shows Best Score: 95% in replay banner
    fireEvent.click(screen.getByTestId('dynamic-top-replay-challenge-btn'));
    expect(await screen.findByText(/Unranked Challenge Replay:/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Original best score remains preserved\. · Best Score: 95%/i)
    ).toBeInTheDocument();
  });

  it('isolates wheel scrolling to the hovered left or right pane in Training Academy on desktop, while allowing normal page scroll on mobile', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/academy/challenges/aaa-01')) {
        return new Response(JSON.stringify(ACADEMY_PUBLIC), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    render(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={undefined}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="synced"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={vi.fn()}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const leftPane = await screen.findByTestId('workspace-left-scroll-pane');
    const rightPane = await screen.findByTestId('workspace-right-scroll-pane');

    expect(leftPane.className).toContain('lg:overflow-y-auto');
    expect(leftPane.className).toContain('lg:overscroll-y-contain');
    expect(rightPane.className).toContain('lg:overflow-y-auto');
    expect(rightPane.className).toContain('lg:overscroll-y-contain');

    configureScrollMetrics(leftPane, { clientHeight: 500, scrollHeight: 1200, scrollTop: 100 });
    configureScrollMetrics(rightPane, { clientHeight: 500, scrollHeight: 1400, scrollTop: 220 });

    // 1. Mid-range scroll on left pane: allowed natively for left pane, right pane remains at 220
    const midLeftWheel = dispatchWheel(leftPane, 60);
    expect(midLeftWheel.defaultPrevented).toBe(false);
    expect(rightPane.scrollTop).toBe(220);

    // 2. Overshoot top boundary on left pane: clamps leftPane.scrollTop to 0 and prevents chaining to window/right pane
    const topBoundaryWheel = dispatchWheel(leftPane, -300);
    expect(topBoundaryWheel.defaultPrevented).toBe(true);
    expect(leftPane.scrollTop).toBe(0);
    expect(rightPane.scrollTop).toBe(220);

    // 3. Further upward wheel at top boundary of left pane: prevented so window/right pane cannot scroll
    const stuckTopWheel = dispatchWheel(leftPane, -80);
    expect(stuckTopWheel.defaultPrevented).toBe(true);
    expect(rightPane.scrollTop).toBe(220);

    // 4. Overshoot bottom boundary on right pane: clamps rightPane to max scroll (900) without affecting leftPane (0)
    const bottomRightWheel = dispatchWheel(rightPane, 1500);
    expect(bottomRightWheel.defaultPrevented).toBe(true);
    expect(rightPane.scrollTop).toBe(900);
    expect(leftPane.scrollTop).toBe(0);

    // 5. Mobile viewport (< 1024px): wheel events are NOT intercepted so stacked page scroll works naturally
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: 390,
    });
    const mobileWheel = dispatchWheel(leftPane, -80);
    expect(mobileWheel.defaultPrevented).toBe(false);
  });

  it('isolates left and right box hover-scrolling across Campaign Mode side-by-side rooms while keeping Room 03 simulation above buttons', () => {
    const baseProps = {
      onSolve: vi.fn(),
      onMistake: vi.fn(),
    };

    const twoColumnRooms = [
      { name: 'Room01Phishing', element: <Room01Phishing {...baseProps} /> },
      { name: 'Room02Hashing', element: <Room02Hashing {...baseProps} /> },
      { name: 'Room04PacketForensics', element: <Room04PacketForensics {...baseProps} /> },
      { name: 'Room05SqlInjection', element: <Room05SqlInjection {...baseProps} /> },
      { name: 'Room07JwtMfa', element: <Room07JwtMfa {...baseProps} /> },
      { name: 'Room08Ransomware', element: <Room08Ransomware {...baseProps} /> },
      { name: 'Room09CloudSsrf', element: <Room09CloudSsrf {...baseProps} /> },
      { name: 'Room10SupplyChain', element: <Room10SupplyChain {...baseProps} /> },
    ];

    for (const room of twoColumnRooms) {
      const { unmount } = render(room.element);
      const leftPane = screen.getByTestId('room-left-scroll-pane');
      const rightPane = screen.getByTestId('room-right-scroll-pane');

      expect(leftPane.className).toMatch(/(lg|md):overflow-y-auto/);
      expect(leftPane.className).toMatch(/(lg|md):overscroll-y-contain/);
      expect(rightPane.className).toMatch(/(lg|md):overflow-y-auto/);
      expect(rightPane.className).toMatch(/(lg|md):overscroll-y-contain/);

      // Non-overflowing left pane prevents wheel chaining to window/right pane on desktop
      configureScrollMetrics(leftPane, { clientHeight: 600, scrollHeight: 450, scrollTop: 0 });
      configureScrollMetrics(rightPane, { clientHeight: 600, scrollHeight: 900, scrollTop: 140 });

      const wheelOnLeft = dispatchWheel(leftPane, 120);
      expect(wheelOnLeft.defaultPrevented).toBe(true);
      expect(rightPane.scrollTop).toBe(140);

      unmount();
    }

    // Room 06 (3 side-by-side capture columns) isolates scroll per capture box
    const { unmount: unmountRoom06 } = render(<Room06DnsTls {...baseProps} />);
    const captureAPane = screen.getByTestId('room-capture-a-scroll-pane');
    const captureBPane = screen.getByTestId('room-capture-b-scroll-pane');
    const captureCPane = screen.getByTestId('room-capture-c-scroll-pane');
    for (const pane of [captureAPane, captureBPane, captureCPane]) {
      expect(pane.className).toContain('lg:overflow-y-auto');
      expect(pane.className).toContain('lg:overscroll-y-contain');
    }
    configureScrollMetrics(captureAPane, { clientHeight: 600, scrollHeight: 400, scrollTop: 0 });
    configureScrollMetrics(captureBPane, { clientHeight: 600, scrollHeight: 900, scrollTop: 110 });
    const wheelOnCaptureA = dispatchWheel(captureAPane, 100);
    expect(wheelOnCaptureA.defaultPrevented).toBe(true);
    expect(captureBPane.scrollTop).toBe(110);
    unmountRoom06();

    // Room 03 preserves its vertical layout (simulation trace directly above the action buttons)
    render(
      <Room03Firewall
        {...baseProps}
        viewSolutionControl={<button type="button">View Solution</button>}
      />
    );
    expect(screen.queryByTestId('room-left-scroll-pane')).not.toBeInTheDocument();
    const testFlowBtn = screen.getByRole('button', { name: /Test Traffic Flow/i });
    fireEvent.click(testFlowBtn);
    const simHeading = screen.getByText(/Packet Simulation Trace/i);
    expect(
      simHeading.compareDocumentPosition(testFlowBtn) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });
});
