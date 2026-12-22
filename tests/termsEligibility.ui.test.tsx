// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
} from '../shared/eligibility';
import App from '../src/App';
import { TermsEligibilityView } from '../src/components/TermsEligibilityView';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import { ROOMS } from '../src/data/levels';
import { generateDynamicChallengeStream } from '../src/utils/dynamicChallenges';
import {
  emitEligibilityRequired,
  onEligibilityRequired,
  readGuestEligibilitySession,
  writeGuestEligibilitySession,
} from '../src/utils/eligibilityTransport';
import * as firestoreSync from '../src/utils/firestoreSync';
import { soundFX } from '../src/utils/sound';
import { streamTutorQuestion } from '../src/utils/tutorClient';
import { createEmptyProgress, saveProgress } from '../src/utils/storage';
import {
  DEFAULT_UI_SETTINGS,
  setGlobalMuted,
  setGlobalTheme,
  syncUiSettingsFromStorage,
} from '../src/utils/uiSettings';
import {
  createMockEligibilityFetchState,
  tryHandleEligibilityMockFetch,
  type MockEligibilityFetchState,
} from './helpers/eligibilityTestHelper';

let mockUser: User | null = null;

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    accountDisplayName: mockUser?.displayName ?? null,
    displayNameSource: 'provider',
    providerDisplayName: mockUser?.displayName ?? null,
    getFreshToken: vi.fn(async () => (mockUser ? `token-${mockUser.uid}` : null)),
    signInWithGoogle: vi.fn(),
    signInWithEmail: vi.fn(),
    signUpWithEmail: vi.fn(),
    sendPasswordReset: vi.fn(),
    signOutUser: vi.fn(async () => {
      mockUser = null;
    }),
    updateAccountDisplayName: vi.fn(),
    resetAccountDisplayNameToProvider: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../src/utils/firestoreSync', () => ({
  syncCampaignSummaryToFirestore: vi.fn(async () => {}),
  syncRoomCompletionToFirestore: vi.fn(async () => {}),
  syncUserProfileToFirestore: vi.fn(async () => {}),
  loadTutorThreadFromFirestore: vi.fn(async () => ({ thread: null, messages: [] })),
  saveTutorTurnToFirestore: vi.fn(async () => {}),
  clearTutorThreadInFirestore: vi.fn(async () => {}),
}));

