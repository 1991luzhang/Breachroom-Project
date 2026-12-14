// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AskGeminiPanel } from '../src/components/AskGeminiPanel';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { EvidenceExplorer } from '../src/components/EvidenceExplorer';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { TutorMarkdown } from '../src/components/TutorMarkdown';
import { ROOMS } from '../src/data/levels';
import type { DynamicChallengePublic, DynamicSessionDraft } from '../src/types/game';
import { buildDynamicTutorThreadKey, saveLocalTutorThread } from '../src/utils/tutorStorage';

const mockUser = {
  uid: 'uid-tutor-fe',
  email: 'analyst@example.com',
  displayName: 'Analyst',
  emailVerified: true,
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: mockUser,
    getFreshToken: async () => 'mock-id-token',
  }),
}));

vi.mock('../src/utils/firestoreSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/firestoreSync')>();
  return {
    ...actual,
    loadTutorThreadFromFirestore: vi.fn(async () => ({ thread: null, messages: [] })),
    saveTutorTurnToFirestore: vi.fn(async () => {}),
    clearTutorThreadInFirestore: vi.fn(async () => {}),
    deleteTutorThreadFromFirestore: vi.fn(async () => {}),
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

function makeMockDynamicChallenge(overrides: Partial<DynamicChallengePublic> = {}): DynamicChallengePublic {
  return {
    sessionId: '11111111-1111-4111-8111-111111111111',
    challengeId: '22222222-2222-4222-8222-222222222222',
    incidentId: 'INC-TUTOR-01',
    environment: 'Edge Firewall',
    severity: 'High',
    title: 'Asymmetric ACL Rule Shadowing',
    domain: 'Firewall & ACL Hardening',
    difficulty: 'Medium',
    briefing: 'HTTPS traffic to 10.20.30.40 drops silently.',
    objective: 'Identify the shadowing ACL entry.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Firewall Policy',
        category: 'ASA ACL',
        formatHint: 'config',
        content: 'access-list OUTSIDE_IN line 1 deny tcp any host 10.20.30.40 eq 443\naccess-list OUTSIDE_IN line 2 permit tcp any host 10.20.30.40 eq 443',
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
    savedToLibrary: true,
    ...overrides,
  };
}

describe('Ask Gemini Frontend Components & Integration', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders TutorMarkdown safely with clickable evidence citations, code copy, and stripped javascript links', () => {
    const onCite = vi.fn();
    render(
      <TutorMarkdown
        text={[
          'Inspect [ev-1:L2] and avoid [evil](javascript:alert(1)).',
          '```cisco',
          'show access-list OUTSIDE_IN',
          '```',
        ].join('\n')}
        knownArtifactIds={['ev-1']}
        onCiteEvidence={onCite}
      />
    );

    const citeBtn = screen.getByRole('button', { name: 'ev-1:L2' });
    fireEvent.click(citeBtn);
    expect(onCite).toHaveBeenCalledWith({ artifactId: 'ev-1', lineNumber: 2 });

    expect(screen.queryByRole('link', { name: 'evil' })).not.toBeInTheDocument();
    expect(screen.getByText(/avoid evil/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy code block' })).toBeInTheDocument();
  });

  it('handles active guided tutoring, SSE streaming, retry draft preservation, inline clear confirmation, and fullscreen Escape', async () => {
    const onCite = vi.fn();

    let failFirst = true;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (failFirst) {
        failFirst = false;
        return new Response(JSON.stringify({ error: 'Upstream hiccup', retryable: true }), {
          status: 502,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return makeSseResponse([
        {
          event: 'meta',
          data: {
            mode: 'active_learning',
            challengeTitle: 'ACL Lab',
            challengeType: 'dynamic',
            threadKey: 'dynamic:open-1',
          },
        },
        { event: 'delta', data: { text: 'Review line 1 on [ev-1:L2].' } },
        {
          event: 'done',
          data: {
            mode: 'active_learning',
            challengeTitle: 'ACL Lab',
            challengeType: 'dynamic',
            threadKey: 'dynamic:open-1',
            reply: 'Review line 1 on [ev-1:L2].',
            answer: 'Review line 1 on [ev-1:L2].',
          },
        },
      ]);
    });

    render(
      <AskGeminiPanel
        challengeType="dynamic"
        threadKey="dynamic:open-1"
        challengeTitle="ACL Lab"
        domain="Firewall"
        difficulty="Easy"
        sessionId="11111111-1111-4111-8111-111111111111"
        isCompleted={false}
        knownArtifactIds={['ev-1']}
        onCiteEvidence={onCite}
      />
    );

    expect(screen.queryByText(/Locked in Ranked Timed Mode/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Guided Tutor \(No Spoilers\)/)).toBeInTheDocument();

    const textarea = screen.getByLabelText('Ask Gemini about this challenge') as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Why does line 1 shadow line 2?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question to Ask Gemini' }));

    // Pre-stream error preserves draft in composer & shows Retry
    await waitFor(() => {
      expect(screen.getByText('Upstream hiccup')).toBeInTheDocument();
    });
    expect((screen.getByLabelText('Ask Gemini about this challenge') as HTMLTextAreaElement).value).toBe(
      'Why does line 1 shadow line 2?'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'ev-1:L2' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'ev-1:L2' }));
    expect(onCite).toHaveBeenCalledWith({ artifactId: 'ev-1', lineNumber: 2 });

    // Fullscreen modal + Escape close
    fireEvent.click(screen.getByRole('button', { name: 'Open Ask Gemini fullscreen' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Inline clear confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Clear Ask Gemini conversation' }));
    expect(screen.getByText(/Clear all Ask Gemini messages/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear' }));
    expect(screen.queryByRole('button', { name: 'ev-1:L2' })).not.toBeInTheDocument();
  });

  it('wires EvidenceExplorer per-line Ask Gemini and DynamicChallengeWorkspace cascade delete', async () => {
    const challenge = makeMockDynamicChallenge();
    const onAskAbout = vi.fn();
    const scrollIntoViewMock = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewMock;

    render(
      <EvidenceExplorer
        evidence={challenge.evidence}
        activeArtifactId="ev-1"
        onSelectArtifact={vi.fn()}
        bookmarkedIds={[]}
        onToggleBookmark={vi.fn()}
        markedLines={{}}
        onToggleMarkLine={vi.fn()}
        onAskGeminiAboutEvidence={onAskAbout}
        focusTarget={{ artifactId: 'ev-1', lineNumber: 2, nonce: 1 }}
      />
    );

    const lineAskBtn = screen.getByRole('button', { name: 'Ask Gemini about line 1' });
    fireEvent.click(lineAskBtn);
    expect(onAskAbout).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: 'ev-1',
        label: 'Firewall Policy',
        lineNumber: 1,
      })
    );

    cleanup();

    // DynamicChallengeWorkspace integration + single AskGeminiPanel + line click attaches evidence
    const threadKey = buildDynamicTutorThreadKey(challenge.challengeId!);
    saveLocalTutorThread(
      threadKey,
      [
        {
          id: 'm1',
          role: 'assistant',
          text: 'Check [ev-1:L2].',
          createdAt: new Date().toISOString(),
          mode: 'active_learning',
        },
      ],
      mockUser.uid
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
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
            tutorQuota: { unlimited: false, dailyUsed: 0, dailyLimit: 15, monthlyUsed: 0, monthlyLimit: 150 },
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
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
            summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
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

    const draft: DynamicSessionDraft = {
      difficulty: 'Medium',
      selectedDomain: 'Firewall & ACL Hardening',
      challenge,
      answer: '',
      answerFormat: 'freeform',
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      evaluation: null,
    };

    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        draft={draft}
        onDraftChange={vi.fn()}
      />
    );

    // Click line 1 Bot trigger -> mounts SINGLE AskGeminiPanel with focused chip
    fireEvent.click(screen.getByRole('button', { name: 'Ask Gemini about line 1' }));
    await waitFor(() => {
      expect(screen.getAllByLabelText('Ask Gemini Cybersecurity Tutor')).toHaveLength(1);
    });
    expect(screen.getByText(/Focused: Firewall Policy \(Line 1\)/)).toBeInTheDocument();
  });

  it('opens Ask Gemini drawer in Campaign RoomWorkspace cleanly', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          authenticated: true,
          tier: 'free',
          status: 'active',
          dailyUsed: 0,
          dailyLimit: 5,
          monthlyUsed: 0,
          monthlyLimit: 30,
          tutorQuota: { unlimited: false, dailyUsed: 0, dailyLimit: 15, monthlyUsed: 0, monthlyLimit: 150 },
          allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
          currentPeriodEnd: null,
        }),
        { status: 200 }
      )
    );

    render(
      <RoomWorkspace
        room={ROOMS[0]}
        muted={true}
        onToggleMute={vi.fn()}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn(() => [])}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Ask Gemini' }));
    await waitFor(() => {
      expect(screen.getByLabelText('Ask Gemini Cybersecurity Tutor')).toBeInTheDocument();
    });
    expect(screen.getByText(/Conceptual Guidance Only \(Competitive Room\)/)).toBeInTheDocument();
  });

  it('renders identical shared Ask Gemini primary button across Campaign Mode and Dynamic Challenge Mode on desktop and mobile', () => {
    const challenge = makeMockDynamicChallenge();
    const draft: DynamicSessionDraft = {
      difficulty: 'Medium',
      selectedDomain: 'Firewall & ACL Hardening',
      challenge,
      answer: '',
      answerFormat: 'freeform',
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      evaluation: null,
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ authenticated: true, tier: 'free', status: 'active' }), {
        status: 200,
      })
    );

    for (const mobileMatches of [false, true]) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        value: vi.fn().mockImplementation((query: string) => ({
          matches: query.includes('max-width: 1023px') ? mobileMatches : false,
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          addListener: vi.fn(),
          removeListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })),
      });

      const campaignView = render(
        <RoomWorkspace
          room={ROOMS[0]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn(() => [])}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      );
      const campaignPrimaryTriggers = campaignView.container.querySelectorAll(
        'button[data-ask-gemini-trigger="primary"]'
      );
      expect(campaignPrimaryTriggers).toHaveLength(1);
      const campaignBtn = campaignPrimaryTriggers[0] as HTMLButtonElement;
      const campaignLabel = campaignBtn.textContent?.trim();
      const campaignClass = campaignBtn.className;
      campaignView.unmount();

      const dynamicView = render(
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
          draft={draft}
          onDraftChange={vi.fn()}
        />
      );
      const dynamicPrimaryTriggers = dynamicView.container.querySelectorAll(
        'button[data-ask-gemini-trigger="primary"]'
      );
      expect(dynamicPrimaryTriggers).toHaveLength(1);
      const dynamicBtn = dynamicPrimaryTriggers[0] as HTMLButtonElement;

      expect(dynamicBtn.textContent?.trim()).toBe('Ask Gemini');
      expect(campaignLabel).toBe('Ask Gemini');
      expect(dynamicBtn.className).toBe(campaignClass);
      expect(dynamicBtn.querySelector('svg')).toBeTruthy();
      expect(dynamicBtn.getAttribute('aria-pressed')).toBe('false');
      dynamicView.unmount();
    }
  });

  it('displays a dismissible quota notice and preserves the typed question draft on Academy provider_daily_quota', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          error:
            'Ask Gemini has reached its daily AI model limit (estimated reset in ~15m). Your question draft was preserved and no tutor quota was deducted—progressive hints, deterministic grading, and the official solution walkthrough remain available.',
          errorCode: 'provider_daily_quota',
          retryable: false,
          retryAfterSeconds: 900,
        }),
        {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );

    render(
      <AskGeminiPanel
        challengeType="academy"
        threadKey="academy:aaa-04"
        challengeId="aaa-04"
        challengeTitle="RADIUS Privilege Escalation"
        domain="AAA & Identity"
        difficulty="Medium"
        isCompleted={false}
        knownArtifactIds={['ev-1']}
      />
    );

    const textarea = screen.getByLabelText('Ask Gemini about this challenge') as HTMLTextAreaElement;
    fireEvent.change(textarea, {
      target: { value: 'How does Cisco-AVPair shell:priv-lvl=15 work?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send question to Ask Gemini' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/daily AI model limit/i);
    expect(alert).toHaveTextContent(/progressive hints, deterministic grading/i);
    expect(alert.className).toContain('bg-amber-950/40');

    // Question draft remains intact in the composer so the learner never loses their input
    expect(
      (screen.getByLabelText('Ask Gemini about this challenge') as HTMLTextAreaElement).value
    ).toBe('How does Cisco-AVPair shell:priv-lvl=15 work?');

    // Learner can dismiss the notice cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss tutor notice' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
