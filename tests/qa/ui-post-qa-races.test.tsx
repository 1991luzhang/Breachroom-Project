// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from '../../src/components/DynamicChallengeWorkspace';
import {
  CAMPAIGN_HINT_DOUBLE_CLICK_GUARD_MS,
  RoomWorkspace,
} from '../../src/components/RoomWorkspace';
import { AskGeminiPanel } from '../../src/components/AskGeminiPanel';
import { AcademyChallengeWorkspace } from '../../src/components/AcademyChallengeWorkspace';
import { ROOMS } from '../../src/data/levels';
import type { DynamicSessionDraft } from '../../src/types/game';
import {
  createEmptyAcademyProgress,
  type AcademyChallengePublic,
  type AcademyChallengeSummary,
} from '../../shared/academy';
import { TimeoutError } from '../../src/utils/fetchWithTimeout';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
} from '../helpers/dynamicSelectionFixture';

const authMockState: {
  authReady: boolean;
  user: { uid: string; email: string; displayName: string; emailVerified: boolean } | null;
  getFreshToken: () => Promise<string | null>;
  signOutUser: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: () => Promise<void>;
  registerWithEmail: () => Promise<void>;
} = {
  authReady: true,
  user: null,
  getFreshToken: async () => null,
  signOutUser: async () => {},
  signInWithGoogle: async () => {},
  signInWithEmail: async () => {},
  registerWithEmail: async () => {},
};

vi.mock('../../src/contexts/AuthContext', () => ({
  useAuth: () => authMockState,
}));

vi.mock('../../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
    setMuted: vi.fn(),
  },
}));

function makeMockChallenge(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: 'sess-op-1',
    challengeId: 'ch-op-1',
    incidentId: 'INC-OP-1',
    environment: 'Enterprise Core',
    severity: 'Medium' as const,
    title: 'Challenge Alpha — BGP Audit',
    domain: 'BGP & Routing Security',
    difficulty: 'Easy' as const,
    briefing: 'Unexpected route hijack detected on edge router.',
    objective: 'Identify the rogue prefix and safe remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'BGP Table',
        category: 'Cisco IOS-XE Output',
        content: 'BGP routing table entry for 198.51.100.0/24 AS 64599',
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
    servedFromFallbackPool: false,
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    ...overrides,
  };
}

