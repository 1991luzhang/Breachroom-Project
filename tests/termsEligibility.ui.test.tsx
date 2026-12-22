// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  MINIMUM_AGE_REQUIREMENT,
  type UserLegalAcceptanceRecord,
} from '../shared/eligibility';
import App from '../src/App';
import { TermsEligibilityView } from '../src/components/TermsEligibilityView';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import { ROOMS } from '../src/data/levels';
import { GUEST_ELIGIBILITY_STORAGE_KEY } from '../src/utils/eligibilityTransport';
import { soundFX } from '../src/utils/sound';
import { createEmptyProgress, saveProgress } from '../src/utils/storage';
import {
  DEFAULT_UI_SETTINGS,
  setGlobalMuted,
  setGlobalTheme,
  syncUiSettingsFromStorage,
} from '../src/utils/uiSettings';
import {
  makeEligibilityAcceptJson,
  makeEligibilityStatusJson,
} from './helpers/eligibilityTestHelper';

let mockUser: User | null = null;
const mockLoadLegalAcceptanceFromFirestore = vi.fn<
  (user: User) => Promise<UserLegalAcceptanceRecord | null>
>(async () => null);
const mockSaveLegalAcceptanceToFirestore = vi.fn(async () => {});

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    accountDisplayName: mockUser?.displayName ?? null,
    displayNameSource: 'provider',
    providerDisplayName: mockUser?.displayName ?? null,
    getFreshToken: vi.fn(async () => (mockUser ? 'mock-token-p16' : null)),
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
  loadLegalAcceptanceFromFirestore: (user: User) => mockLoadLegalAcceptanceFromFirestore(user),
  saveLegalAcceptanceToFirestore: (...args: unknown[]) =>
    mockSaveLegalAcceptanceToFirestore(...(args as [])),
}));

