// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { FEEDBACK_CONTACT_EMAIL } from '../shared/feedback';
import App from '../src/App';
import { GlobalFooter } from '../src/components/GlobalFooter';
import { PrivacyPolicyView } from '../src/components/PrivacyPolicyView';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import {
  completeEligibilityInTest,
  createMockEligibilityFetchState,
  tryHandleEligibilityMockFetch,
} from './helpers/eligibilityTestHelper';

let mockUser: User | null = null;

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    idToken: mockUser ? 'mock-id-token' : null,
    accountDisplayName: mockUser?.displayName ?? null,
    displayNameSource: 'provider',
    providerDisplayName: mockUser?.displayName ?? null,
    signInWithGoogle: vi.fn(),
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    requestPasswordReset: vi.fn(),
    signOutUser: vi.fn(),
    getFreshToken: vi.fn(async () => (mockUser ? 'mock-id-token' : null)),
    updateAccountDisplayName: vi.fn(),
    resetAccountDisplayNameToProvider: vi.fn(),
  }),
}));

vi.mock('../src/utils/firestoreSync', () => ({
  syncCampaignSummaryToFirestore: vi.fn(async () => {}),
  syncRoomCompletionToFirestore: vi.fn(async () => {}),
  syncUserProfileToFirestore: vi.fn(async () => {}),
  loadTutorThreadFromFirestore: vi.fn(async () => null),
  saveTutorMessageToFirestore: vi.fn(async () => {}),
  deleteTutorThreadFromFirestore: vi.fn(async () => {}),
}));

