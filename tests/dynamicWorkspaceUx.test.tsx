// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import {
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  CUSTOMER_PROVIDER_LIMITATION_MESSAGE,
} from '../src/utils/dynamicChallenges';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const stableGetFreshToken = async () => 'mock-id-token';
const defaultMockUser = {
  uid: 'uid-ux-test',
  email: 'analyst@example.com',
  displayName: 'Analyst',
  emailVerified: true,
};
let mockCurrentUser: typeof defaultMockUser | null = defaultMockUser;

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockCurrentUser,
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
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    ...overrides,
  };
}

describe('DynamicChallengeWorkspace UX, layout, domain clarity, duplicate-click guard, and customer-safe errors', () => {
  beforeEach(() => {
    mockCurrentUser = defaultMockUser;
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

    // Customer-safe classified provider limitation message shown instead of raw technical error, with Try Again (no redundant fallback button)
    expect(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE).toBeTruthy();
    await screen.findByText(CUSTOMER_PROVIDER_LIMITATION_MESSAGE);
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
                'AI grading is temporarily unavailable while model capacity recovers. Your challenge, answer, notes, and progress are preserved — retry evaluation shortly.',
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

    const { container } = render(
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

    // Select answers across investigation tasks
    const rootOptA = container.querySelector(
      '#dynamic-field-root_cause input[value="opt_a"]'
    ) as HTMLInputElement;
    const remOptA = container.querySelector(
      '#dynamic-field-remediation input[value="opt_a"]'
    ) as HTMLInputElement;
    const remOptB = container.querySelector(
      '#dynamic-field-remediation input[value="opt_b"]'
    ) as HTMLInputElement;
    fireEvent.click(rootOptA);
    fireEvent.click(remOptA);
    fireEvent.click(remOptB);

    // Submit while grading models are unavailable
    fireEvent.click(screen.getByRole('button', { name: /Submit Answer/i }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/AI grading is temporarily unavailable/i);
    expect(alert).toHaveTextContent(/preserved/i);

    // Player selections are fully preserved and no attempts counter is rendered in Dynamic Mode
    expect(rootOptA.checked).toBe(true);
    expect(remOptA.checked).toBe(true);
    expect(remOptB.checked).toBe(true);
    expect(screen.queryByText(/Attempts remaining/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Attempt 1/i)).not.toBeInTheDocument();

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

    // Immediately switches to Challenge Library tab and displays progress inside Library
    const libraryTab = screen.getByRole('button', { name: /Challenge Library/i });
    expect(libraryTab).toHaveAttribute('aria-pressed', 'true');
    await screen.findByText('Finding a matching challenge...');
    expect(screen.getByTestId('library-generation-progress')).toBeInTheDocument();
    expect(screen.queryByText(/pre-validated/i)).not.toBeInTheDocument();

    // Switching back to New Challenge tab while in-flight keeps Generate disabled against duplicate submissions
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    const busyButton = screen.getByRole('button', { name: /Generating Challenge/i });
    expect(busyButton).toBeDisabled();
    fireEvent.click(busyButton);
    expect(generateCalls).toBe(1);

    // Return to Challenge Library tab and verify live progress updates cleanly
    fireEvent.click(screen.getByRole('button', { name: /Challenge Library/i }));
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

    // Cancel aborts cleanly and returning to New Challenge tab re-enables generation
    fireEvent.click(screen.getByRole('button', { name: /Cancel/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('library-generation-progress')).not.toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Generate New Challenge' })).toBeEnabled();
    });
    expect(generateCalls).toBe(1);
  });

  it('switches to Library tab on Generate New Challenge, adds and opens the challenge, removes the Setup button, and lets users reconfigure via New Challenge tab', async () => {
    mockCurrentUser = {
      uid: 'ux-gen-user',
      email: 'ux-gen@example.com',
      displayName: 'UX Generator',
      emailVerified: true,
    };
    let resolveGenerate!: (res: Response) => void;
    let generatedCreated = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        return await new Promise<Response>((resolve) => {
          resolveGenerate = (res) => {
            generatedCreated = true;
            resolve(res);
          };
        });
      }
      if (url.includes('/api/dynamic-challenges/library')) {
        const items = generatedCreated
          ? [
              {
                challengeId: 'chal-flow-01',
                incidentId: 'INC-UX-01',
                title: 'BGP Route Leak in Transit Edge',
                domain: 'AAA, TACACS+ and RADIUS',
                difficulty: 'Easy',
                severity: 'Medium',
                environment: 'Enterprise Branch Router',
                maxScore: 1000,
                source: 'live_generated',
                version: 1,
                generatedAt: '2026-12-10T12:00:00.000Z',
                status: 'unfinished',
                solved: false,
                gaveUp: false,
                solutionUnlocked: false,
                bestScore: 0,
                bestScorePercent: 0,
                attemptsCount: 0,
                maxAttempts: 3,
                replayCount: 0,
                hintsRevealed: 0,
                favorite: false,
                lastPlayedAt: '2026-12-10T12:00:00.000Z',
                completedAt: null,
                hasDraft: false,
              },
            ]
          : [];
        return new Response(
          JSON.stringify({
            items,
            totalFiltered: items.length,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            summary: {
              total: items.length,
              unfinished: items.length,
              completed: 0,
              favorites: 0,
              limit: 100,
            },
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
      return new Response('{}', { status: 200 });
    });

    render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // 1. Starts on New Challenge tab (no Setup button anywhere)
    expect(screen.getByRole('button', { name: /^New Challenge$/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.queryByRole('button', { name: /^Setup$/i })).not.toBeInTheDocument();

    // 2. Click Generate New Challenge -> immediately switches to Challenge Library tab with progress
    fireEvent.click(screen.getByRole('button', { name: 'Generate New Challenge' }));
    expect(screen.getByRole('button', { name: /Challenge Library/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    expect(screen.getByTestId('library-generation-progress')).toBeInTheDocument();
    expect(screen.queryByLabelText('Cybersecurity Domain')).not.toBeInTheDocument();

    // 3. Resolve generation -> saves to library and automatically opens the challenge
    await waitFor(() => {
      expect(typeof resolveGenerate).toBe('function');
    });
    resolveGenerate(
      new Response(
        JSON.stringify(
          makeMockChallenge({
            challengeId: 'chal-flow-01',
            sessionId: 'sess-flow-01',
            title: 'BGP Route Leak in Transit Edge',
          })
        ),
        { status: 200 }
      )
    );
    await screen.findByText('BGP Route Leak in Transit Edge');

    // 4. Active workspace has NO Setup button in header or overflow menu
    expect(screen.queryByRole('button', { name: /^Setup$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Challenge details and actions/i }));
    expect(screen.queryByRole('menuitem', { name: /Setup/i })).not.toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Open Challenge Library/i })).toBeInTheDocument();

    // 5. Return to Challenge Library -> newly generated challenge is present in library
    fireEvent.click(screen.getByRole('menuitem', { name: /Open Challenge Library/i }));
    expect(await screen.findByText('BGP Route Leak in Transit Edge')).toBeInTheDocument();

    // 6. Click New Challenge tab -> opens setup configuration even when a challenge exists
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    expect(screen.getByLabelText('Cybersecurity Domain')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Generate New Challenge' })).toBeEnabled();
  });

  it('removes Statistics, Quota & How It Works and dashboard stats while placing compact daily remaining quota directly below Generate New Challenge', async () => {
    const onStatsChange = vi.fn();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 2,
            dailyLimit: 5,
            monthlyUsed: 8,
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
            challengesAttempted: 14,
            challengesSolved: 11,
            totalPoints: 9450,
            averageScorePercent: 86,
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          items: [],
          totalFiltered: 0,
          page: 1,
          pageSize: 12,
          summary: { total: 3, inProgress: 1, completed: 2, favorites: 0 },
        }),
        { status: 200 }
      );
    });

    render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
        stats={{
          challengesAttempted: 14,
          challengesSolved: 11,
          totalPoints: 9450,
          averageScorePercent: 86,
        }}
        onStatsChange={onStatsChange}
      />
    );

    const quotaIndicator = await screen.findByTestId('dynamic-daily-quota-indicator');
    const generateBtn = screen.getByRole('button', { name: 'Generate New Challenge' });

    expect(quotaIndicator).toHaveTextContent(/FREE Quota:\s*3 \/ 5 available today/i);
    // Only one daily quota indicator is rendered, and it sits directly below Generate New Challenge
    expect(screen.getAllByText(/available today/i)).toHaveLength(1);
    expect(
      Boolean(
        generateBtn.compareDocumentPosition(quotaIndicator) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);

    // Removed section, dashboard stats, and redundant explanations are absent
    expect(screen.queryByText(/Statistics, Quota & How It Works/i)).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: 'Dynamic Challenge Mode Scorecard' })
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Attempted')).not.toBeInTheDocument();
    expect(screen.queryByText('Solved')).not.toBeInTheDocument();
    expect(screen.queryByText('Total Points')).not.toBeInTheDocument();
    expect(screen.queryByText('Avg. Score')).not.toBeInTheDocument();
    expect(screen.queryByText('9,450')).not.toBeInTheDocument();
    expect(screen.queryByText(/Personal learning statistics/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/automatically saved to your Challenge Library/i)
    ).not.toBeInTheDocument();

    // Challenge Library, difficulty, and domain controls remain accessible
    expect(screen.getByRole('button', { name: /Challenge Library/i })).toBeInTheDocument();
    for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
      expect(screen.getByRole('button', { name: diff })).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Cybersecurity Domain')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Random Domain' })).toBeInTheDocument();

    // Backend stats synchronization remains intact
    await waitFor(() => {
      expect(onStatsChange).toHaveBeenCalledWith({
        challengesAttempted: 14,
        challengesSolved: 11,
        totalPoints: 9450,
        averageScorePercent: 86,
      });
    });
  });

  it('displays relevant monthly quota warnings when monthly limit is reached or approaching', async () => {
    let monthlyUsedValue = 29;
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
            monthlyUsed: monthlyUsedValue,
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

    const { unmount } = render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // Approaching monthly cap (1 remaining this month vs 4 daily remaining)
    const approachingAlert = await screen.findByRole('alert');
    expect(approachingAlert).toHaveTextContent(
      /Monthly generation limit approaching \(1 of 30 remaining this month\)/i
    );

    unmount();
    monthlyUsedValue = 30;

    render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // Depleted monthly cap even though dailyUsed < dailyLimit
    const depletedAlert = await screen.findByRole('alert');
    expect(depletedAlert).toHaveTextContent(
      /Monthly generation quota reached \(30\/30 used this month\)/i
    );
  });

  it('displays visible setup controls with a muted Sign up to unlock button for guests without triggering generation or redundant alerts', async () => {
    mockCurrentUser = null;
    const onRequestSignIn = vi.fn();
    let generateRequested = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/dynamic-challenges/generate')) {
        generateRequested = true;
      }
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

    render(
      <DynamicChallengeWorkspace
        onBackHome={vi.fn()}
        onSwitchToCampaign={vi.fn()}
        onRequestSignIn={onRequestSignIn}
      />
    );

    const lockedBtn = await screen.findByTestId('dynamic-generate-locked-btn');
    expect(lockedBtn).toHaveTextContent('Sign up to unlock');
    expect(screen.queryByRole('button', { name: 'Generate New Challenge' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('dynamic-daily-quota-indicator')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // Challenge setup options remain visible
    expect(screen.getByLabelText('Cybersecurity Domain')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hard' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Challenge Library/i })).toBeInTheDocument();

    // Clicking the locked CTA opens sign-up flow cleanly and never invokes generation
    fireEvent.click(lockedBtn);
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);
    expect(generateRequested).toBe(false);
  });
});

