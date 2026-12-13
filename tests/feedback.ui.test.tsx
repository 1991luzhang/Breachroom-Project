// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUG_REPORT_SUBJECT_PREFIX,
  FEATURE_REQUEST_SUBJECT_PREFIX,
  FEEDBACK_CONTACT_EMAIL,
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
  it('renders clickable Contact Us mailto link, Report a Bug button, and Request a Feature button', () => {
    const onReportBug = vi.fn();
    const onRequestFeature = vi.fn();
    render(<GlobalFooter onReportBug={onReportBug} onRequestFeature={onRequestFeature} />);

    const emailLink = screen.getByRole('link', { name: FEEDBACK_CONTACT_EMAIL });
    expect(emailLink.getAttribute('href')).toBe(`mailto:${FEEDBACK_CONTACT_EMAIL}`);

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
});
