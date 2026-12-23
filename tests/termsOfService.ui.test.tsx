// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { User } from 'firebase/auth';
import { FEEDBACK_CONTACT_EMAIL } from '../shared/feedback';
import App from '../src/App';
import { GlobalFooter } from '../src/components/GlobalFooter';
import { TermsOfServiceView } from '../src/components/TermsOfServiceView';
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

describe('Phase 1.2 — Terms of Service Page, Footer Link & Legal Navigation', () => {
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
                callsign: 'TermsDefender',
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

  it('renders Terms of Service link alongside Privacy Policy and all existing GlobalFooter controls', () => {
    const onShareFeedback = vi.fn();
    const onReportBug = vi.fn();
    const onRequestFeature = vi.fn();
    const onOpenPrivacyPolicy = vi.fn();
    const onOpenTermsOfService = vi.fn();

    render(
      <GlobalFooter
        onShareFeedback={onShareFeedback}
        onReportBug={onReportBug}
        onRequestFeature={onRequestFeature}
        onOpenPrivacyPolicy={onOpenPrivacyPolicy}
        onOpenTermsOfService={onOpenTermsOfService}
      />
    );

    const contactLink = screen.getByRole('link', { name: FEEDBACK_CONTACT_EMAIL });
    expect(contactLink.getAttribute('href')).toBe(`mailto:${FEEDBACK_CONTACT_EMAIL}`);

    const privacyLink = screen.getByRole('link', { name: 'Privacy Policy' });
    expect(privacyLink.getAttribute('href')).toBe('/privacy-policy');
    fireEvent.click(privacyLink);
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);

    const termsLink = screen.getByRole('link', { name: 'Terms of Service' });
    expect(termsLink).toBeTruthy();
    expect(termsLink.getAttribute('href')).toBe('/terms-of-service');
    fireEvent.click(termsLink);
    expect(onOpenTermsOfService).toHaveBeenCalledTimes(1);

    // Modifier clicks must not hijack new-tab navigation
    fireEvent.click(termsLink, { ctrlKey: true });
    fireEvent.click(termsLink, { metaKey: true });
    expect(onOpenTermsOfService).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Share Feedback/i }));
    fireEvent.click(screen.getByRole('button', { name: /Report a Bug/i }));
    fireEvent.click(screen.getByRole('button', { name: /Request a Feature/i }));
    expect(onShareFeedback).toHaveBeenCalledTimes(1);
    expect(onReportBug).toHaveBeenCalledTimes(1);
    expect(onRequestFeature).toHaveBeenCalledTimes(1);
  });

  it('renders accurate draft Terms of Service provisions without claiming unbuilt features exist', () => {
    const onBack = vi.fn();
    const onOpenPrivacyPolicy = vi.fn();
    render(
      <TermsOfServiceView
        onBack={onBack}
        returnLabel="Room 01"
        onOpenPrivacyPolicy={onOpenPrivacyPolicy}
      />
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeTruthy();
    const text = screen.getByTestId('terms-of-service-page').textContent || '';

    // Draft status & core required provisions (through Phase 1.14.1)
    expect(text).toContain('Draft pending owner approval');
    expect(text).toContain('educational cybersecurity and network defense training platform');
    expect(text).toContain('Simulated Training Only');
    expect(text).toContain('Clear Distinction From Real-World Authorization');
    expect(text).toContain('Minimum Age (18+) & Mandatory Acceptance');
    expect(text).toContain('Guest Access');
    expect(text).toContain('Registered Accounts');
    expect(text).toContain('Account Management, Data Export & Account Deletion');
    expect(text).toContain('Download My Data');
    expect(text).toContain('Delete Account');
    expect(text).toContain('subject to production server activation');
    expect(text).toContain('Account Responsibilities & Security');
    expect(text).toContain('Prohibited Conduct & Misuse');
    expect(text).toContain('Campaign Mode');
    expect(text).toContain('Training Academy');
    expect(text).toContain('Dynamic Challenge Mode');
    expect(text).toContain('AI-Generated Content & Potential Inaccuracies');
    expect(text).toContain('investigation notes and answer drafts are never automatically transmitted');
    expect(text).toContain('does not promise zero Gemini data retention or guaranteed confidentiality');
    expect(text).toContain('User-Submitted Notes, Answers & Feedback');
    expect(text).toContain('Intellectual Property & Permitted Use of Platform Content');
    expect(text).toContain('Leaderboard Participation & Fair Play');
    expect(text).toContain('Service Availability & Limitations');
    expect(text).toContain('Proposed Account Restrictions & Suspension for Abuse');
    expect(text).toContain('Proposed Terms (Pending Owner Review)');
    expect(text).toContain(FEEDBACK_CONTACT_EMAIL);

    // Billing remains unbuilt; outdated claims about missing eligibility/export/deletion must not remain
    expect(text).toContain('does not currently offer paid subscriptions');
    expect(text).not.toContain('does not currently implement in-app terms acceptance checkboxes');

    // In-body Privacy Policy link works on normal clicks and preserves modifier clicks
    const privacyLink = screen.getByTestId('terms-privacy-policy-link');
    expect(privacyLink.getAttribute('href')).toBe('/privacy-policy');
    fireEvent.click(privacyLink);
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);
    fireEvent.click(privacyLink, { ctrlKey: true });
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    fireEvent.click(screen.getByTestId('terms-of-service-back-btn-bottom'));
    expect(onBack).toHaveBeenCalledTimes(2);
  });

  it('allows guests and authenticated users to open and close Terms of Service and switch light/dark themes', async () => {
    const { unmount } = render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();

    fireEvent.click(screen.getByTestId('terms-of-service-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    expect(window.location.pathname).toBe('/terms-of-service');

    const themeToggle = screen.getByTestId('global-theme-toggle');
    fireEvent.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    fireEvent.click(themeToggle);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    });
    expect(window.location.pathname).toBe('/');
    unmount();

    // Authenticated user access
    mockUser = {
      uid: 'auth-terms-user-1',
      email: 'defender@breachroom.test',
      displayName: 'DefenderTwo',
      emailVerified: true,
    } as unknown as User;

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Account profile: DefenderTwo/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('terms-of-service-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('terms-of-service-back-btn-bottom'));
    await waitFor(() => {
      expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();
  });

  it('supports direct /terms-of-service URL with section anchor and returns direct visitors safely to Home', async () => {
    window.history.replaceState(null, '', '/terms-of-service#terms-of-service-contact');
    const scrollSpy = vi
      .spyOn(window.HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {});
    const backSpy = vi.spyOn(window.history, 'back');

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    expect(screen.getByTestId('terms-of-service-back-btn').textContent).toContain('Back to Home');
    expect(window.location.pathname).toBe('/terms-of-service');
    expect(window.location.hash).toBe('#terms-of-service-contact');
    expect(scrollSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    });
    expect(backSpy).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/');
    expect(screen.getByTestId('eligibility-gate-screen')).toBeTruthy();
    await completeEligibilityInTest();
    expect(screen.getByRole('heading', { name: 'Think Like a Defender.' })).toBeTruthy();

    scrollSpy.mockRestore();
    backSpy.mockRestore();
  });

  it('scrolls Terms TOC sections with replaceState and never closes or resets Campaign Room 01 on hash popstate', async () => {
    const scrollSpy = vi
      .spyOn(window.HTMLElement.prototype, 'scrollIntoView')
      .mockImplementation(() => {});
    const pushSpy = vi.spyOn(window.history, 'pushState');

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    // Navigate Home -> Campaign -> Room 01
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeTruthy();
    });
    fireEvent.click(screen.getAllByRole('button', { name: /^Enter Room$/i })[0]);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('terms-of-service-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    expect(window.location.pathname).toBe('/terms-of-service');
    const pushesBeforeToc = pushSpy.mock.calls.length;

    const tocLink = screen.getByRole('link', { name: '7. AI-Generated Content & Limitations' });
    fireEvent.click(tocLink);
    expect(scrollSpy).toHaveBeenCalled();
    expect(window.location.hash).toBe('#terms-of-service-ai');
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeToc);
    expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();

    // Defensive null-state hash popstate must keep Terms open and preserve Room 01
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();

    fireEvent.click(screen.getByTestId('terms-of-service-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    });
    expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();

    scrollSpy.mockRestore();
    pushSpy.mockRestore();
  });

  it('switches cleanly between Terms of Service and Privacy Policy without overlapping views, loops, or redundant history entries', async () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    // Home -> Campaign -> Room 01
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeTruthy();
    });
    fireEvent.click(screen.getAllByRole('button', { name: /^Enter Room$/i })[0]);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();
    });

    const pushesAtRoom = pushSpy.mock.calls.length;

    // Open Terms of Service from footer
    fireEvent.click(screen.getByTestId('terms-of-service-link'));
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    expect(window.location.pathname).toBe('/terms-of-service');
    expect(pushSpy.mock.calls.length).toBe(pushesAtRoom + 1);

    // Clicking Terms of Service again while already on Terms must NOT add history entries
    fireEvent.click(screen.getByTestId('terms-of-service-link'));
    expect(pushSpy.mock.calls.length).toBe(pushesAtRoom + 1);

    // Switch from Terms to Privacy Policy using the in-body Privacy Policy link
    fireEvent.click(screen.getByTestId('terms-privacy-policy-link'));
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    expect(window.location.pathname).toBe('/privacy-policy');
    expect(pushSpy.mock.calls.length).toBe(pushesAtRoom + 2);

    // Browser Back steps from Privacy Policy -> Terms of Service
    window.history.back();
    await waitFor(() => {
      expect(screen.getByTestId('terms-of-service-page')).toBeTruthy();
    });
    expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    expect(window.location.pathname).toBe('/terms-of-service');

    // Browser Forward steps from Terms of Service -> Privacy Policy
    window.history.forward();
    await waitFor(() => {
      expect(screen.getByTestId('privacy-policy-page')).toBeTruthy();
    });
    expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    expect(window.location.pathname).toBe('/privacy-policy');

    // Clicking "Back to Room 01" pops both legal entries cleanly back to Room 01 without pushing
    const pushesBeforeClose = pushSpy.mock.calls.length;
    fireEvent.click(screen.getByTestId('privacy-policy-back-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
      expect(screen.queryByTestId('terms-of-service-page')).toBeNull();
    });
    expect(pushSpy.mock.calls.length).toBe(pushesBeforeClose);
    expect(window.location.pathname).toBe('/');
    expect(screen.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeTruthy();

    // Pressing Browser Back from Room 01 returns to Campaign Rooms (never reopens Privacy or Terms)
    window.history.back();
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeTruthy();
    });
    expect(screen.queryByTestId('privacy-policy-page')).toBeNull();
    expect(screen.queryByTestId('terms-of-service-page')).toBeNull();

    pushSpy.mockRestore();
  });
});
