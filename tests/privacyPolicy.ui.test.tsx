// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { FEEDBACK_CONTACT_EMAIL } from '../shared/feedback';
import App from '../src/App';
import { GlobalFooter } from '../src/components/GlobalFooter';
import { PrivacyPolicyView } from '../src/components/PrivacyPolicyView';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';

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
    document.documentElement.classList.add('dark');
    document.documentElement.classList.remove('light');
    document.documentElement.setAttribute('data-theme', 'dark');
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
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
    fireEvent.click(privacyLink);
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

    // Required factual disclosures matching current baseline implementation
    expect(text).toContain('Draft pending owner approval');
    expect(text).toContain('Firebase Authentication');
    expect(text).toContain('Google Sign-In');
    expect(text).toContain('Email and Password Authentication');
    expect(text).toContain('Account Display Name');
    expect(text).toContain('Callsign');
    expect(text).toContain('AI Assistant Conversations');
    expect(text).toContain('localStorage');
    expect(text).toContain('Cloud Firestore');
    expect(text).toContain('Google Gemini API');
    expect(text).toContain('automatically include');
    expect(text).toContain('investigation notes');
    expect(text).toContain('answer draft');
    expect(text).toContain('selected evidence excerpt');
    expect(text).toContain('Public Leaderboard Information & Withdrawal Controls');
    expect(text).toContain('Existing Administrative Access');
    expect(text).toContain('Security Measures & Limitations');
    expect(text).toContain('Third-Party Service Providers');
    expect(text).toContain(FEEDBACK_CONTACT_EMAIL);

    // Must explicitly clarify unbuilt privacy controls are not yet implemented
    expect(text).toContain('does not currently offer self-service account deletion');
    expect(text).toContain('does not currently enforce an in-app age verification');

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
});
