// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { AskGeminiPanel } from '../src/components/AskGeminiPanel';
import { AiAssistantProvider, useAiAssistant } from '../src/contexts/AiAssistantContext';
import { streamTutorQuestion } from '../src/utils/tutorClient';
import { saveLocalTutorThread } from '../src/utils/tutorStorage';

interface MockUser {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}

let mockUser: MockUser | null = null;

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    getFreshToken: async () => (mockUser ? 'mock-id-token' : null),
  }),
}));

vi.mock('../src/utils/firestoreSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/firestoreSync')>();
  return {
    ...actual,
    loadTutorThreadFromFirestore: vi.fn(async () => ({ thread: null, messages: [] })),
    saveTutorTurnToFirestore: vi.fn(async () => {}),
    clearTutorThreadInFirestore: vi.fn(async () => {}),
  };
});

vi.mock('../src/utils/dynamicChallenges', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/dynamicChallenges')>();
  return {
    ...actual,
    fetchAccountEntitlements: vi.fn(async () => ({
      authenticated: Boolean(mockUser),
      tier: mockUser ? 'free' : 'guest',
      tutorQuota: {
        unlimited: false,
        dailyUsed: 0,
        dailyLimit: mockUser ? 25 : 10,
        monthlyUsed: 0,
        monthlyLimit: mockUser ? 300 : 100,
      },
    })),
  };
});

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

const EXPECTED_PRIVACY_TEXT =
  'Your messages and recent conversation history are sent to Google Gemini. When a challenge is open, relevant evidence may also be included. Your investigation notes and answer drafts are not automatically shared. Do not enter personal information, passwords, or confidential company data.';

