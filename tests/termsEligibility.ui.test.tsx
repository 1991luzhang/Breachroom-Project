// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { TermsEligibilityView } from '../src/components/TermsEligibilityView';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import { ROOMS } from '../src/data/levels';
import { soundFX } from '../src/utils/sound';
import { createEmptyProgress, saveProgress } from '../src/utils/storage';
import {
  DEFAULT_UI_SETTINGS,
  setGlobalMuted,
  setGlobalTheme,
  syncUiSettingsFromStorage,
} from '../src/utils/uiSettings';

let mockUser: User | null = null;

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    accountDisplayName: mockUser?.displayName ?? null,
    displayNameSource: 'provider',
    providerDisplayName: mockUser?.displayName ?? null,
    getFreshToken: vi.fn(async () => (mockUser ? 'mock-token-p15' : null)),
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

describe('Phase 1.5 — Terms Acceptance & Age Eligibility UI', () => {
  beforeEach(() => {
    mockUser = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    setGlobalTheme(DEFAULT_UI_SETTINGS.theme);
    setGlobalMuted(DEFAULT_UI_SETTINGS.muted);
    soundFX.setMuted(false);
    syncUiSettingsFromStorage();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ directDeliveryEnabled: false, progress: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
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

    // No DOB / date / ID / text inputs
    expect(document.querySelectorAll('input:not([type="checkbox"])')).toHaveLength(0);

    // Legal links present with stable hrefs
    const termsLink = screen.getByTestId('eligibility-terms-link');
    const privacyLink = screen.getByTestId('eligibility-privacy-link');
    expect(termsLink).toHaveAttribute('href', '/terms-of-service');
    expect(privacyLink).toHaveAttribute('href', '/privacy-policy');

    fireEvent.click(termsLink);
    fireEvent.click(privacyLink);
    expect(onOpenTerms).toHaveBeenCalledTimes(1);
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);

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
  });

  it('presents the gate before gameplay and AI Assistant for guests, preserves essential info/support/auth/theme access, preserves checkbox selections across legal pages, and preserves pre-existing user progress', async () => {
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

    // Eligibility screen shown immediately; Home gameplay & AI Assistant NOT accessible yet
    expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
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
    // Opening link must not toggle the Terms checkbox or bypass gate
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
    expect((screen.getByTestId('eligibility-age-checkbox') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('eligibility-terms-checkbox') as HTMLInputElement).checked).toBe(false);

    // Select second box -> Continue becomes enabled; verify no consent keys stored in localStorage
    const storageBeforeContinue = JSON.stringify(window.localStorage);
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    expect(screen.getByTestId('eligibility-continue-btn')).toBeEnabled();
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    // Temporary in-memory only -> localStorage gains zero consent records
    expect(window.localStorage.getItem('breachroom_eligibility')).toBeNull();
    expect(JSON.stringify(window.localStorage)).toBe(storageBeforeContinue);

    // Home, gameplay nav, AI Assistant, and pre-existing progress are now accessible
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    expect(screen.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByText(ROOMS[0].title)).toBeVisible();
    });
    expect(screen.getByText(/950 pts/i)).toBeVisible();
  });

  it('applies the exact same unacknowledged gate consistently to authenticated users and preserves existing account progress', async () => {
    mockUser = {
      uid: 'auth-p15-user',
      email: 'defender15@breachroom.test',
      displayName: 'Defender15',
      emailVerified: true,
    } as unknown as User;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return new Response(
            JSON.stringify({
              progress: {
                uid: 'auth-p15-user',
                callsign: 'AuthDefender15',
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

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('eligibility-gate-screen')).toBeVisible();
    });
    expect(screen.getByTestId('eligibility-account-context')).toHaveTextContent(
      'defender15@breachroom.test'
    );
    expect(screen.queryByRole('heading', { name: 'Think Like a Defender.' })).toBeNull();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeNull();

    // Check both boxes -> Continue -> authenticates into Home & Campaign with verified progress intact
    fireEvent.click(screen.getByTestId('eligibility-age-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-terms-checkbox'));
    fireEvent.click(screen.getByTestId('eligibility-continue-btn'));

    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    expect(document.body.querySelector('button[data-ask-gemini-trigger="primary"]')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByText(/980 pts/i)).toBeVisible();
    });
  });
});
