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
    const generateBtn = screen.getByRole('button', { name: 'Generate New Challenge' });
    const randomBtn = screen.getByRole('button', { name: 'Random Domain' });

    // Only a single primary generation button exists (no redundant "Generate New AI Scenario" button)
    expect(screen.queryByRole('button', { name: /Generate New AI Scenario/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Generate Challenge' })).not.toBeInTheDocument();

    // 1. Generate New Challenge appears AFTER domain select and Random Domain button in DOM order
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

    const generateBtn = screen.getByRole('button', { name: 'Generate New Challenge' });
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

  it('shows customer-safe error copy when no challenge is available and retries cleanly via Try Again', async () => {
    const generatePayloads: Array<Record<string, unknown>> = [];
    let attempt = 0;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        attempt += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        generatePayloads.push(body);
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              error: 'Gemini API rate limit or daily quota reached.',
              errorCode: 'provider_daily_quota',
              retryable: true,
              fallbackAvailable: false,
            }),
            { status: 429 }
          );
        }
        return new Response(
          JSON.stringify(makeMockChallenge({ servedFromFallbackPool: true })),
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

    fireEvent.click(screen.getByRole('button', { name: 'Generate New Challenge' }));

    // Customer-safe message shown instead of raw technical error, with Try Again (no redundant fallback button)
    await screen.findByText(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE);
    expect(screen.queryByText(/Gemini API rate limit/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play Available Challenge' })).not.toBeInTheDocument();

    // Clicking Try Again retries the unified flow cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    await screen.findByText('Unauthorized TACACS+ Fallback to Local Weak Admin');
    expect(generatePayloads[0]?.preferValidatedPool).toBe(true);
    expect(generatePayloads[1]?.preferValidatedPool).toBe(true);
    expect(generatePayloads[1]?.useFallbackPool).toBeUndefined();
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

    fireEvent.click(screen.getByRole('button', { name: 'Generate New Challenge' }));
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

  it('shows simple loading messages, prevents duplicate generation requests, and supports cancellation', async () => {
    window.localStorage.clear();
    let generateCalls = 0;
    const streamHolder: { controller: ReadableStreamDefaultController<Uint8Array> | null } = {
      controller: null,
    };
    const encoder = new TextEncoder();

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate-stream')) {
        generateCalls += 1;
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            streamHolder.controller = controller;
            controller.enqueue(
              encoder.encode(
                `event: progress\ndata: ${JSON.stringify({
                  stage: 'checking_pool',
                  label: 'Finding a matching challenge',
                  detail: 'Checking for an unseen challenge for your selection.',
                  elapsedMs: 100,
                })}\n\n`
              )
            );
          },
        });
        init?.signal?.addEventListener('abort', () => {
          try {
            streamHolder.controller?.error(new DOMException('Aborted', 'AbortError'));
          } catch {
            // Stream already closed
          }
        });
        return Promise.resolve(
          new Response(stream, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        );
      }
      if (url.includes('/api/account/entitlements')) {
        return Promise.resolve(
          new Response(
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
          )
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            challengesAttempted: 0,
            challengesSolved: 0,
            totalPoints: 0,
            averageScorePercent: 0,
          }),
          { status: 200 }
        )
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

    const generateButton = screen.getByRole('button', { name: 'Generate New Challenge' });
    fireEvent.click(generateButton);

    // Simple loading message appears and button becomes disabled against duplicate submissions
    await screen.findByText('Finding a matching challenge...');
    const busyButton = screen.getByRole('button', { name: /Generating Challenge/i });
    expect(busyButton).toBeDisabled();
    fireEvent.click(busyButton);
    expect(generateCalls).toBe(1);
    expect(screen.queryByText(/pre-validated/i)).not.toBeInTheDocument();

    // Update stream to validation stage and verify simple message updates cleanly
    streamHolder.controller?.enqueue(
      encoder.encode(
        `event: progress\ndata: ${JSON.stringify({
          stage: 'validating_deterministically',
          label: 'Validating challenge',
          detail: 'Checking evidence consistency.',
          elapsedMs: 1200,
        })}\n\n`
      )
    );
    await screen.findByText('Validating challenge...');

    // Cancel returns cleanly to ready state
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Generate New Challenge' })).toBeEnabled();
    });
    expect(generateCalls).toBe(1);
  });
});

