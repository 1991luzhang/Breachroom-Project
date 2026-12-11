// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE } from '../src/utils/dynamicChallenges';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      uid: 'uid-ux-test',
      email: 'analyst@example.com',
      displayName: 'Analyst',
      emailVerified: true,
    },
    getFreshToken: async () => 'mock-id-token',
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

function makeMockChallenge(overrides: Record<string, unknown> = {}) {
  return {
    sessionId: 'sess-ux-01',
    incidentId: 'INC-UX-01',
    environment: 'Enterprise Branch Router',
    severity: 'Medium',
    title: 'Unauthorized TACACS+ Fallback to Local Weak Admin',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Easy',
    briefing: 'Fictional training scenario: unexpected logins observed.',
    objective: 'Identify the AAA misconfiguration.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Running Config',
        category: 'Cisco IOS-XE Config',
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
    servedFromFallbackPool: false,
    ...overrides,
  };
}

describe('DynamicChallengeWorkspace UX, layout, domain clarity, duplicate-click guard, and customer-safe errors', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('places Generate Challenge below all configuration options, makes it full-width on mobile, and consolidates Any Domain vs Random Domain', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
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

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const domainSelect = screen.getByLabelText('Cybersecurity Domain') as HTMLSelectElement;
    const generateBtn = screen.getByRole('button', { name: 'Generate Challenge' });
    const randomBtn = screen.getByRole('button', { name: 'Random Domain' });

    // 1. Generate Challenge appears AFTER domain select and Random Domain button in DOM order
    expect(
      Boolean(domainSelect.compareDocumentPosition(generateBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
    expect(
      Boolean(randomBtn.compareDocumentPosition(generateBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    // 2. Full-width on mobile, auto-width on desktop
    expect(generateBtn.className).toContain('w-full');
    expect(generateBtn.className).toContain('sm:w-auto');

    // 3. Any Domain vs Random Domain consolidated cleanly (no duplicate Random Domain <option>)
    const optionValues = Array.from(domainSelect.options).map((o) => o.value);
    expect(optionValues).toContain('Any Domain');
    expect(optionValues).not.toContain('Random Domain');

    // Clicking Random Domain picks a concrete specialization in the dropdown
    fireEvent.click(randomBtn);
    expect(domainSelect.value).not.toBe('Any Domain');
    expect(domainSelect.value.length).toBeGreaterThan(0);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  });

  it('prevents duplicate generation requests on rapid repeated clicks', async () => {
    let generateCalls = 0;
    let resolveGenerate!: (res: Response) => void;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        generateCalls += 1;
        return await new Promise<Response>((resolve) => {
          resolveGenerate = resolve;
        });
      }
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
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

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const generateBtn = screen.getByRole('button', { name: 'Generate Challenge' });
    // Rapid triple click before first request settles
    fireEvent.click(generateBtn);
    fireEvent.click(generateBtn);
    fireEvent.click(generateBtn);

    await waitFor(() => expect(generateCalls).toBe(1));
    expect(generateCalls).toBe(1);

    resolveGenerate(new Response(JSON.stringify(makeMockChallenge()), { status: 200 }));
    await screen.findByText('Unauthorized TACACS+ Fallback to Local Weak Admin');
    expect(generateCalls).toBe(1);
  });

  it('shows customer-safe error copy on provider failure and loads a validated fallback challenge on Play Available Challenge', async () => {
    const generatePayloads: Array<Record<string, unknown>> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        generatePayloads.push(body);
        if (body.useFallbackPool === true) {
          return new Response(
            JSON.stringify(makeMockChallenge({ servedFromFallbackPool: true })),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            error: 'Gemini API rate limit or daily quota reached.',
            errorCode: 'provider_daily_quota',
            retryable: false,
            fallbackAvailable: true,
          }),
          { status: 429 }
        );
      }
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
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

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate Challenge' }));

    // Customer-safe message shown instead of raw technical error
    await screen.findByText(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);
    expect(screen.queryByText(/Gemini API rate limit/i)).not.toBeInTheDocument();

    // Clicking Play Available Challenge requests the validated fallback pool
    fireEvent.click(screen.getByRole('button', { name: 'Play Available Challenge' }));
    await screen.findByText('Unauthorized TACACS+ Fallback to Local Weak Admin');
    expect(screen.getByText('Offline Practice Challenge')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Offline Practice Challenge:/i);
    expect(generatePayloads[1]?.useFallbackPool).toBe(true);
  });

  it('preserves player answer, notes, and challenge on evaluation unavailability and succeeds when retrying evaluation', async () => {
    let submitCalls = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        return new Response(
          JSON.stringify(
            makeMockChallenge({ servedFromFallbackPool: true, isOfflinePractice: true })
          ),
          { status: 200 }
        );
      }
      if (url.includes('/submit')) {
        submitCalls += 1;
        if (submitCalls === 1) {
          return new Response(
            JSON.stringify({
              error:
                'AI grading is temporarily unavailable while model capacity recovers. Your challenge, answer, notes, and progress are preserved — retry evaluation shortly without losing an attempt.',
              errorCode: 'provider_daily_quota',
              retryable: true,
              attemptConsumed: false,
              answerPreserved: true,
            }),
            { status: 503 }
          );
        }
        return new Response(
          JSON.stringify({
            sessionId: 'sess-ux-01',
            resultStatus: 'correct',
            correct: true,
            scorePercent: 95,
            score: 950,
            pointsAwarded: 950,
            maxScore: 1000,
            hintsUsed: 0,
            hintPenalty: 0,
            feedback: 'Excellent root cause and remediation.',
            whatYouGotRight: ['Identified TACACS+ fallback to none'],
            whatYouMissed: [],
            keyPointsCovered: ['Identified TACACS+ fallback to none'],
            keyPointsMissed: [],
            attemptsUsed: 1,
            maxAttempts: 3,
            attemptsRemaining: 2,
            canRetry: false,
            completed: true,
            alreadySubmitted: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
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

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Generate Challenge' }));
    await screen.findByText('Unauthorized TACACS+ Fallback to Local Weak Admin');

    // Enter notes and answer
    const answerBox = screen.getByPlaceholderText(
      /Explain the root cause, cite specific indicators/i
    ) as HTMLTextAreaElement;
    const typedAnswer = 'Replace tacacs+ none fallback with group tacacs+ local and restrict VTY access.';
    fireEvent.change(answerBox, { target: { value: typedAnswer } });

    // Submit while grading models are unavailable
    fireEvent.click(screen.getByRole('button', { name: /Submit Answer/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/AI grading is temporarily unavailable/i);
    expect(alert).toHaveTextContent(/without losing an attempt/i);

    // Typed answer and remaining attempts (3/3) are fully preserved
    expect(answerBox.value).toBe(typedAnswer);
    expect(screen.getByText(/Attempts remaining: 3\/3/i)).toBeInTheDocument();

    // Retry Evaluation succeeds cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Retry Evaluation' }));
    await screen.findByText('Excellent root cause and remediation.');
    expect(submitCalls).toBe(2);
  });
});