describe('Phase 1.1 — Privacy Policy Page & Global Footer Integration', () => {
  beforeEach(() => {
    mockUser = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    document.documentElement.classList.add('dark');
    document.documentElement.classList.remove('light');
    document.documentElement.setAttribute('data-theme', 'dark');
    vi.stubGlobal('scrollTo', vi.fn());
    const eligibilityState = createMockEligibilityFetchState();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState, () =>
          mockUser?.uid ?? null
        );
        if (eligRes) return eligRes;
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              progress: {
                uid: mockUser?.uid ?? 'test-uid',
                callsign: 'TestDefender',
                completedRooms: {},
                unlockedAchievements: [],
                readIntelIds: [],
                leaderboardHidden: false,
                migratedLocalAt: null,
              },
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({}),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders Privacy Policy link alongside all existing GlobalFooter controls without breaking existing callbacks', () => {
    const onShareFeedback = vi.fn();
    const onReportBug = vi.fn();
    const onRequestFeature = vi.fn();
    const onOpenPrivacyPolicy = vi.fn();

    render(
      <GlobalFooter
        onShareFeedback={onShareFeedback}
        onReportBug={onReportBug}
        onRequestFeature={onRequestFeature}
        onOpenPrivacyPolicy={onOpenPrivacyPolicy}
      />
    );

    const contactLink = screen.getByRole('link', { name: FEEDBACK_CONTACT_EMAIL });
    expect(contactLink.getAttribute('href')).toBe(`mailto:${FEEDBACK_CONTACT_EMAIL}`);

    const privacyLink = screen.getByRole('link', { name: 'Privacy Policy' });
    expect(privacyLink).toBeTruthy();
    expect(privacyLink.getAttribute('href')).toBe('/privacy-policy');
    fireEvent.click(privacyLink);
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);

    // Modifier click (e.g., Ctrl/Cmd+click to open in new tab) must not hijack browser navigation
    fireEvent.click(privacyLink, { ctrlKey: true });
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Share Feedback/i }));
    fireEvent.click(screen.getByRole('button', { name: /Report a Bug/i }));
    fireEvent.click(screen.getByRole('button', { name: /Request a Feature/i }));
    expect(onShareFeedback).toHaveBeenCalledTimes(1);
    expect(onReportBug).toHaveBeenCalledTimes(1);
    expect(onRequestFeature).toHaveBeenCalledTimes(1);
  });

  it('renders accurate current-state Privacy Policy disclosures and draft status without claiming unbuilt features exist', () => {
    const onBack = vi.fn();
    render(<PrivacyPolicyView onBack={onBack} returnLabel="Room 01" />);

    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeTruthy();
    const text = screen.getByTestId('privacy-policy-page').textContent || '';

    // Required factual disclosures matching current implementation (through Phase 1.14.1)
    expect(text).toContain('Draft pending owner approval');
    expect(text).toContain('Firebase Authentication');
    expect(text).toContain('Google Sign-In');
    expect(text).toContain('Email and Password Authentication');
    expect(text).toContain('Mandatory 18+ Eligibility & Versioned Policy Acceptance');
    expect(text).toContain('Signed-In Accounts (Persistent Acceptance)');
    expect(text).toContain('Guests (Browser-Session Acceptance)');
    expect(text).toContain('Account Display Name');
    expect(text).toContain('Callsign');
    expect(text).toContain('AI Assistant Conversations');
    expect(text).toContain('localStorage');
    expect(text).toContain('sessionStorage');
    expect(text).toContain('Sign-Out Cleanup & Limitations');
    expect(text).toContain('Cloud Firestore');
    expect(text).toContain('Google Gemini API');
    expect(text).toContain('automatically include');
    expect(text).toContain('investigation notes');
    expect(text).toContain('answer drafts');
    expect(text).toContain('never automatically transmitted');
    expect(text).toContain('not automatically shared');
    expect(text).toContain('manually enter into AI Assistant messages');
    expect(text).toContain('selected evidence excerpt');
    expect(text).toContain('does not promise zero Gemini data retention or guaranteed confidentiality');
    expect(text).toContain('Public Leaderboard Information & Withdrawal Controls');
    expect(text).toContain('Existing Administrative Access, Privacy Restrictions & Audit Logging');
    expect(text).toContain('Private User Content Excluded From Routine Administrator Access');
    expect(text).toContain('Administrator Audit Logging & Security Monitoring');
    expect(text).toContain('pseudonymized identifiers');
    expect(text).toContain('not completely anonymous');
    expect(text).toContain('Security Measures & Limitations');
    expect(text).toContain('Third-Party Service Providers');
    expect(text).toContain('Personal Data Export (Download My Data)');
    expect(text).toContain('Account Deletion (Availability Depends on Production Activation)');
    expect(text).toContain('Actual availability in production depends on server deployment activation');
    expect(text).toContain('does not make claims of GDPR, CCPA, or other jurisdiction-specific regulatory compliance');
    expect(text).toContain(FEEDBACK_CONTACT_EMAIL);

    // Outdated statements claiming Phase 1.5–1.12 controls do not exist must not remain
    expect(text).not.toContain('does not currently offer self-service account deletion');
    expect(text).not.toContain('does not currently enforce an in-app age verification');

    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn-bottom'));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('allows guests to open and close Privacy Policy from the footer and supports light/dark theme switching', async () => {
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();

    fireEvent.click(screen.getByTestId('privacy-policy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeTruthy();

    // Toggle theme while viewing Privacy Policy
    const themeToggle = screen.getByTestId('global-theme-toggle');
    fireEvent.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Return to previous view
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();
  });

  it('allows authenticated users to open and close Privacy Policy from the footer', async () => {
    mockUser = {
      uid: 'auth-privacy-user-1',
      email: 'defender@breachroom.test',
      displayName: 'DefenderOne',
      emailVerified: true,
    } as unknown as User;

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();
    });

    const privacyLink = screen.getByTestId('privacy-policy-link');
    expect(privacyLink).toBeTruthy();
    fireEvent.click(privacyLink);

    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();
  });

  it('preserves active Campaign Room 01 progress and unsaved puzzle state across opening and closing Privacy Policy', async () => {
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Enter Room$/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Enter Room$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    });

    // Create unsaved in-memory Room 01 puzzle progress
    fireEvent.click(screen.getByRole('button', { name: /Flag Phishing/i }));
    fireEvent.click(screen.getByRole('button', { name: /Extract Domain IOC/i }));
    expect(screen.getByText('1 / 4 reviewed')).toBeTruthy();
    expect(document.body.textContent).toContain('Active SSO Spoof Domain:');
    expect(document.body.textContent).toContain('rnicrosoft-sso.com');

    // Open Privacy Policy from footer
    fireEvent.click(screen.getByTestId('privacy-policy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(screen.getByTestId('privacy-policy-back-btn').textContent).toContain('Back to Room 01');

    // Return to Room 01 and verify unsaved progress is completely preserved
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    expect(screen.getByText('1 / 4 reviewed')).toBeTruthy();
    expect(document.body.textContent).toContain('Active SSO Spoof Domain:');
    expect(document.body.textContent).toContain('rnicrosoft-sso.com');
  });

  it('does not create redundant history entries when opening and closing Privacy Policy and supports Back/Forward cleanly', async () => {
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Enter Room$/i })).toBeTruthy();
    });

    const historyLenBeforePolicy = window.history.length;

    fireEvent.click(screen.getByTestId('privacy-policy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(window.location.pathname).toBe('/privacy-policy');
    expect(window.history.length).toBe(historyLenBeforePolicy + 1);

    // Closing via the in-app Back button pops history instead of pushing a redundant entry
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(window.location.pathname).toBe('/');
    expect(window.history.length).toBe(historyLenBeforePolicy + 1);
    expect(screen.getByRole('button', { name: /^Enter Room$/i })).toBeTruthy();

    // Pressing Browser Back moves to Home and must NOT reopen Privacy Policy
    window.history.back();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();
    });
    expect(screen.queryByTestId('privacy-policy-page')).toBeNull();

    // Pressing Browser Forward moves to Campaign, and Forward again reopens Privacy Policy
    window.history.forward();
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Enter Room$/i })).toBeTruthy();
    });
    expect(screen.queryByTestId('privacy-policy-page')).toBeNull();

    window.history.forward();
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(window.location.pathname).toBe('/privacy-policy');
  });

  it('scrolls to Table of Contents sections without closing Privacy Policy, changing history length, or resetting Room 01', async () => {
    const scrollIntoViewMock = vi
      .spyOn(window.HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {});

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Enter Room$/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /^Enter Room$/i }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /Flag Phishing/i }));
    expect(screen.getByText('1 / 4 reviewed')).toBeTruthy();

    fireEvent.click(screen.getByTestId('privacy-policy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });

    const historyLenOnPolicy = window.history.length;
    const tocLink = screen.getByRole('link', { name: '7. Data Sent to Google Gemini' });
    fireEvent.click(tocLink);

    expect(scrollIntoViewMock).toHaveBeenCalled();
    expect(window.location.pathname).toBe('/privacy-policy');
    expect(window.location.hash).toBe('#privacy-policy-gemini');
    expect(window.history.length).toBe(historyLenOnPolicy);
    expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();

    // Defensive check: a null-state popstate on a policy section hash must not close the policy or reset Room 01
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });

    // Returning still restores Room 01 with unsaved progress in a single step
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    expect(screen.getByText('1 / 4 reviewed')).toBeTruthy();
    scrollIntoViewMock.mockRestore();
  });

  it('opens Privacy Policy directly on /privacy-policy and provides a safe return to Home without exiting the app', async () => {
    const scrollIntoViewMock = vi
      .spyOn(window.HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {});
    const backSpy = vi.spyOn(window.history, 'back');

    window.history.replaceState(null, '', '/privacy-policy#privacy-policy-contact');

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(screen.getByTestId('privacy-policy-back-btn').textContent).toContain('Back to Home');
    expect(scrollIntoViewMock).toHaveBeenCalled();

    // Direct visitors returning to Home must navigate safely to / without calling history.back() out of the site
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    });
    expect(backSpy).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');
    expect(screen.getByTestId('eligibility-gate-screen')).toBeTruthy();
    await completeEligibilityInTest();
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();

    backSpy.mockRestore();
    scrollIntoViewMock.mockRestore();
  });
});