describe('Phase 1.5 & 1.6 — Persistent Terms Acceptance & Age Eligibility UI', () => {
  let eligibilityState: MockEligibilityFetchState;

  beforeEach(() => {
    mockUser = null;
    eligibilityState = createMockEligibilityFetchState();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    setGlobalTheme(DEFAULT_UI_SETTINGS.theme);
    setGlobalMuted(DEFAULT_UI_SETTINGS.muted);
    soundFX.setMuted(false);
    syncUiSettingsFromStorage();
    vi.clearAllMocks();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const elig = tryHandleEligibilityMockFetch(input, init, eligibilityState, () =>
          mockUser ? mockUser.uid : null
        );
        if (elig) return elig;
        return new Response(JSON.stringify({ directDeliveryEnabled: false, progress: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('renders both mandatory unchecked checkboxes, keeps Continue disabled until both are selected, and collects no personal documents or DOB', () => {
    const onContinue = vi.fn();
    const onOpenTerms = vi.fn();
    const onOpenPrivacy = vi.fn();

    const { rerender } = render(
      <TermsEligibilityView
        ageConfirmed={false}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={false}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
      />
    );

    const ageCheckbox = screen.getByRole('checkbox', {
      name: 'I confirm that I am at least 18 years old.',
    }) as HTMLInputElement;
    const termsCheckbox = screen.getByRole('checkbox', {
      name: 'I agree to the Terms of Use and acknowledge the Privacy Policy.',
    }) as HTMLInputElement;
    const continueBtn = screen.getByTestId('eligibility-continue-btn') as HTMLButtonElement;

    expect(ageCheckbox.checked).toBe(false);
    expect(termsCheckbox.checked).toBe(false);
    expect(continueBtn).toBeDisabled();
    expect(document.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0);

    // Phase 1.6 replaced temporary in-memory disclaimer copy
    expect(document.body.textContent).not.toContain('does not save permanent consent records');

    const termsLink = screen.getByTestId('eligibility-terms-link');
    const privacyLink = screen.getByTestId('eligibility-privacy-link');
    expect(termsLink).toHaveAttribute('href', '/terms-of-service');
    expect(privacyLink).toHaveAttribute('href', '/privacy-policy');

    fireEvent.click(termsLink);
    fireEvent.click(privacyLink);
    expect(onOpenTerms).toHaveBeenCalledTimes(1);
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);

    rerender(
      <TermsEligibilityView
        ageConfirmed={true}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={false}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
      />
    );
    expect(screen.getByTestId('eligibility-continue-btn')).toBeDisabled();

    rerender(
      <TermsEligibilityView
        ageConfirmed={false}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={true}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
      />
    );
    expect(screen.getByTestId('eligibility-continue-btn')).toBeDisabled();

    rerender(
      <TermsEligibilityView
        ageConfirmed={true}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={true}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
      />
    );
    const enabledBtn = screen.getByTestId('eligibility-continue-btn');
    expect(enabledBtn).toBeEnabled();
    fireEvent.click(enabledBtn);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it('persists guest opaque token in sessionStorage (zero localStorage consent keys), sends explicit versions, and preserves pre-existing guest progress', async () => {
    const seededProgress = createEmptyProgress('guest-existing');
    seededProgress.callsign = 'PreExistingGuest';
    seededProgress.completedRooms[1] = {
      roomId: 1,
      bestScore: 950,
      bestTimeSeconds: 45,
      hintsUsed: 0,
      attempts: 1,
      evaluatedAttempts: 1,
      outcome: 'solved',
      firstAttemptSuccess: true,
      forfeited: false,
      completedAt: new Date().toISOString(),
      verified: false,
    };
    saveProgress(seededProgress, null);

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(screen.queryByRole('heading', { name: 'Think Like a Defender.' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeNull();

    // Essential controls remain accessible before acceptance
    fireEvent.click(screen.getByTestId('global-theme-toggle'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeVisible();
    });
    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect((screen.getByTestId('eligibility-age-checkbox') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('eligibility-terms-checkbox') as HTMLInputElement).checked).toBe(false);

    const localStorageBefore = JSON.stringify(window.localStorage);
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });

    // Explicit policy versions sent to POST /api/eligibility/accept
    expect(eligibilityState.acceptPayloads).toHaveLength(1);
    expect(eligibilityState.acceptPayloads[0]).toEqual({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });

    // Stored in sessionStorage ONLY, zero localStorage consent keys
    expect(window.sessionStorage.getItem('breachroom_guest_eligibility_v1')).toContain(
      eligibilityState.guestToken
    );
    expect(JSON.stringify(window.localStorage)).toBe(localStorageBefore);

    // Pre-existing guest progress preserved
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByText(ROOMS[0].title)).toBeVisible();
    });
    expect(screen.getByText(/950 pts/i)).toBeVisible();
  });

  it('defers protected Firestore gameplay sync until authenticated server acceptance succeeds, and skips gate on reload once persisted', async () => {
    mockUser = {
      uid: 'auth-p16-user',
      email: 'defender16@breachroom.test',
      displayName: 'Defender16',
      emailVerified: true,
    } as unknown as User;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const elig = tryHandleEligibilityMockFetch(input, init, eligibilityState, () =>
          mockUser ? mockUser.uid : null
        );
        if (elig) return elig;
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return new Response(
            JSON.stringify({
              progress: {
                uid: 'auth-p16-user',
                callsign: 'AuthDefender16',
                completedRooms: {
                  1: {
                    roomId: 1,
                    bestScore: 980,
                    bestTimeSeconds: 30,
                    hintsUsed: 0,
                    attempts: 1,
                    evaluatedAttempts: 1,
                    outcome: 'solved',
                    firstAttemptSuccess: true,
                    forfeited: false,
                    completedAt: new Date().toISOString(),
                    verified: true,
                  },
                },
                unlockedAchievements: [],
                readIntelIds: [],
                leaderboardHidden: false,
              },
              entitlement: {
                authenticated: true,
                tier: 'free',
                status: 'active',
                dailyUsed: 0,
                dailyLimit: 5,
                monthlyUsed: 0,
                monthlyLimit: 30,
                tutorQuota: {
                  unlimited: false,
                  dailyUsed: 0,
                  dailyLimit: 25,
                  monthlyUsed: 0,
                  monthlyLimit: 300,
                },
                allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
                currentPeriodEnd: null,
              },
              leaderboardRank: null,
              totalRankedPlayers: 0,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ directDeliveryEnabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const firstRender = render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(screen.getByTestId('eligibility-account-context')).toHaveTextContent(
      'defender16@breachroom.test'
    );

    // Before server-confirmed acceptance: protected Firestore gameplay writes MUST NOT have fired
    expect(firestoreSync.syncCampaignSummaryToFirestore).not.toHaveBeenCalled();
    expect(firestoreSync.syncRoomCompletionToFirestore).not.toHaveBeenCalled();

    // Accept explicitly -> server persists -> deferred Firestore mirror flushes
    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });
    await waitFor(() => {
      expect(firestoreSync.syncCampaignSummaryToFirestore).toHaveBeenCalledTimes(1);
      expect(firestoreSync.syncRoomCompletionToFirestore).toHaveBeenCalledTimes(1);
    });

    // Remounting (simulating page reload) skips the gate automatically because server has persisted acceptance
    firstRender.unmount();
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });
    expect(screen.queryByTestId('eligibility-gate-screen')).toBeNull();
  });

  it('fails closed on 503 eligibility verification outage with Retry Verification and immediately re-gates on mid-session 403 eligibility_required', async () => {
    eligibilityState.failStatus = true;

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-error-screen')).toBeVisible();
    });
    expect(screen.queryByRole('heading', { name: 'Think Like a Defender.' })).toBeNull();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeNull();

    // Recover server and click Retry Verification -> displays gate
    eligibilityState.failStatus = false;
    fireEvent.click(screen.getByTestId('eligibility-retry-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });

    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });

    // Mid-session 403 eligibility_required immediately returns user to the gate with re-acceptance notice
    emitEligibilityRequired({
      error: 'Policy updated.',
      errorCode: ELIGIBILITY_ERROR_CODE,
      scope: 'guest',
      reason: 'outdated_policy',
      requiredTermsVersion: '2027-01-01-v2',
      requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
      minimumAge: 18,
      requiresReacceptance: true,
    });

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(screen.getByTestId('eligibility-reacceptance-notice')).toBeVisible();
    expect((screen.getByTestId('eligibility-age-checkbox') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('eligibility-terms-checkbox') as HTMLInputElement).checked).toBe(false);
  });

  it('emits canonical EligibilityRequiredErrorPayload exactly once (no duplicates) on 403 expired eligibility in AI Assistant & Dynamic Challenge streams and preserves normal streaming', async () => {
    const received: Array<Record<string, unknown>> = [];
    const unsubscribe = onEligibilityRequired((payload) => {
      received.push(payload as unknown as Record<string, unknown>);
    });

    try {
      // Seed expired guest token in sessionStorage
      writeGuestEligibilitySession({
        token: 'expired-guest-token-abcdefghijklmnopqrstuvwxyz',
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        acceptedAt: '2026-12-20T00:00:00.000Z',
        expiresAt: '2026-12-21T00:00:00.000Z',
      });

      const expiredGuestPayload = {
        error: 'Your guest eligibility confirmation has expired. Please confirm again to continue.',
        errorCode: ELIGIBILITY_ERROR_CODE,
        scope: 'guest' as const,
        reason: 'invalid_or_expired_guest_token' as const,
        requiredTermsVersion: CURRENT_TERMS_VERSION,
        requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
        minimumAge: 18,
        requiresReacceptance: false,
      };

      // 1. AI Assistant stream receives HTTP 403 expired guest eligibility -> emits ONCE and clears guest sessionStorage
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify(expiredGuestPayload), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          })
        )
      );

      await expect(
        streamTutorQuestion({
          challengeType: 'general',
          question: 'Explain DNSSEC',
          history: [],
        })
      ).rejects.toMatchObject({ status: 403, errorCode: ELIGIBILITY_ERROR_CODE });

      expect(received).toHaveLength(1);
      expect(received[0]).toEqual(expiredGuestPayload);
      expect(readGuestEligibilitySession()).toBeNull();

      // 2. Dynamic Challenge stream receives HTTP 403 outdated authenticated policy -> emits ONCE (total 2)
      const outdatedUserPayload = {
        error: 'Terms of Use have been updated. Please confirm to continue.',
        errorCode: ELIGIBILITY_ERROR_CODE,
        scope: 'user' as const,
        reason: 'outdated_policy' as const,
        requiredTermsVersion: '2027-01-01-v2',
        requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
        minimumAge: 18,
        requiresReacceptance: true,
      };

      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(JSON.stringify(outdatedUserPayload), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          })
        )
      );

      await expect(
        generateDynamicChallengeStream({ difficulty: 'Easy', domain: 'Any Domain' }, 'mock-token')
      ).rejects.toMatchObject({ status: 403, errorCode: ELIGIBILITY_ERROR_CODE });

      expect(received).toHaveLength(2);
      expect(received[1]).toEqual(outdatedUserPayload);

      // 3. Normal HTTP 200 SSE streaming continues working cleanly for AI Assistant without emitting eligibility errors
      const encoder = new TextEncoder();
      const sseBody = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(
              `event: delta\ndata: ${JSON.stringify({ text: 'DNSSEC adds cryptographic signatures.' })}\n\n` +
                `event: done\ndata: ${JSON.stringify({ reply: 'DNSSEC adds cryptographic signatures.', mode: 'active_learning' })}\n\n`
            )
          );
          controller.close();
        },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(async () =>
          new Response(sseBody, {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          })
        )
      );

      const deltas: string[] = [];
      const tutorRes = await streamTutorQuestion(
        {
          challengeType: 'general',
          question: 'Explain DNSSEC',
          history: [],
        },
        { callbacks: { onDelta: (d) => deltas.push(d) } }
      );
      expect(tutorRes.reply).toBe('DNSSEC adds cryptographic signatures.');
      expect(deltas).toEqual(['DNSSEC adds cryptographic signatures.']);
      expect(received).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });
});