function makeSseResponse(events: Array<{ event: string; data: unknown }>): Response {
  const encoder = new TextEncoder();
  const payload = events
    .map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`)
    .join('');
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

describe('Phase 1.3 — AI Assistant Privacy Disclosure', () => {
  beforeEach(() => {
    mockUser = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('displays the verified privacy notice and new-tab Privacy Policy link before sending messages for both guest and authenticated users across all challenge contexts', () => {
    const contexts: Array<{
      challengeType: 'general' | 'campaign' | 'academy' | 'dynamic';
      threadKey: string;
      challengeTitle: string;
      domain: string;
      difficulty: string;
      roomId?: number;
      challengeId?: string;
    }> = [
      {
        challengeType: 'general',
        threadKey: 'global:assistant',
        challengeTitle: 'AI Assistant',
        domain: 'General',
        difficulty: 'General',
      },
      {
        challengeType: 'campaign',
        threadKey: 'campaign:room-1',
        challengeTitle: 'Room 01 · The Poisoned Inbox',
        domain: 'Email Security',
        difficulty: 'Easy',
        roomId: 1,
      },
      {
        challengeType: 'academy',
        threadKey: 'academy:firewall-01',
        challengeTitle: 'Shadowed Permit Rule',
        domain: 'Firewall & ACL Security',
        difficulty: 'Easy',
        challengeId: 'firewall-01',
      },
      {
        challengeType: 'dynamic',
        threadKey: 'dynamic:sample-1',
        challengeTitle: 'DNS Tunneling Exfiltration',
        domain: 'DNS & Network Defense',
        difficulty: 'Medium',
        challengeId: '22222222-2222-4222-8222-222222222222',
      },
    ];

    for (const userState of [
      null,
      {
        uid: 'uid-phase13-auth',
        email: 'defender@breachroom.test',
        displayName: 'Defender13',
        emailVerified: true,
      },
    ]) {
      mockUser = userState;
      for (const ctx of contexts) {
        render(
          <AskGeminiPanel
            challengeType={ctx.challengeType}
            threadKey={ctx.threadKey}
            challengeTitle={ctx.challengeTitle}
            domain={ctx.domain}
            difficulty={ctx.difficulty}
            roomId={ctx.roomId}
            challengeId={ctx.challengeId}
            isCompleted={false}
            presentation="drawer"
            open={true}
            onClose={vi.fn()}
          />
        );

        const notice = screen.getByTestId('ai-privacy-notice');
        expect(notice).toBeVisible();
        expect(notice.textContent).toContain(EXPECTED_PRIVACY_TEXT);

        const privacyLink = screen.getByTestId('ai-privacy-policy-link');
        expect(privacyLink).toHaveAttribute('href', '/privacy-policy');
        expect(privacyLink).toHaveAttribute('target', '_blank');
        expect(privacyLink).toHaveAttribute('rel', 'noopener noreferrer');
        expect(privacyLink.textContent).toBe('Privacy Policy');

        // Associated with message input via aria-describedby and no blocking consent checkbox
        const input = screen.getByLabelText('Message AI Assistant');
        expect(input).toHaveAttribute('aria-describedby', notice.id);
        expect(screen.queryByRole('checkbox')).toBeNull();

        cleanup();
      }
    }
  });

  it('preserves exact AI request payloads, streaming, quota updates, and error recovery without modifying transmitted data', async () => {
    mockUser = {
      uid: 'uid-phase13-payload',
      email: 'analyst@breachroom.test',
      displayName: 'Analyst13',
      emailVerified: true,
    };

    const capturedBodies: Array<Record<string, unknown>> = [];
    let callCount = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/tutor/chat')) {
        callCount += 1;
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        if (callCount === 1) {
          return new Response(
            JSON.stringify({
              error: 'Temporary AI gateway error.',
              retryable: true,
            }),
            { status: 503, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return makeSseResponse([
          {
            event: 'meta',
            data: {
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: 1,
                dailyLimit: 25,
                monthlyUsed: 1,
                monthlyLimit: 300,
              },
            },
          },
          { event: 'delta', data: { text: 'Inspect line 1 of ev-1.' } },
          {
            event: 'done',
            data: {
              reply: 'Inspect line 1 of ev-1.',
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: 1,
                dailyLimit: 25,
                monthlyUsed: 1,
                monthlyLimit: 300,
              },
            },
          },
        ]);
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    const onQuotaUpdate = vi.fn();

    render(
      <AskGeminiPanel
        challengeType="dynamic"
        threadKey="dynamic:payload-check"
        challengeTitle="ACL Shadowing"
        domain="Firewall"
        difficulty="Medium"
        sessionId="11111111-1111-4111-8111-111111111111"
        challengeId="22222222-2222-4222-8222-222222222222"
        isCompleted={false}
        revealedHintsCount={1}
        attemptsUsed={1}
        selectedEvidence={{
          artifactId: 'ev-1',
          label: 'Firewall Policy',
          lineNumber: 1,
          excerpt: 'deny tcp any host 10.20.30.40 eq 443',
        }}
        quota={{
          unlimited: false,
          dailyUsed: 0,
          dailyLimit: 25,
          monthlyUsed: 0,
          monthlyLimit: 300,
        }}
        onQuotaUpdate={onQuotaUpdate}
        presentation="inline"
      />
    );

    expect(screen.getByTestId('ai-privacy-notice')).toBeVisible();

    const textarea = screen.getByLabelText('Message AI Assistant') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Why is port 443 blocked?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message to AI Assistant' }));

    // First attempt returns 503 -> error recovery restores input & shows Retry button
    await waitFor(() => {
      expect(screen.getByText('Temporary AI gateway error.')).toBeVisible();
    });
    expect(textarea.value).toBe('Why is port 443 blocked?');

    // Retry succeeds via SSE stream and updates quota
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText('Inspect line 1 of ev-1.')).toBeVisible();
    });
    expect(onQuotaUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ dailyUsed: 1, dailyLimit: 25 })
    );
    expect(screen.getByTestId('tutor-quota-indicator').textContent).toContain('24/25 left today');

    // Verify transmitted request payload preserves challenge context & selectedEvidence while excluding notes/answerDraft
    expect(capturedBodies).toHaveLength(2);
    expect(capturedBodies[0]).toMatchObject({
      challengeType: 'dynamic',
      sessionId: '11111111-1111-4111-8111-111111111111',
      challengeId: '22222222-2222-4222-8222-222222222222',
      question: 'Why is port 443 blocked?',
      history: [],
      selectedEvidence: {
        artifactId: 'ev-1',
        label: 'Firewall Policy',
        lineNumber: 1,
        excerpt: 'deny tcp any host 10.20.30.40 eq 443',
      },
      clientProgress: {
        revealedHintsCount: 1,
        attemptsUsed: 1,
      },
      stream: true,
    });
    expect('notes' in (capturedBodies[0].clientProgress as Record<string, unknown>)).toBe(false);
    expect('answerDraft' in (capturedBodies[0].clientProgress as Record<string, unknown>)).toBe(false);

    // Also verify streamTutorQuestion defensively strips legacy notes/answerDraft fields at runtime
    await streamTutorQuestion({
      challengeType: 'dynamic',
      sessionId: '11111111-1111-4111-8111-111111111111',
      question: 'Manual follow-up text entered by user',
      history: [{ role: 'user', text: 'Earlier turn' }],
      // Simulate a stale/legacy caller injecting private fields dynamically
      ...({
        notes: 'SECRET_TOP_LEVEL_NOTE',
        answerDraft: 'SECRET_TOP_LEVEL_DRAFT',
        currentAnswerDraft: 'SECRET_CURRENT_DRAFT',
        clientProgress: {
          revealedHintsCount: 1,
          attemptsUsed: 1,
          notes: 'SECRET_PROGRESS_NOTE',
          answerDraft: 'SECRET_PROGRESS_DRAFT',
        },
      } as Record<string, unknown>),
    });
    expect(capturedBodies).toHaveLength(3);
    const sanitized = JSON.stringify(capturedBodies[2]);
    expect(sanitized).toContain('Manual follow-up text entered by user');
    expect(sanitized).not.toContain('SECRET_TOP_LEVEL_NOTE');
    expect(sanitized).not.toContain('SECRET_TOP_LEVEL_DRAFT');
    expect(sanitized).not.toContain('SECRET_CURRENT_DRAFT');
    expect(sanitized).not.toContain('SECRET_PROGRESS_NOTE');
    expect(sanitized).not.toContain('SECRET_PROGRESS_DRAFT');
  });

  it('keeps Academy investigation notes and answer drafts saving normally while excluding them from AI Assistant requests', async () => {
    const firstSummary = buildAcademyCatalogResponse().challenges[0];
    const firstPublic = getAcademyChallengeById(firstSummary.challengeId)!;
    const capturedTutorPayloads: Array<Record<string, unknown>> = [];
    const savedProgressSnapshots: Array<{ notes: string; answers: Record<string, unknown> }> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(`/api/academy/challenges/${firstSummary.challengeId}`)) {
        return new Response(JSON.stringify(firstPublic), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: false,
            tier: 'guest',
            tutorQuota: { unlimited: false, dailyUsed: 0, dailyLimit: 10, monthlyUsed: 0, monthlyLimit: 50 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/tutor/chat')) {
        capturedTutorPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return makeSseResponse([
          {
            event: 'meta',
            data: {
              mode: 'active_learning',
              quota: { unlimited: false, dailyUsed: 1, dailyLimit: 10, monthlyUsed: 1, monthlyLimit: 50 },
            },
          },
          { event: 'delta', data: { text: 'Focused response without private notes.' } },
          {
            event: 'done',
            data: {
              reply: 'Focused response without private notes.',
              mode: 'active_learning',
              quota: { unlimited: false, dailyUsed: 1, dailyLimit: 10, monthlyUsed: 1, monthlyLimit: 50 },
            },
          },
        ]);
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AiAssistantProvider>
        <AcademyChallengeWorkspace
          challengeSummary={firstSummary}
          progress={undefined}
          nextChallengeSummary={null}
          cloudSyncStatus="idle"
          cloudSyncError={null}
          onRetryCloudSync={vi.fn()}
          onUpdateProgress={(next) => {
            savedProgressSnapshots.push({
              notes: next.draft.notes,
              answers: next.draft.answers ?? {},
            });
          }}
          onBackToHub={vi.fn()}
          onOpenChallenge={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AiAssistantProvider>
    );

    const notesBox = (await screen.findByPlaceholderText(
      /Record suspicious IPs, hostnames, timestamps/i
    )) as HTMLTextAreaElement;
    fireEvent.change(notesBox, {
      target: { value: 'PRIVATE_ACADEMY_NOTE_DO_NOT_SEND_TO_GEMINI' },
    });

    // Select an investigation answer option so draftAnswers is populated too
    const firstOptionBtn = document.body.querySelector(
      '[data-investigation-field-id] button'
    ) as HTMLButtonElement | null;
    if (firstOptionBtn) {
      fireEvent.click(firstOptionBtn);
    }

    await waitFor(
      () => {
        expect(
          savedProgressSnapshots.some((s) => s.notes === 'PRIVATE_ACADEMY_NOTE_DO_NOT_SEND_TO_GEMINI')
        ).toBe(true);
      },
      { timeout: 3000 }
    );

    // Open AI Assistant drawer and send a manual message (including explicit text)
    fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant drawer' }));
    await waitFor(() => {
      expect(screen.getByTestId('ai-privacy-notice')).toBeVisible();
    });
    expect(screen.getByTestId('ai-privacy-notice').textContent).toContain(EXPECTED_PRIVACY_TEXT);

    const composer = screen.getByLabelText('Message AI Assistant');
    fireEvent.change(composer, {
      target: { value: 'Manual question: explain rule order in this ACL' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message to AI Assistant' }));

    await waitFor(() => {
      expect(screen.getByText('Focused response without private notes.')).toBeVisible();
    });

    expect(capturedTutorPayloads).toHaveLength(1);
    const payloadStr = JSON.stringify(capturedTutorPayloads[0]);
    expect(capturedTutorPayloads[0].challengeType).toBe('academy');
    expect(payloadStr).toContain('Manual question: explain rule order in this ACL');
    expect(payloadStr).not.toContain('PRIVATE_ACADEMY_NOTE_DO_NOT_SEND_TO_GEMINI');
    const cp = (capturedTutorPayloads[0].clientProgress ?? {}) as Record<string, unknown>;
    expect('notes' in cp).toBe(false);
    expect('answerDraft' in cp).toBe(false);
    expect('currentAnswerDraft' in capturedTutorPayloads[0]).toBe(false);
    // Notes textarea remains completely intact in the workspace
    expect(notesBox.value).toBe('PRIVATE_ACADEMY_NOTE_DO_NOT_SEND_TO_GEMINI');
  });

  it('shows the privacy notice when opening the global AI Assistant drawer directly or via evidence attachment entry point', async () => {
    function EvidenceTrigger() {
      const actions = useAiAssistant();
      return (
        <div>
          <button
            type="button"
            onClick={() => {
              actions.setChallengeContext('academy', {
                contextIdentity: 'academy:ev-entry',
                challengeType: 'academy',
                challengeTitle: 'DNS Spoofing Lab',
                domain: 'DNS & PKI',
                difficulty: 'Medium',
                challengeId: 'dns-01',
                isCompleted: false,
              });
            }}
          >
            Enter Academy Lab
          </button>
          <button
            type="button"
            onClick={() => {
              actions.openAssistantWithEvidence({
                artifactId: 'ev-dns',
                label: 'named.conf',
                lineNumber: 12,
                excerpt: 'forwarders { 198.51.100.9; };',
              });
            }}
          >
            Ask AI About Line 12
          </button>
        </div>
      );
    }

    render(
      <AiAssistantProvider>
        <EvidenceTrigger />
      </AiAssistantProvider>
    );

    // 1. Floating AI Assistant button (General / Home entry point)
    fireEvent.click(screen.getByRole('button', { name: 'Open AI Assistant drawer' }));
    await waitFor(() => {
      expect(screen.getByTestId('ai-privacy-notice')).toBeVisible();
    });
    expect(screen.getByTestId('ai-privacy-policy-link')).toHaveAttribute('href', '/privacy-policy');
    expect(screen.getByTestId('ai-privacy-policy-link')).toHaveAttribute('target', '_blank');

    fireEvent.click(screen.getByRole('button', { name: 'Close AI Assistant' }));

    // 2. Alternative evidence-attachment entry point inside an active challenge
    fireEvent.click(screen.getByRole('button', { name: 'Enter Academy Lab' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI About Line 12' }));
    await waitFor(() => {
      expect(screen.getByText(/Focused: named\.conf \(Line 12\)/i)).toBeVisible();
    });
    expect(screen.getByTestId('ai-privacy-notice')).toBeVisible();
    expect(screen.getByTestId('ai-privacy-notice').textContent).toContain(EXPECTED_PRIVACY_TEXT);
  });

  it('keeps the privacy notice pinned outside the scrollable conversation container across empty, long, and reopened conversations', () => {
    const threadKey = 'campaign:room-1';
    const longHistory = Array.from({ length: 10 }, (_, idx) => ({
      id: `msg-${idx}`,
      role: idx % 2 === 0 ? ('user' as const) : ('assistant' as const),
      text: `Long message ${idx + 1} with extended incident analysis details.`,
      createdAt: new Date(Date.now() + idx * 1000).toISOString(),
      mode: 'active_learning' as const,
    }));

    // 1. Empty conversation in drawer mode
    const { rerender } = render(
      <AskGeminiPanel
        challengeType="campaign"
        threadKey={threadKey}
        challengeTitle="Room 01 · The Poisoned Inbox"
        domain="Email Security"
        difficulty="Easy"
        roomId={1}
        isCompleted={false}
        presentation="drawer"
        open={true}
        onClose={vi.fn()}
      />
    );

    const assertNoticeOutsideScrollArea = () => {
      const notice = screen.getByTestId('ai-privacy-notice');
      const scrollContainer = document.querySelector('#ai-assistant-drawer .overflow-y-auto, .overflow-y-auto');
      expect(scrollContainer).not.toBeNull();
      expect(scrollContainer!.contains(notice)).toBe(false);
      expect(notice).toBeVisible();
      expect(screen.getByLabelText('Message AI Assistant')).toHaveAttribute(
        'aria-describedby',
        notice.id
      );
      expect(screen.getByTestId('ai-privacy-policy-link')).toHaveAttribute('href', '/privacy-policy');
    };

    assertNoticeOutsideScrollArea();

    // 2. Seed a long persisted conversation, close, and reopen
    saveLocalTutorThread(threadKey, longHistory, null);
    rerender(
      <AskGeminiPanel
        challengeType="campaign"
        threadKey={threadKey}
        challengeTitle="Room 01 · The Poisoned Inbox"
        domain="Email Security"
        difficulty="Easy"
        roomId={1}
        isCompleted={false}
        presentation="drawer"
        open={false}
        onClose={vi.fn()}
      />
    );
    rerender(
      <AskGeminiPanel
        challengeType="campaign"
        threadKey={threadKey}
        challengeTitle="Room 01 · The Poisoned Inbox"
        domain="Email Security"
        difficulty="Easy"
        roomId={1}
        isCompleted={false}
        presentation="drawer"
        open={true}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByText(/Long message 10/)).toBeVisible();
    assertNoticeOutsideScrollArea();

    // 3. Inline presentation also pins notice outside scroll area
    cleanup();
    render(
      <AskGeminiPanel
        challengeType="general"
        threadKey="global:assistant"
        challengeTitle="AI Assistant"
        domain="General"
        difficulty="General"
        isCompleted={false}
        presentation="inline"
      />
    );
    assertNoticeOutsideScrollArea();
  });
});