describe('Phase 1.5 & 1.6 — Terms Acceptance & Age Eligibility UI and Persistence', () => {
  beforeEach(() => {
    mockUser = null;
    mockLoadLegalAcceptanceFromFirestore.mockReset().mockResolvedValue(null);
    mockSaveLegalAcceptanceToFirestore.mockReset().mockResolvedValue(undefined);
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    setGlobalTheme(DEFAULT_UI_SETTINGS.theme);
    setGlobalMuted(DEFAULT_UI_SETTINGS.muted);
    soundFX.setMuted(false);
    syncUiSettingsFromStorage();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/eligibility/status')) {
          return new Response(
            JSON.stringify(makeEligibilityStatusJson({ eligible: false, scope: 'guest' })),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/eligibility/accept')) {
          return new Response(JSON.stringify(makeEligibilityAcceptJson('guest')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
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

  it('renders both mandatory unchecked checkboxes, keeps Continue disabled until both are selected, displays Phase 1.6 persistence copy, and collects no personal documents or DOB', () => {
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

    // No DOB / date / ID / text inputs
    expect(document.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0);

    // Accurate Phase 1.6 guest persistence copy (removed temporary Phase 1.5 wording)
    const note = screen.getByTestId('eligibility-persistence-note').textContent || '';
    expect(note).toContain('current browser session');
    expect(note).not.toContain('temporarily for this screen');

    // Legal links present with stable hrefs
    const termsLink = screen.getByTestId('eligibility-terms-link');
    const privacyLink = screen.getByTestId('eligibility-privacy-link');
    expect(termsLink).toHaveAttribute('href', '/terms-of-service');
    expect(privacyLink).toHaveAttribute('href', '/privacy-policy');

    fireEvent.click(termsLink);
    fireEvent.click(privacyLink);
    expect(onOpenTerms).toHaveBeenCalledTimes(1);
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);

    // Signed-in copy describes account persistence
    rerender(
      <TermsEligibilityView
        ageConfirmed={false}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={false}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
        accountEmail="signedin@breachroom.test"
      />
    );
    expect(screen.getByTestId('eligibility-persistence-note').textContent).toContain(
      'saved to your signed-in account'
    );

    // Only age checked -> still disabled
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

    // Only terms checked -> still disabled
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

    // Both checked -> enabled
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

    // Submitting & error state
    rerender(
      <TermsEligibilityView
        ageConfirmed={true}
        onAgeConfirmedChange={vi.fn()}
        termsAccepted={true}
        onTermsAcceptedChange={vi.fn()}
        onContinue={onContinue}
        onOpenTermsOfService={onOpenTerms}
        onOpenPrivacyPolicy={onOpenPrivacy}
        isSubmitting={true}
        errorMessage="Server confirmation failed."
      />
    );
    expect(screen.getByTestId('eligibility-continue-btn')).toBeDisabled();
    expect(screen.getByTestId('eligibility-continue-btn')).toHaveTextContent('Confirming...');
    expect(screen.getByTestId('eligibility-submit-error')).toHaveTextContent(
      'Server confirmation failed.'
    );
  });

  it('presents the gate before gameplay and AI Assistant for guests, preserves essential controls and checkboxes across legal pages, stores guest token in sessionStorage only, and preserves pre-existing progress', async () => {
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

    // Wait for session verification to present the gate; Home gameplay & AI Assistant NOT accessible yet
    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(screen.queryByRole('heading', { name: 'Think Like a Defender.' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Primary navigation' })).toBeNull();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeNull();

    const ageCheckbox = screen.getByTestId('eligibility-age-checkbox') as HTMLInputElement;
    const termsCheckbox = screen.getByTestId('eligibility-terms-checkbox') as HTMLInputElement;
    const continueBtn = screen.getByTestId('eligibility-continue-btn') as HTMLButtonElement;
    expect(ageCheckbox.checked).toBe(false);
    expect(termsCheckbox.checked).toBe(false);
    expect(continueBtn).toBeDisabled();

    // Essential controls remain accessible before Continue: Theme toggle, Auth Sign In, Contact Support
    fireEvent.click(screen.getByTestId('global-theme-toggle'));
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeVisible();
    });
    fireEvent.click(screen.getByRole('button', { name: /Close sign in dialog/i }));

    fireEvent.click(screen.getByRole('button', { name: /Report a Bug/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeVisible();
    });
    fireEvent.click(screen.getByRole('button', { name: /Close feedback dialog/i }));

    // Check first box only, open Terms of Use & Privacy Policy, verify checkbox stays checked & not accepted
    fireEvent.click(ageCheckbox);
    expect(ageCheckbox.checked).toBe(true);
    expect(continueBtn).toBeDisabled();

    fireEvent.click(screen.getByTestId('eligibility-terms-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeVisible();
    });
    expect(screen.getByTestId('eligibility-gate-screen').closest('[aria-hidden="true"]')).toBeTruthy();
    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect((screen.getByTestId('eligibility-age-checkbox') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('eligibility-terms-checkbox') as HTMLInputElement).checked).toBe(false);

    // Open Privacy Policy from gate link and close
    fireEvent.click(screen.getByTestId('eligibility-privacy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeVisible();
    });
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });

    // Select second box -> Continue becomes enabled; guest token stored in sessionStorage only (never localStorage)
    const storageBeforeContinue = JSON.stringify(window.localStorage);
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    expect(screen.getByTestId('eligibility-continue-btn')).toBeEnabled();
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });
    expect(window.localStorage.getItem(GUEST_ELIGIBILITY_STORAGE_KEY)).toBeNull();
    expect(JSON.stringify(window.localStorage)).toBe(storageBeforeContinue);
    expect(window.sessionStorage.getItem(GUEST_ELIGIBILITY_STORAGE_KEY)).toContain('bre1.test.token');

    // Home, gameplay nav, AI Assistant, and pre-existing progress are now accessible
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByText(ROOMS[0].title)).toBeVisible();
    });
    expect(screen.getByText(/950 pts/i)).toBeVisible();
  });

  it('persists authenticated acceptance to server + Firestore and bypasses the gate on returning sessions', async () => {
    mockUser = {
      uid: 'auth-p16-user',
      email: 'defender16@breachroom.test',
      displayName: 'Defender16',
      emailVerified: true,
    } as unknown as User;

    let serverAccepted = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/eligibility/status')) {
          return new Response(
            JSON.stringify(makeEligibilityStatusJson({ eligible: serverAccepted, scope: 'user' })),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/eligibility/accept')) {
          serverAccepted = true;
          return new Response(JSON.stringify(makeEligibilityAcceptJson('user')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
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
                tutorQuota: { unlimited: false, dailyUsed: 0, dailyLimit: 25, monthlyUsed: 0, monthlyLimit: 300 },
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

    // Check both boxes -> Continue -> authenticates into Home via authoritative server endpoint only
    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });
    expect(mockSaveLegalAcceptanceToFirestore).not.toHaveBeenCalled();

    // Remount (new session) -> serverStatus.eligible === true bypasses gate automatically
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

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByText(/980 pts/i)).toBeVisible();
    });
  });

  it('does not auto-accept from client Firestore, surfaces verification failures with explicit retry, and stays gated on server error or 403 eligibility_required', async () => {
    mockUser = {
      uid: 'auth-p16-fs-fallback',
      email: 'fallback@breachroom.test',
      displayName: 'FallbackUser',
      emailVerified: true,
    } as unknown as User;

    // Even if a client-readable Firestore doc existed, client must NOT self-attest to server
    mockLoadLegalAcceptanceFromFirestore.mockResolvedValueOnce({
      uid: 'auth-p16-fs-fallback',
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      acceptedAt: '2026-12-21T10:00:00.000Z',
    });

    const acceptCalls: number[] = [];
    let statusAttempt = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/eligibility/status')) {
          statusAttempt += 1;
          if (statusAttempt === 1) {
            return new Response(
              JSON.stringify({ error: 'Eligibility storage temporarily unavailable.' }),
              { status: 503, headers: { 'Content-Type': 'application/json' } }
            );
          }
          return new Response(
            JSON.stringify(makeEligibilityStatusJson({ eligible: false, scope: 'user' })),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/eligibility/accept')) {
          acceptCalls.push(1);
          return new Response(JSON.stringify(makeEligibilityAcceptJson('user')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ directDeliveryEnabled: false, progress: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const fsRender = render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    // 503 failure shows retry card (never blank, never infinite spinner, never accepted)
    expect(await screen.findByTestId('eligibility-verify-error')).toBeVisible();
    expect(screen.getByTestId('eligibility-verify-error')).toHaveTextContent(
      'Eligibility storage temporarily unavailable.'
    );
    expect(screen.queryByRole('heading', { name: 'Think Like a Defender.' })).toBeNull();
    expect(acceptCalls).toHaveLength(0);

    // Retry succeeds with eligible: false -> shows checkbox gate (does NOT auto-accept via Firestore)
    fireEvent.click(screen.getByTestId('eligibility-verify-retry-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(acceptCalls).toHaveLength(0);
    fsRender.unmount();

    // Now test guest: server returns 400 error on accept -> stays gated; later 403 eligibility_required bounces back
    mockUser = null;
    let shouldFailAccept = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/eligibility/status')) {
          return new Response(
            JSON.stringify(makeEligibilityStatusJson({ eligible: false, scope: 'guest' })),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/eligibility/accept')) {
          if (shouldFailAccept) {
            return new Response(JSON.stringify({ error: 'Age confirmation is required.' }), {
              status: 400,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify(makeEligibilityAcceptJson('guest')), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/api/academy/catalog')) {
          return new Response(JSON.stringify({ topics: [], challenges: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ directDeliveryEnabled: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });

    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    expect(await screen.findByTestId('eligibility-submit-error')).toHaveTextContent(
      'Age confirmation is required.'
    );
    expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();

    // Retry succeeds -> enters Home
    shouldFailAccept = false;
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    });
    expect(window.sessionStorage.getItem(GUEST_ELIGIBILITY_STORAGE_KEY)).toBeTruthy();

    // Emulating a server 403 eligibility_required via fetchJsonWithTimeout bounces back to gate & clears guest token
    const { fetchJsonWithTimeout } = await import('../src/utils/fetchWithTimeout');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: 'Policy confirmation updated.',
            errorCode: ELIGIBILITY_ERROR_CODE,
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    await fetchJsonWithTimeout('/api/campaign/rooms/1/verify', { method: 'POST' });

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(window.sessionStorage.getItem(GUEST_ELIGIBILITY_STORAGE_KEY)).toBeNull();
  });
});