function makeBaseFetchStub(customHandler: (url: string, init?: RequestInit) => Promise<Response> | null) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const handled = customHandler(url, init);
    if (handled) return handled;
    if (url.includes('/api/account/entitlements')) {
      return new Response(
        JSON.stringify({
          authenticated: Boolean(authMockState.user),
          tier: authMockState.user ? 'free' : 'guest',
          status: 'active',
          unlimitedQuota: false,
          dailyUsed: 0,
          dailyLimit: 5,
          monthlyUsed: 0,
          monthlyLimit: 30,
          allowedDifficulties: ['Easy', 'Medium', 'Hard'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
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
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/dynamic-challenges/pool-availability')) {
      return new Response(
        JSON.stringify({ instantServeEnabled: false, hasUnseenMatch: false, unseenCount: 0 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/dynamic-challenges/library')) {
      return new Response(
        JSON.stringify({
          items: [],
          totalFiltered: 0,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: {
            totalSaved: 0,
            completedCount: 0,
            unfinishedCount: 0,
            favoritesCount: 0,
            solvedCount: 0,
            bestScore: 0,
            averageScorePercent: 0,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
}

describe('BUG-08, BUG-10, BUG-11: Post-QA Operation Ownership, Race & Campaign Hint Guard Tests', () => {
  beforeEach(() => {
    window.localStorage.clear();
    authMockState.user = null;
    authMockState.getFreshToken = async () => null;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('BUG-08 core race: Generate A -> Cancel A -> Immediately Generate B -> Delayed cleanup of A MUST NOT reset B loading state or break B', async () => {
    authMockState.user = {
      uid: 'uid-bug08-gen',
      email: 'bug08@example.com',
      displayName: 'RaceTester',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-bug08-gen';

    let genCall = 0;
    let rejectADelayed: ((err: Error) => void) | null = null;
    let resolveB: ((res: Response) => void) | null = null;

    makeBaseFetchStub((url) => {
      if (url.includes('/api/dynamic-challenges/generate')) {
        genCall += 1;
        if (genCall === 1) {
          // Request A intentionally ignores abort initially and rejects LATE after Request B has already started
          return new Promise<Response>((_resolve, reject) => {
            rejectADelayed = reject;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveB = resolve;
        });
      }
      return null;
    });

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
      />
    );

    // 1. Start Generate A
    const genBtn = await screen.findByRole('button', { name: /Generate New Challenge/i });
    fireEvent.click(genBtn);
    const cancelBtn = await screen.findByRole('button', { name: /Cancel/i });

    // 2. Cancel A (from Library tab)
    fireEvent.click(cancelBtn);
    expect(screen.queryByRole('button', { name: /Cancel/i })).not.toBeInTheDocument();

    // 3. Return to New Challenge tab and immediately start Generate B
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    const genBtnAgain = await screen.findByRole('button', { name: /Generate New Challenge/i });
    fireEvent.click(genBtnAgain);
    await screen.findByRole('button', { name: /Cancel/i });
    expect(genCall).toBe(2);

    // 4. Trigger delayed rejection & finally block of Request A WHILE Request B is still active
    await act(async () => {
      const abortErr = new Error('Late rejection from A');
      abortErr.name = 'AbortError';
      rejectADelayed?.(abortErr);
      await Promise.resolve();
      await Promise.resolve();
    });

    // Request B's loading indicator (Cancel button) MUST STILL BE ACTIVE!
    expect(screen.getByRole('button', { name: /Cancel/i })).toBeInTheDocument();

    // 5. Resolve Request B cleanly and verify Challenge B renders
    await act(async () => {
      resolveB?.(
        new Response(
          JSON.stringify(makeMockChallenge({ sessionId: 'sess-b', title: 'Challenge B — Active Owner' })),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    expect(await screen.findByText(/Challenge B — Active Owner/i)).toBeInTheDocument();
  });

  it('BUG-08 account switch during pending submission ignores late response and leaves zero stuck spinners', async () => {
    authMockState.user = {
      uid: 'uid-alice',
      email: 'alice@example.com',
      displayName: 'Alice',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-alice';

    let resolveSubmit: ((res: Response) => void) | null = null;
    makeBaseFetchStub((url) => {
      if (url.includes('/submit')) {
        return new Promise<Response>((resolve) => {
          resolveSubmit = resolve;
        });
      }
      return null;
    });

    const draftWithChallenge: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({ sessionId: 'sess-alice', challengeId: 'ch-alice' }) as DynamicSessionDraft['challenge'],
      answer: 'Alice detailed findings for BGP hijack investigation.',
      answerFormat: 'selection',
      selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
    };

    const { rerender } = render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
        draft={draftWithChallenge}
      />
    );

    const submitBtn = await screen.findByRole('button', { name: /Submit Answer/i });
    fireEvent.click(submitBtn);
    await waitFor(() => expect(resolveSubmit).not.toBeNull());

    // Switch account to Bob mid-flight
    authMockState.user = {
      uid: 'uid-bob',
      email: 'bob@example.com',
      displayName: 'Bob',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-bob';

    rerender(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
        draft={INITIAL_DYNAMIC_DRAFT}
      />
    );

    // Late response for Alice arrives after switch to Bob
    await act(async () => {
      resolveSubmit?.(
        new Response(
          JSON.stringify({
            sessionId: 'sess-alice',
            resultStatus: 'correct',
            correct: true,
            scorePercent: 95,
            score: 950,
            pointsAwarded: 950,
            maxScore: 1000,
            hintsUsed: 0,
            hintPenalty: 0,
            feedback: 'Alice feedback must never leak to Bob',
            keyPointsCovered: [],
            keyPointsMissed: [],
            attemptsUsed: 1,
            maxAttempts: 3,
            attemptsRemaining: 2,
            canRetry: false,
            completed: true,
            gaveUp: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    expect(screen.queryByText(/Alice feedback must never leak to Bob/i)).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Generate New Challenge/i })).not.toBeDisabled();
  });

  it('BUG-08 session recovery race: switching to Challenge B during Challenge A expired-session recovery does NOT corrupt Challenge B sessionId', async () => {
    authMockState.user = {
      uid: 'uid-recover',
      email: 'recover@example.com',
      displayName: 'Recover',
      emailVerified: false,
    };
    authMockState.getFreshToken = async () => 'token-recover';

    let resolveResumeA: ((res: Response) => void) | null = null;
    makeBaseFetchStub((url) => {
      if (url.includes('/api/dynamic-challenges/sess-a-expired/hints')) {
        return Promise.resolve(
          new Response(JSON.stringify({ error: 'Session expired' }), {
            status: 410,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (url.includes('/api/dynamic-challenges/library/ch-a/resume')) {
        return new Promise<Response>((resolve) => {
          resolveResumeA = resolve;
        });
      }
      return null;
    });

    const draftA: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({
        sessionId: 'sess-a-expired',
        challengeId: 'ch-a',
        savedToLibrary: true,
        title: 'Challenge A Expired',
      }) as DynamicSessionDraft['challenge'],
    };
    const draftB: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({
        sessionId: 'sess-b-fresh',
        challengeId: 'ch-b',
        savedToLibrary: true,
        title: 'Challenge B Active',
      }) as DynamicSessionDraft['challenge'],
    };

    const onDraftChange = vi.fn();
    const { rerender } = render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
        draft={draftA}
        onDraftChange={onDraftChange}
      />
    );

    const hintToggle = await screen.findByRole('button', { name: /Hint \(0\/3\)/i });
    fireEvent.click(hintToggle);
    fireEvent.click(await screen.findByRole('button', { name: /Reveal Next Hint/i }));
    await waitFor(() => expect(resolveResumeA).not.toBeNull());

    // Switch to Challenge B while Challenge A's recovery resume is in flight
    rerender(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
        draft={draftB}
        onDraftChange={onDraftChange}
      />
    );

    // Late recovery of A completes
    await act(async () => {
      resolveResumeA?.(
        new Response(
          JSON.stringify({
            challenge: makeMockChallenge({ sessionId: 'sess-a-recovered', challengeId: 'ch-a' }),
            draftState: null,
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: { challengeId: 'ch-a' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await Promise.resolve();
    });

    // Verify no draft updater patched Challenge B with Challenge A's recovered sessionId
    for (const call of onDraftChange.mock.calls) {
      const updater = call[0];
      if (typeof updater === 'function') {
        const result = updater(draftB);
        expect(result.challenge?.sessionId).toBe('sess-b-fresh');
      }
    }
  });

  it('BUG-10 client retry reuses the exact same X-Idempotency-Key after submit timeout and clears spinner cleanly', async () => {
    authMockState.user = {
      uid: 'uid-bug10-idemp',
      email: 'bug10@example.com',
      displayName: 'RetryTester',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-bug10-idemp';

    const seenKeys: string[] = [];
    let submitCall = 0;

    makeBaseFetchStub((url, init) => {
      if (url.includes('/submit')) {
        submitCall += 1;
        const headers = new Headers(init?.headers);
        const key = headers.get('X-Idempotency-Key');
        if (key) seenKeys.push(key);

        if (submitCall === 1) {
          return Promise.reject(new TimeoutError('Body timed out', 100, 'body'));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              sessionId: 'sess-idemp',
              resultStatus: 'correct',
              correct: true,
              scorePercent: 90,
              score: 900,
              pointsAwarded: 900,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Replayed evaluation succeeded cleanly.',
              keyPointsCovered: ['Root cause'],
              keyPointsMissed: [],
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              canRetry: false,
              completed: true,
              gaveUp: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return null;
    });

    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({ sessionId: 'sess-idemp', challengeId: 'ch-idemp' }) as DynamicSessionDraft['challenge'],
      answer: 'Root cause is BGP hijack AS 64599 with RPKI ROA remediation.',
      answerFormat: 'selection',
      selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
    };

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
        draft={initialDraft}
      />
    );

    const submitBtn = await screen.findByRole('button', { name: /Submit Answer/i });
    fireEvent.click(submitBtn);

    // Error appears and button is re-enabled (no stuck spinner!)
    await screen.findByText(/Body timed out/i);
    await waitFor(() => expect(submitBtn).not.toBeDisabled());

    // Retry submit
    fireEvent.click(submitBtn);
    await waitFor(() => expect(seenKeys.length).toBe(2));
    expect(seenKeys[0]).toBe(seenKeys[1]);
  });

  it('BUG-11 Campaign hint double-click guard: rapid double-click reveals ONLY 1 hint, then intentional click after cooldown reveals hint 2', async () => {
    vi.useFakeTimers();
    try {
      const room1 = ROOMS[0];
      render(
        <RoomWorkspace
          room={room1}
          callsign="Analyst"
          muted={true}
          onToggleMute={() => {}}
          onBack={() => {}}
          onCompleteRoom={() => []}
          onReadIntel={() => {}}
          onGoNextRoom={() => {}}
          onOpenLeaderboard={() => {}}
        />
      );

      const hintToggle = screen.getByRole('button', { name: /Hint \(0\/3\)/i });
      fireEvent.click(hintToggle);
      const revealNextBtn = screen.getByRole('button', { name: /Reveal Next Hint/i });

      // Rapid accidental double-click on Reveal Next Hint reveals ONLY 1 hint
      fireEvent.click(revealNextBtn);
      fireEvent.click(revealNextBtn);

      expect(screen.getByRole('button', { name: /Hint \(1\/3\)/i })).toBeEnabled();
      expect(revealNextBtn).toBeDisabled();
      expect(screen.queryByRole('button', { name: /Hint \(2\/3\)/i })).not.toBeInTheDocument();

      // Advance past the 600ms anti-double-click cooldown
      await act(async () => {
        vi.advanceTimersByTime(CAMPAIGN_HINT_DOUBLE_CLICK_GUARD_MS + 50);
      });

      expect(revealNextBtn).not.toBeDisabled();

      // Intentional second click reveals hint 2
      fireEvent.click(revealNextBtn);
      expect(screen.getByRole('button', { name: /Hint \(2\/3\)/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('BUG-08 AskGeminiPanel: Send A -> Stop A -> Immediately Send B -> Delayed cleanup of A does not clear B streaming state', async () => {
    let tutorCall = 0;
    let rejectADelayed: ((err: Error) => void) | null = null;
    let resolveB: ((res: Response) => void) | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/tutor/chat')) {
        tutorCall += 1;
        if (tutorCall === 1) {
          return new Promise<Response>((_resolve, reject) => {
            rejectADelayed = reject;
          });
        }
        return new Promise<Response>((resolve) => {
          resolveB = resolve;
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    render(
      <AskGeminiPanel
        open={true}
        presentation="inline"
        challengeType="academy"
        threadKey="academy:aaa-01"
        challengeTitle="AAA Audit"
        domain="AAA"
        difficulty="Easy"
        challengeId="aaa-01"
        isCompleted={false}
      />
    );

    const textarea = screen.getByLabelText('Message AI Assistant');
    fireEvent.change(textarea, { target: { value: 'Question A' } });
    fireEvent.submit(textarea.closest('form')!);

    const stopBtn = await screen.findByRole('button', { name: 'Stop response' });
    fireEvent.click(stopBtn);

    // Immediately send Question B while Question A's promise hasn't rejected yet
    fireEvent.change(textarea, { target: { value: 'Question B' } });
    fireEvent.submit(textarea.closest('form')!);
    await screen.findByRole('button', { name: 'Stop response' });

    // Late abort rejection from A settles
    await act(async () => {
      const err = new Error('Late abort A');
      err.name = 'AbortError';
      rejectADelayed?.(err);
      await Promise.resolve();
    });

    // B MUST STILL be streaming (Stop button visible)
    expect(screen.getByRole('button', { name: 'Stop response' })).toBeInTheDocument();

    // Resolve B
    await act(async () => {
      resolveB?.(
        new Response(
          JSON.stringify({
            reply: 'Answer for Question B',
            mode: 'active_learning',
            model: 'gemini-2.5-flash',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    expect(await screen.findByText(/Answer for Question B/i)).toBeInTheDocument();
  });

  it('BUG-08 AcademyChallengeWorkspace: late settlement from Challenge A submit does NOT clear Challenge B submitting state', async () => {
    const makeSummary = (id: string, title: string): AcademyChallengeSummary => ({
      challengeId: id,
      incidentId: `INC-${id}`,
      topicSlug: 'aaa-tacacs-radius',
      topicTitle: 'AAA, TACACS+ and RADIUS',
      topicOrder: 1,
      orderInTopic: 1,
      title,
      difficulty: 'Easy',
      severity: 'Medium',
      environment: 'Enterprise Core',
      artifactCount: 1,
      estimatedMinutes: 10,
      tags: ['aaa'],
      learningObjectives: ['Audit AAA config'],
    });
    const makePublic = (id: string, title: string): AcademyChallengePublic => ({
      ...makeSummary(id, title),
      briefing: `Briefing for ${title}`,
      objective: `Objective for ${title}`,
      evidence: [
        { id: 'ev-1', label: 'Config', category: 'Config', content: 'aaa authentication login default local' },
      ],
      topology: null,
      investigationFields: [
        {
          id: 'root_cause',
          label: 'Root Cause',
          prompt: 'Identify the root cause.',
          type: 'single_select',
          weight: 100,
          required: true,
          expectedSelectionCount: 1,
          options: [
            { id: 'opt_local_fallback', label: `Local fallback on ${title}` },
            { id: 'opt_expired_cert', label: 'Expired TACACS+ certificate' },
            { id: 'opt_mtu_drop', label: 'MTU fragmentation drop' },
            { id: 'opt_ntp_skew', label: 'NTP clock drift' },
          ],
        },
      ],
      hintsTotal: 3,
    });

    let rejectSubmitA: ((err: Error) => void) | null = null;
    let resolveSubmitB: ((res: Response) => void) | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/academy/challenges/aaa-01')) {
        return new Response(JSON.stringify(makePublic('aaa-01', 'Challenge One')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/academy/challenges/aaa-02')) {
        return new Response(JSON.stringify(makePublic('aaa-02', 'Challenge Two')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/api/academy/challenges/aaa-01/submit')) {
        return new Promise<Response>((_resolve, reject) => {
          rejectSubmitA = reject;
        });
      }
      if (url.endsWith('/api/academy/challenges/aaa-02/submit')) {
        return new Promise<Response>((resolve) => {
          resolveSubmitB = resolve;
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const sumA = makeSummary('aaa-01', 'Challenge One');
    const sumB = makeSummary('aaa-02', 'Challenge Two');
    const onUpdateProgress = vi.fn();

    const { rerender } = render(
      <AcademyChallengeWorkspace
        challengeSummary={sumA}
        progress={createEmptyAcademyProgress('aaa-01', 'aaa-tacacs-radius')}
        nextChallengeSummary={sumB}
        muted={true}
        onToggleMute={() => {}}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={() => {}}
        onUpdateProgress={onUpdateProgress}
        onBackToHub={() => {}}
        onOpenChallenge={() => {}}
        onRequestSignIn={() => {}}
      />
    );

    const optA = await screen.findByLabelText(/Local fallback on Challenge One/i);
    fireEvent.click(optA);
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    await waitFor(() => expect(rejectSubmitA).not.toBeNull());

    // Switch to Challenge B while Challenge A submit is still pending
    rerender(
      <AcademyChallengeWorkspace
        challengeSummary={sumB}
        progress={createEmptyAcademyProgress('aaa-02', 'aaa-tacacs-radius')}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={() => {}}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={() => {}}
        onUpdateProgress={onUpdateProgress}
        onBackToHub={() => {}}
        onOpenChallenge={() => {}}
        onRequestSignIn={() => {}}
      />
    );

    await screen.findByText(/Briefing for Challenge Two/i);
    const optB = await screen.findByLabelText(/Local fallback on Challenge Two/i);
    fireEvent.click(optB);
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    await waitFor(() => expect(resolveSubmitB).not.toBeNull());

    // Late rejection from Challenge A must NOT clear Challenge B's submitting state!
    await act(async () => {
      rejectSubmitA?.(new Error('Late error from Challenge A'));
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: /Evaluating Answer/i })).toBeDisabled();

    // Resolve Challenge B cleanly
    await act(async () => {
      resolveSubmitB?.(
        new Response(
          JSON.stringify({
            challengeId: 'aaa-02',
            correct: true,
            scorePercent: 100,
            passingScorePercent: 80,
            feedbackSummary: 'Challenge Two passed!',
            fieldResults: [
              {
                fieldId: 'root_cause',
                label: 'Root Cause',
                earnedWeight: 100,
                maxWeight: 100,
                scorePercent: 100,
                status: 'correct',
                feedback: 'Correct.',
              },
            ],
            whatYouGotRight: ['Root cause identified'],
            whatYouMissed: [],
            recommendedNextSteps: [],
            solutionBreakdown: null,
            evaluatedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });

    expect(await screen.findByText(/Challenge Two passed!/i)).toBeInTheDocument();
  });
});
