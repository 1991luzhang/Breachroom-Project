import {
  APP_VERSION,
  FEEDBACK_CONTACT_EMAIL,
  type FeedbackDiagnostics,
  type FeedbackStatusResponse,
  type FeedbackSubmissionPayload,
  type FeedbackSubmitErrorResponse,
  type FeedbackSubmitSuccessResponse,
} from '../../shared/feedback';
import { fetchWithTimeout } from './fetchWithTimeout';

export interface FeedbackContextInfo {
  currentPage: string;
  mode: 'Home' | 'Campaign Mode' | 'Training Academy' | 'Dynamic Challenge Mode';
  roomOrChallengeId: string;
}

export function detectBrowserAndOs(userAgent?: string): { browser: string; os: string } {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' && typeof navigator.userAgent === 'string'
      ? navigator.userAgent
      : '');

  let browser = 'Unknown Browser';
  const edgeMatch = ua.match(/Edg(?:A|iOS)?\/(\d+(?:\.\d+)?)/);
  const oprMatch = ua.match(/(?:OPR|Opera)\/(\d+(?:\.\d+)?)/);
  const firefoxMatch = ua.match(/Firefox\/(\d+(?:\.\d+)?)/);
  const chromeMatch = ua.match(/(?:Chrome|CriOS)\/(\d+(?:\.\d+)?)/);
  const safariMatch = ua.match(/Version\/(\d+(?:\.\d+)?).*Safari\//);

  if (edgeMatch) {
    browser = `Edge ${edgeMatch[1]}`;
  } else if (oprMatch) {
    browser = `Opera ${oprMatch[1]}`;
  } else if (firefoxMatch) {
    browser = `Firefox ${firefoxMatch[1]}`;
  } else if (chromeMatch) {
    browser = `Chrome ${chromeMatch[1]}`;
  } else if (safariMatch) {
    browser = `Safari ${safariMatch[1]}`;
  }

  let os = 'Unknown OS';
  if (/Windows NT/i.test(ua)) {
    os = 'Windows';
  } else if (/iPhone|iPad|iPod/i.test(ua)) {
    os = 'iOS';
  } else if (/Android/i.test(ua)) {
    os = 'Android';
  } else if (/Mac OS X|Macintosh/i.test(ua)) {
    os = 'macOS';
  } else if (/CrOS/i.test(ua)) {
    os = 'ChromeOS';
  } else if (/Linux/i.test(ua)) {
    os = 'Linux';
  }

  return { browser, os };
}

export function collectFeedbackDiagnostics(context: FeedbackContextInfo): FeedbackDiagnostics {
  const { browser, os } = detectBrowserAndOs();
  return {
    appVersion: APP_VERSION,
    currentPage: context.currentPage || 'Home',
    mode: context.mode || 'Home',
    roomOrChallengeId: context.roomOrChallengeId || 'None',
    browser,
    os,
    timestamp: new Date().toISOString(),
  };
}

export async function fetchFeedbackStatus(): Promise<FeedbackStatusResponse> {
  try {
    const res = await fetchWithTimeout('/api/feedback/status', {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 12_000,
    });
    if (!res.ok) {
      return {
        directDeliveryEnabled: false,
        dailyLimitReached: false,
        contactEmail: FEEDBACK_CONTACT_EMAIL,
      };
    }
    const data = (await res.json()) as Partial<FeedbackStatusResponse>;
    return {
      directDeliveryEnabled: data.directDeliveryEnabled === true,
      dailyLimitReached: data.dailyLimitReached === true,
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    };
  } catch {
    return {
      directDeliveryEnabled: false,
      dailyLimitReached: false,
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    };
  }
}

export type FeedbackSubmitResult =
  | (FeedbackSubmitSuccessResponse & { status: number })
  | (FeedbackSubmitErrorResponse & { ok: false; status: number });

export async function submitFeedback(
  payload: FeedbackSubmissionPayload,
  idToken?: string | null
): Promise<FeedbackSubmitResult> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }

    const res = await fetchWithTimeout('/api/feedback', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 20_000,
    });

    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      delivered?: boolean;
      dailyLimitReached?: boolean;
      messageId?: string;
      subject?: string;
      fallbackMode?: 'mailto';
      retryAfterSeconds?: number;
      error?: string;
    };

    if (res.ok && data.delivered === true && typeof data.messageId === 'string') {
      return {
        ok: true,
        delivered: true,
        messageId: data.messageId,
        subject: data.subject ?? '',
        status: res.status,
      };
    }

    return {
      ok: false,
      delivered: false,
      dailyLimitReached: data.dailyLimitReached === true,
      fallbackMode: data.fallbackMode,
      retryAfterSeconds: data.retryAfterSeconds,
      error:
        data.error ||
        (res.status === 503
          ? 'Direct email delivery is not configured on this server. Use the pre-filled email option below.'
          : 'Unable to submit feedback right now. Please try again or use the email option below.'),
      status: res.status,
    };
  } catch {
    return {
      ok: false,
      delivered: false,
      fallbackMode: 'mailto',
      error: 'Network error while reaching the feedback service. You can send your report via your email app below.',
      status: 0,
    };
  }
}
