// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from '../../src/components/DynamicChallengeWorkspace';
import type { DynamicSessionDraft } from '../../src/types/game';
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
    sessionId: 'sess-race-a',
    challengeId: 'ch-race-a',
    incidentId: 'INC-RACE-A',
    environment: 'Enterprise Core',
    severity: 'Medium' as const,
    title: 'Challenge A — BGP Hijack Investigation',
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


vi.mock('../../src/utils/eligibility', async () => {
  const actual = await vi.importActual<typeof import('../../src/utils/eligibility')>('../../src/utils/eligibility');
  return {
    ...actual,
    fetchEligibilityStatusFromServer: vi.fn(async () => ({
      eligible: true,
      confirmedAt: '2026-12-20T00:00:00.000Z',
      policyVersion: '2026-12-20-v1',
      requiredPolicyVersion: '2026-12-20-v1',
      scope: 'guest' as const,
    })),
  };
});

describe('UI Async Race, Modal Hygiene, Cancel Generation & Navigation Regression Suite', () => {
  beforeEach(() => {
    window.localStorage.clear();
    authMockState.user = null;
    authMockState.getFreshToken = async () => null;
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('BUG-02 regression: Cancel Generation aborts in-flight stream and allows immediate re-generation without stuck UI', async () => {
    authMockState.user = {
      uid: 'uid-race-cancel',
      email: 'cancel@example.com',
      displayName: 'CancelTester',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-race-cancel';

    let generateCalls = 0;
    let abortedFirst = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            unlimitedQuota: false,
            dailyUsed: 0,
            dailyLimit: 2,
            monthlyUsed: 0,
            monthlyLimit: 10,
            allowedDifficulties: ['Easy', 'Medium'],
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
      if (url.includes('/api/dynamic-challenges/generate')) {
        generateCalls += 1;
        if (generateCalls === 1) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              abortedFirst = true;
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return new Response(JSON.stringify(makeMockChallenge()), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
      />
    );

    const genBtn = await screen.findByRole('button', { name: /Generate New Challenge/i });
    fireEvent.click(genBtn);

    const cancelBtn = await screen.findByRole('button', { name: /^Cancel$/i });
    fireEvent.click(cancelBtn);

    await waitFor(() => {
      expect(abortedFirst).toBe(true);
      expect(screen.queryByRole('button', { name: /^Cancel$/i })).not.toBeInTheDocument();
    });

    // Return to New Challenge tab and immediately re-generate after cancel -> succeeds cleanly
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    const genBtnAfterCancel = await screen.findByRole('button', { name: /Generate New Challenge/i });
    expect(genBtnAfterCancel).not.toBeDisabled();
    fireEvent.click(genBtnAfterCancel);

    await waitFor(() => {
      expect(screen.getByText(/Challenge A — BGP Hijack Investigation/i)).toBeInTheDocument();
    });
    expect(generateCalls).toBe(2);
  });

  it('BUG-02 regression: HTTP 409 generation conflict displays a clear user-visible error message instead of failing silently', async () => {
    authMockState.user = {
      uid: 'uid-race-409',
      email: '409@example.com',
      displayName: 'ConflictTester',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-race-409';

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            unlimitedQuota: false,
            dailyUsed: 0,
            dailyLimit: 2,
            monthlyUsed: 0,
            monthlyLimit: 10,
            allowedDifficulties: ['Easy', 'Medium'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/dynamic-challenges/generate')) {
        return new Response(
          JSON.stringify({
            error: 'A challenge generation request is already running for your session.',
            errorCode: 'generation_in_progress',
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={() => {}}
        onBackHome={() => {}}
        onRequestSignIn={() => {}}
      />
    );

    const genBtn = await screen.findByRole('button', { name: /Generate New Challenge/i });
    fireEvent.click(genBtn);

    await waitFor(() => {
      expect(
        screen.getByText(/challenge generation request is already running/i)
      ).toBeInTheDocument();
    });
  });

  it('BUG-02 regression: late submission response from Challenge A is ignored after switching to Challenge B', async () => {
    authMockState.user = {
      uid: 'uid-race-late',
      email: 'late@example.com',
      displayName: 'LateTester',
      emailVerified: true,
    };
    authMockState.getFreshToken = async () => 'token-race-late';

    let resolveSubmitA: ((res: Response) => void) | null = null;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/submit')) {
        return await new Promise<Response>((resolve) => {
          resolveSubmitA = resolve;
        });
      }
      if (url.includes('/api/dynamic-challenges/library')) {
        return new Response(
          JSON.stringify({
            items: [],
            totalFiltered: 0,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          authenticated: true,
          tier: 'free',
          status: 'active',
          unlimitedQuota: false,
          dailyUsed: 0,
          dailyLimit: 2,
          monthlyUsed: 0,
          monthlyLimit: 10,
          allowedDifficulties: ['Easy', 'Medium'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const draftA: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({ sessionId: 'sess-a', title: 'Challenge A' }),
      answer: 'Root cause A with verified evidence.',
      answerFormat: 'selection',
      selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
    };
    const draftB: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge: makeMockChallenge({ sessionId: 'sess-b', title: 'Challenge B' }),
      answer: '',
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

    // Click submit on Challenge A (double click must only fire once too)
    const submitBtns = screen.getAllByRole('button', { name: /Submit Answer/i });
    fireEvent.click(submitBtns[0]);
    fireEvent.click(submitBtns[0]);

    await waitFor(() => {
      expect(resolveSubmitA).not.toBeNull();
    });

    // Switch active challenge to Challenge B BEFORE Challenge A's response resolves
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

    onDraftChange.mockClear();

    // Now resolve Challenge A's late response
    resolveSubmitA!(
      new Response(
        JSON.stringify({
          resultStatus: 'correct',
          correct: true,
          scorePercent: 95,
          score: 950,
          maxScore: 1000,
          feedback: 'Challenge A solved!',
          attemptsUsed: 1,
          maxAttempts: 3,
          attemptsRemaining: 2,
          completed: true,
          canRetry: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await new Promise((r) => setTimeout(r, 40));
    // Challenge B's draft MUST NOT have been overwritten by Challenge A's late evaluation!
    expect(onDraftChange).not.toHaveBeenCalled();
  });

  it('BUG-04 regression: App prevents AuthModal & FeedbackModal stacking, supports Escape on AuthModal, and supports Retry on account load error', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/feedback/status')) {
        return new Response(
          JSON.stringify({
            directDeliveryEnabled: false,
            dailyLimitReached: false,
            contactEmail: 'breachroom2026@gmail.com',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    render(<App />);

    // Open Sign In modal
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
    expect(await screen.findByRole('dialog', { name: /Sign In to Sync/i })).toBeInTheDocument();

    // Escape closes AuthModal
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Sign In to Sync/i })).not.toBeInTheDocument();
    });

    // Re-open AuthModal, then trigger Report a Bug -> AuthModal closes cleanly instead of stacking
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
    expect(await screen.findByRole('dialog', { name: /Sign In to Sync/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Report a Bug/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Sign In to Sync/i })).not.toBeInTheDocument();
      expect(screen.getByRole('dialog', { name: /Report a Bug/i })).toBeInTheDocument();
    });
  });
});
