// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUG_REPORT_SUBJECT_PREFIX,
  FEATURE_REQUEST_SUBJECT_PREFIX,
  FEEDBACK_CONTACT_EMAIL,
  GENERAL_FEEDBACK_SUBJECT_PREFIX,
} from '../shared/feedback';
import { FeedbackModal } from '../src/components/FeedbackModal';
import { GlobalFooter } from '../src/components/GlobalFooter';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: null,
    authReady: true,
    authAvailable: true,
    getFreshToken: vi.fn(async () => null),
    signInWithGoogle: vi.fn(),
    signInWithEmail: vi.fn(),
    signUpWithEmail: vi.fn(),
    signOutUser: vi.fn(),
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GlobalFooter & FeedbackModal UI', () => {
  it('renders clickable Contact Us mailto link, Share Feedback, Report a Bug, and Request a Feature buttons', () => {
    const onShareFeedback = vi.fn();
    const onReportBug = vi.fn();
    const onRequestFeature = vi.fn();
    render(
      <GlobalFooter
        onShareFeedback={onShareFeedback}
        onReportBug={onReportBug}
        onRequestFeature={onRequestFeature}
      />
    );

    const emailLink = screen.getByRole('link', { name: FEEDBACK_CONTACT_EMAIL });
    expect(emailLink.getAttribute('href')).toBe(`mailto:${FEEDBACK_CONTACT_EMAIL}`);

    fireEvent.click(screen.getByRole('button', { name: /Share Feedback/i }));
    expect(onShareFeedback).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Report a Bug/i }));
    expect(onReportBug).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Request a Feature/i }));
    expect(onRequestFeature).toHaveBeenCalledTimes(1);
  });

  it('displays reviewable non-sensitive diagnostics in Bug Report modal and confirms direct delivery only on provider acceptance', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: true,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      if (url.includes('/api/feedback') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            delivered: true,
            messageId: 're_ui_123',
            subject: `${BUG_REPORT_SUBJECT_PREFIX} ${parsed.title}`,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="bug"
        context={{
          currentPage: 'Campaign Room 03 — The Silent Tunnel',
          mode: 'Campaign Mode',
          roomOrChallengeId: 'room-03',
        }}
        onClose={vi.fn()}
      />
    );

    const diagnosticsPanel = screen.getByTestId('feedback-diagnostics-review');
    expect(diagnosticsPanel.textContent).toContain('Campaign Room 03 — The Silent Tunnel');
    expect(diagnosticsPanel.textContent).toContain('Campaign Mode');
    expect(diagnosticsPanel.textContent).toContain('room-03');
    expect(diagnosticsPanel.textContent).toContain('1.0.0');

    fireEvent.change(screen.getByLabelText(/Bug title/i), {
      target: { value: 'Timeline tooltip overlaps log text' },
    });
    fireEvent.change(screen.getByLabelText(/^Description/i), {
      target: { value: 'Hovering over the event timeline covers the first line of the DNS log.' },
    });
    fireEvent.change(screen.getByLabelText(/Steps to reproduce/i), {
      target: { value: '1. Open Room 03\n2. Hover over the second packet event' },
    });
    fireEvent.change(screen.getByLabelText(/Expected behavior/i), {
      target: { value: 'Tooltip renders above the timeline.' },
    });
    fireEvent.change(screen.getByLabelText(/Actual behavior/i), {
      target: { value: 'Tooltip covers the DNS log header.' },
    });
    fireEvent.change(screen.getByLabelText(/Optional reply email/i), {
      target: { value: 'tester@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Submit Bug Report/i }));

    await waitFor(() => {
      expect(screen.getByTestId('feedback-success-panel')).toBeTruthy();
    });
    expect(screen.getByTestId('feedback-success-panel').textContent).toContain(
      `${BUG_REPORT_SUBJECT_PREFIX} Timeline tooltip overlaps log text`
    );
  });

  it('offers a pre-filled mailto fallback when direct email delivery is not configured and never shows fake success', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: false,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      if (url.includes('/api/feedback') && init?.method === 'POST') {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            delivered: false,
            fallbackMode: 'mailto',
            error: 'Direct email delivery is not configured on this server.',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="feature"
        context={{
          currentPage: 'Dynamic Challenge Setup',
          mode: 'Dynamic Challenge Mode',
          roomOrChallengeId: 'None',
        }}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Feature title/i), {
      target: { value: 'Export incident report as PDF' },
    });
    fireEvent.change(screen.getByLabelText(/Feature description/i), {
      target: { value: 'Add an export button inside the Solution & Analysis summary view.' },
    });
    fireEvent.change(screen.getByLabelText(/Why the feature would be useful/i), {
      target: { value: 'Helps students archive completed lab writeups for study portfolios.' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Submit Feature Request/i }));

    await waitFor(() => {
      expect(screen.getByTestId('feedback-mailto-fallback')).toBeTruthy();
    });

    expect(screen.queryByTestId('feedback-success-panel')).toBeNull();

    const mailtoLink = screen.getByTestId('feedback-mailto-link');
    const href = mailtoLink.getAttribute('href') || '';
    expect(href.startsWith(`mailto:${FEEDBACK_CONTACT_EMAIL}?subject=`)).toBe(true);
    expect(decodeURIComponent(href)).toContain(
      `${FEATURE_REQUEST_SUBJECT_PREFIX} Export incident report as PDF`
    );
    expect(decodeURIComponent(href)).toContain('Helps students archive completed lab writeups');
  });

  it('disables direct submission, displays exact daily limit notice, and keeps completed form + mailto fallback intact when status reports daily limit reached', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: true,
            dailyLimitReached: true,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="feature"
        context={{
          currentPage: 'Home',
          mode: 'Home',
          roomOrChallengeId: 'None',
        }}
        onClose={vi.fn()}
      />
    );

    const banner = await screen.findByTestId('feedback-daily-limit-banner');
    expect(banner.textContent).toBe(
      'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.'
    );
    const contactLink = banner.querySelector('a');
    expect(contactLink?.getAttribute('href')).toBe(`mailto:${FEEDBACK_CONTACT_EMAIL}`);

    const submitBtn = screen.getByRole('button', { name: /Submit Feature Request/i }) as HTMLButtonElement;
    expect(submitBtn.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText(/Feature title/i), {
      target: { value: 'Keyboard shortcuts for packet timeline' },
    });
    fireEvent.change(screen.getByLabelText(/Feature description/i), {
      target: { value: 'Use arrow keys to step across packet captures.' },
    });
    fireEvent.change(screen.getByLabelText(/Why the feature would be useful/i), {
      target: { value: 'Makes log inspection much faster without mouse clicks.' },
    });

    const mailtoLink = screen.getByTestId('feedback-mailto-link');
    const href = decodeURIComponent(mailtoLink.getAttribute('href') || '');
    expect(href).toContain('Keyboard shortcuts for packet timeline');
    expect(href).toContain('Makes log inspection much faster without mouse clicks.');
  });

  it('preserves the user completed feedback form and enables mailto fallback if daily limit is hit mid-submission', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: true,
            dailyLimitReached: false,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      if (url.includes('/api/feedback') && init?.method === 'POST') {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            delivered: false,
            dailyLimitReached: true,
            fallbackMode: 'mailto',
            error:
              'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="bug"
        context={{
          currentPage: 'Campaign Room 01 — The Poisoned Inbox',
          mode: 'Campaign Mode',
          roomOrChallengeId: 'room-01',
        }}
        onClose={vi.fn()}
      />
    );

    const titleInput = screen.getByLabelText(/Bug title/i) as HTMLInputElement;
    const descInput = screen.getByLabelText(/^Description/i) as HTMLTextAreaElement;
    const stepsInput = screen.getByLabelText(/Steps to reproduce/i) as HTMLTextAreaElement;

    fireEvent.change(titleInput, { target: { value: 'Preserved bug title text' } });
    fireEvent.change(descInput, { target: { value: 'Completed description text that must not disappear.' } });
    fireEvent.change(stepsInput, { target: { value: '1. Open Room 01\n2. Submit bug report' } });

    fireEvent.click(screen.getByRole('button', { name: /Submit Bug Report/i }));

    const banner = await screen.findByTestId('feedback-daily-limit-banner');
    expect(banner.textContent).toBe(
      'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.'
    );

    // Completed form inputs remain intact and editable
    expect(titleInput.value).toBe('Preserved bug title text');
    expect(descInput.value).toBe('Completed description text that must not disappear.');
    expect(stepsInput.value).toBe('1. Open Room 01\n2. Submit bug report');

    // Direct submit button is now disabled while mailto fallback carries full completed report
    expect((screen.getByRole('button', { name: /Submit Bug Report/i }) as HTMLButtonElement).disabled).toBe(
      true
    );
    const mailtoHref = decodeURIComponent(
      screen.getByTestId('feedback-mailto-link').getAttribute('href') || ''
    );
    expect(mailtoHref).toContain('Preserved bug title text');
    expect(mailtoHref).toContain('Completed description text that must not disappear.');
  });

  it('validates Share Feedback input, submits successfully with confirmation, and sends rating, mode, comments, and follow-up email', async () => {
    let submittedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: true,
            dailyLimitReached: false,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      if (url.includes('/api/feedback') && init?.method === 'POST') {
        submittedBody = JSON.parse(String(init.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            delivered: true,
            messageId: 'general_ui_1',
            subject: `${GENERAL_FEEDBACK_SUBJECT_PREFIX} Training Academy (5/5)`,
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="general"
        context={{
          currentPage: 'Training Academy Hub',
          mode: 'Training Academy',
          roomOrChallengeId: 'None',
        }}
        onClose={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Share Feedback' })).toBeTruthy();

    // Mode options follow the same order as Home and primary navigation
    const modeGroup = screen.getByRole('radiogroup', { name: /^Mode$/i });
    const modeLabels = Array.from(modeGroup.querySelectorAll('[role="radio"]')).map((el) =>
      el.textContent?.trim()
    );
    expect(modeLabels).toEqual([
      'Training Academy',
      'Dynamic Challenge',
      'Campaign',
      'Overall Experience',
    ]);

    // Training Academy mode is pre-selected based on active context
    const academyRadio = screen.getByRole('radio', { name: 'Training Academy' });
    expect(academyRadio.getAttribute('aria-checked')).toBe('true');

    // Submitting without a rating or meaningful written feedback shows inline validation error
    fireEvent.click(screen.getByRole('button', { name: /Send Feedback/i }));
    expect(screen.getByRole('alert').textContent).toMatch(/star rating or enter meaningful written feedback/i);

    // Select 5 stars, fill comments and optional follow-up email
    fireEvent.click(screen.getByRole('radio', { name: '5 stars' }));
    fireEvent.change(screen.getByLabelText(/What did you like\?/i), {
      target: { value: 'Clear lab progressions and helpful evidence tabs.' },
    });
    fireEvent.change(screen.getByLabelText(/What could we improve\?/i), {
      target: { value: 'More packet capture labs at Intermediate difficulty.' },
    });
    fireEvent.change(screen.getByLabelText(/Optional email address for follow-up/i), {
      target: { value: 'learner@example.com' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Send Feedback/i }));

    await waitFor(() => {
      expect(screen.getByTestId('feedback-success-panel')).toBeTruthy();
    });
    expect(screen.getByTestId('feedback-success-panel').textContent).toContain('Feedback delivered');
    expect(screen.getByTestId('feedback-success-panel').textContent).toContain(
      `${GENERAL_FEEDBACK_SUBJECT_PREFIX} Training Academy (5/5)`
    );
    expect(submittedBody).toMatchObject({
      kind: 'general',
      rating: 5,
      mode: 'Training Academy',
      liked: 'Clear lab progressions and helpful evidence tabs.',
      improve: 'More packet capture labs at Intermediate difficulty.',
      replyEmail: 'learner@example.com',
      appVersion: '1.0.0',
    });
  });

  it('preserves Share Feedback form content when submission fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/feedback/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            directDeliveryEnabled: true,
            dailyLimitReached: false,
            contactEmail: FEEDBACK_CONTACT_EMAIL,
          }),
        };
      }
      if (url.includes('/api/feedback') && init?.method === 'POST') {
        return {
          ok: false,
          status: 429,
          json: async () => ({
            delivered: false,
            error: 'Too many feedback submissions. Please wait a minute before trying again.',
          }),
        };
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <FeedbackModal
        open={true}
        kind="general"
        context={{
          currentPage: 'Home',
          mode: 'Home',
          roomOrChallengeId: 'None',
        }}
        onClose={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('radio', { name: '4 stars' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Dynamic Challenge' }));
    const likedInput = screen.getByLabelText(/What did you like\?/i) as HTMLTextAreaElement;
    const improveInput = screen.getByLabelText(/What could we improve\?/i) as HTMLTextAreaElement;
    const emailInput = screen.getByLabelText(/Optional email address for follow-up/i) as HTMLInputElement;

    fireEvent.change(likedInput, { target: { value: 'Fresh generated scenarios are engaging.' } });
    fireEvent.change(improveInput, { target: { value: 'Add an option to export notes.' } });
    fireEvent.change(emailInput, { target: { value: 'retry@example.com' } });

    fireEvent.click(screen.getByRole('button', { name: /Send Feedback/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Too many feedback submissions');
    });

    // All user-entered form values remain preserved after failure
    expect(screen.getByRole('radio', { name: '4 stars' }).getAttribute('aria-checked')).toBe('true');
    expect(
      screen.getByRole('radio', { name: 'Dynamic Challenge' }).getAttribute('aria-checked')
    ).toBe('true');
    expect(likedInput.value).toBe('Fresh generated scenarios are engaging.');
    expect(improveInput.value).toBe('Add an option to export notes.');
    expect(emailInput.value).toBe('retry@example.com');
  });
});
