// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import {
  AI_ASSISTANT_PRIVACY_NOTICE,
  AskGeminiPanel,
} from '../src/components/AskGeminiPanel';
import { EligibilityGateScreen } from '../src/components/EligibilityGateScreen';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import {
  ELIGIBILITY_CONFIRMATION_LABEL,
  ELIGIBILITY_POLICY_VERSION,
} from '../shared/eligibility';
import { loadProgress, saveProgress, createEmptyProgress } from '../src/utils/storage';
import { setGlobalTheme } from '../src/utils/uiSettings';

const mockAuthState = {
  user: null as null | { uid: string; email: string; displayName: string; emailVerified: boolean },
  authReady: true,
  authAvailable: true,
  getFreshToken: vi.fn(async () => null as string | null),
  signInWithGoogle: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  signOutUser: vi.fn(),
  updateDisplayName: vi.fn(),
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    setMuted: vi.fn(),
    isMuted: () => false,
    click: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
    achievement: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
  },
}));

describe('Phase 1 Pre-Beta Privacy & Compliance UI Verification', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setGlobalTheme('dark');
    mockAuthState.user = null;
    mockAuthState.getFreshToken.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it('renders the 18+ EligibilityGateScreen with exact confirmation wording, disabled Continue button until checked, and pre-confirmation access to Legal Info and Support', () => {
    const onConfirm = vi.fn();
    const onOpenSupport = vi.fn();
    const onOpenSignIn = vi.fn();
    const onToggleTheme = vi.fn();

    render(
      <UiSettingsProvider>
        <EligibilityGateScreen
          checking={false}
          submitting={false}
          error={null}
          isAuthenticated={false}
          userEmail={null}
          userDisplayName={null}
          theme="dark"
          onToggleTheme={onToggleTheme}
          onConfirm={onConfirm}
          onOpenSupport={onOpenSupport}
          onOpenSignIn={onOpenSignIn}
          onSignOut={vi.fn()}
          onRetryCheck={vi.fn()}
        />
      </UiSettingsProvider>
    );

    const checkbox = screen.getByLabelText(ELIGIBILITY_CONFIRMATION_LABEL) as HTMLInputElement;
    expect(checkbox).toBeInTheDocument();
    expect(checkbox.checked).toBe(false);

    const continueBtn = screen.getByRole('button', { name: /Continue/i }) as HTMLButtonElement;
    expect(continueBtn.disabled).toBe(true);

    // Legal & Privacy Information modal accessible before confirming
    fireEvent.click(screen.getByRole('button', { name: /Legal & Privacy Information/i }));
    expect(
      screen.getByRole('dialog', { name: /Legal & Privacy Summary/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Google Gemini/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close legal information/i }));

    // Contact Support accessible before confirming
    fireEvent.click(screen.getByRole('button', { name: /Contact Support/i }));
    expect(onOpenSupport).toHaveBeenCalledTimes(1);

    // Dark/light theme toggle works on the gate
    const themeToggle = screen.getByRole('button', { name: /Switch to light mode/i });
    fireEvent.click(themeToggle);
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    // Checking the exact 18+ checkbox enables Continue
    fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(continueBtn.disabled).toBe(false);

    fireEvent.click(continueBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('blocks App entry until server-verified 18+ confirmation succeeds, preserves existing guest progress, and opens Support pre-confirmation', async () => {
    // Pre-populate guest progress to verify confirmation does not overwrite or delete it
    const existing = createEmptyProgress();
    existing.callsign = 'ExistingAnalyst';
    existing.completedRooms = {
      1: {
        roomId: 1,
        bestScore: 880,
        bestTimeSeconds: 95,
        hintsUsed: 0,
        attempts: 1,
        completedAt: '2026-12-10T10:00:00.000Z',
        verified: false,
      },
    };
    saveProgress(existing);

    let confirmed = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/eligibility/status')) {
        return new Response(
          JSON.stringify({
            eligible: confirmed,
            confirmedAt: confirmed ? '2026-12-20T12:00:00.000Z' : null,
            policyVersion: confirmed ? ELIGIBILITY_POLICY_VERSION : null,
            requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
            scope: 'guest',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/eligibility/confirm')) {
        confirmed = true;
        return new Response(
          JSON.stringify({
            eligible: true,
            confirmedAt: '2026-12-20T12:00:00.000Z',
            policyVersion: ELIGIBILITY_POLICY_VERSION,
            scope: 'guest',
            token: 'bre1.signed-test-guest-token',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/feedback/status')) {
        return new Response(JSON.stringify({ directDeliveryEnabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'none',
          dailyUsed: 0,
          dailyLimit: 2,
          monthlyUsed: 0,
          monthlyLimit: 5,
          allowedDifficulties: ['Easy', 'Medium'],
          entries: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    // Must display 18+ gate and NOT render gameplay navigation
    const checkbox = await screen.findByLabelText(ELIGIBILITY_CONFIRMATION_LABEL);
    expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).not.toBeInTheDocument();

    // Contact Support opens FeedbackModal even before confirming eligibility
    fireEvent.click(screen.getByRole('button', { name: /Contact Support/i }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close/i }));

    // Confirm eligibility -> enters application
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: /Continue/i }));

    expect(await screen.findByRole('navigation', { name: 'Primary navigation' })).toBeInTheDocument();

    // Existing progress was preserved
    const preserved = loadProgress();
    expect(preserved.callsign).toBe('ExistingAnalyst');
    expect(preserved.completedRooms[1]?.bestScore).toBe(880);
  });

  it('shows exact AI Assistant privacy notice across modes, keeps it accessible after messages without per-message re-confirmation, and defaults notes/draft opt-in controls to unchecked', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/tutor/chat')) {
        const parsed = init?.body ? JSON.parse(String(init.body)) : {};
        sentBodies.push(parsed);
        return new Response(
          JSON.stringify({
            reply: `Assistant reply #${sentBodies.length}`,
            mode: 'active_learning',
            challengeTitle: 'Phishing Inbox Triage',
            challengeType: parsed.challengeType,
            threadKey: 'global:assistant',
            tutorQuota: {
              unlimited: false,
              dailyUsed: sentBodies.length,
              dailyLimit: 10,
              monthlyUsed: sentBodies.length,
              monthlyLimit: 50,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    // 1. Campaign challenge mode: notice visible before first interaction, opt-in checkboxes unchecked by default
    const { rerender } = render(
      <AskGeminiPanel
        threadKey="campaign:1"
        challengeType="campaign"
        challengeTitle="Phishing Inbox Triage"
        domain="Phishing"
        difficulty="Easy"
        isCompleted={false}
        roomId={1}
        notes="My private campaign note"
        answerDraft="My private campaign draft"
      />
    );

    expect(await screen.findByText(AI_ASSISTANT_PRIVACY_NOTICE)).toBeInTheDocument();

    const includeNotesCheckbox = screen.getByLabelText(
      /Include my investigation notes/i
    ) as HTMLInputElement;
    const includeDraftCheckbox = screen.getByLabelText(
      /Include my current answer draft/i
    ) as HTMLInputElement;
    expect(includeNotesCheckbox.checked).toBe(false);
    expect(includeDraftCheckbox.checked).toBe(false);

    // Send first message WITHOUT checking opt-ins -> notes & answerDraft MUST NOT be sent
    fireEvent.change(screen.getByLabelText('Message AI Assistant'), {
      target: { value: 'What does SPF fail mean?' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message to AI Assistant' }));
    expect(await screen.findByText('Assistant reply #1')).toBeInTheDocument();

    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0].includeNotes).toBe(false);
    expect(sentBodies[0].includeAnswerDraft).toBe(false);
    const cp0 = (sentBodies[0].clientProgress ?? {}) as Record<string, unknown>;
    expect(cp0.notes).toBeUndefined();
    expect(cp0.answerDraft).toBeUndefined();

    // Notice stays accessible during subsequent conversations via Info toggle without blocking sending
    const privacyToggle = screen.getByRole('button', { name: /AI Privacy Notice/i });
    expect(privacyToggle).toBeInTheDocument();
    fireEvent.click(privacyToggle);
    expect(screen.getByText(AI_ASSISTANT_PRIVACY_NOTICE)).toBeInTheDocument();

    // Send second message WITH explicit opt-in for notes & draft -> included ONLY for this request, then reset to false!
    fireEvent.click(includeNotesCheckbox);
    fireEvent.click(includeDraftCheckbox);
    expect(includeNotesCheckbox.checked).toBe(true);
    expect(includeDraftCheckbox.checked).toBe(true);

    fireEvent.change(screen.getByLabelText('Message AI Assistant'), {
      target: { value: 'Check my notes and draft.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send message to AI Assistant' }));
    expect(await screen.findByText('Assistant reply #2')).toBeInTheDocument();

    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[1].includeNotes).toBe(true);
    expect(sentBodies[1].includeAnswerDraft).toBe(true);
    expect(sentBodies[1].clientProgress).toMatchObject({
      notes: 'My private campaign note',
      answerDraft: 'My private campaign draft',
    });

    // Opt-in checkboxes automatically reset to unchecked after the request so subsequent messages don't silently transmit private data
    await waitFor(() => {
      expect(includeNotesCheckbox.checked).toBe(false);
      expect(includeDraftCheckbox.checked).toBe(false);
    });

    // 2. General mode: privacy notice remains accessible, challenge-only notes/draft opt-in controls are hidden
    rerender(
      <AskGeminiPanel
        threadKey="general:assistant"
        challengeType="general"
        challengeTitle="AI Assistant"
        domain="General Cybersecurity"
        difficulty="Easy"
        isCompleted={false}
      />
    );
    expect(screen.queryByLabelText(/Include my investigation notes/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Include my current answer draft/i)).not.toBeInTheDocument();
    expect(screen.getByText(AI_ASSISTANT_PRIVACY_NOTICE)).toBeInTheDocument();
  });
});
