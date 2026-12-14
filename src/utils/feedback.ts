import {
  APP_VERSION,
  FEEDBACK_CONTACT_EMAIL,
  type FeedbackDiagnostics,
  type FeedbackStatusResponse,
  type FeedbackSubmissionPayload,
  type FeedbackSubmitErrorResponse,
  type FeedbackSubmitSuccessResponse,
} from '../../shared/feedback';
import { fetchJsonWithTimeout, isTimeoutError } from './fetchWithTimeout';

export interface FeedbackContextInfo {
  currentPage: string;
  mode: string;
  roomOrChallengeId: string;
}

function detectBrowserName(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Microsoft Edge';
  if (/OPR\//i.test(ua) || /Opera/i.test(ua)) return 'Opera';
  if (/Firefox\//i.test(ua)) return 'Mozilla Firefox';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Google Chrome';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Apple Safari';
  return 'Web Browser';
}

function detectOsName(ua: string, platform: string): string {
  const source = `${ua} ${platform}`;
  if (/Windows NT/i.test(source) || /Win/i.test(platform)) return 'Windows';
  if (/Android/i.test(source)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(source)) return 'iOS';
  if (/Mac OS X|Macintosh|MacIntel/i.test(source)) return 'macOS';
  if (/CrOS/i.test(source)) return 'ChromeOS';
  if (/Linux/i.test(source)) return 'Linux';
  return 'Unknown OS';
}

export function collectFeedbackDiagnostics(context: FeedbackContextInfo): FeedbackDiagnostics {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const platform = typeof navigator !== 'undefined' ? navigator.platform || '' : '';
  return {
    appVersion: APP_VERSION,
    currentPage: context.currentPage || 'Breachroom',
    mode: context.mode || 'Breachroom',
    roomOrChallengeId: context.roomOrChallengeId || 'N/A',
    browser: detectBrowserName(ua),
    os: detectOsName(ua, platform),
    timestamp: new Date().toISOString(),
  };
}

export async function fetchFeedbackStatus(signal?: AbortSignal): Promise<FeedbackStatusResponse> {
  try {
    const { response, data } = await fetchJsonWithTimeout<Partial<FeedbackStatusResponse>>(
      '/api/feedback/status',
      {
        signal,
        timeoutMs: 10_000,
        timeoutMessage: 'Unable to check feedback service status right now.',
      }
    );
    if (!response.ok || !data) {
      return { directDeliveryEnabled: false, contactEmail: FEEDBACK_CONTACT_EMAIL };
    }
    return {
      directDeliveryEnabled: Boolean(data.directDeliveryEnabled),
      dailyLimitReached: Boolean(data.dailyLimitReached),
      contactEmail:
        typeof data.contactEmail === 'string' && data.contactEmail
          ? data.contactEmail
          : FEEDBACK_CONTACT_EMAIL,
    };
  } catch {
    return { directDeliveryEnabled: false, contactEmail: FEEDBACK_CONTACT_EMAIL };
  }
}

export type FeedbackSubmitClientResult =
  | (FeedbackSubmitSuccessResponse & { status: number })
  | (FeedbackSubmitErrorResponse & { status: number });

export async function submitFeedback(
  payload: FeedbackSubmissionPayload,
  idToken?: string | null,
  options?: { signal?: AbortSignal; idempotencyKey?: string }
): Promise<FeedbackSubmitClientResult> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  }
  if (options?.idempotencyKey) {
    headers['X-Idempotency-Key'] = options.idempotencyKey;
  }

  try {
    const { response, data, parseError } = await fetchJsonWithTimeout<
      Partial<FeedbackSubmitSuccessResponse> & Partial<FeedbackSubmitErrorResponse>
    >('/api/feedback', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: options?.signal,
      timeoutMs: 20_000,
      timeoutMessage:
        'Feedback submission timed out. Please retry or use the pre-filled email option below.',
    });

    if (response.ok && data?.delivered && data.messageId) {
      return {
        ok: true,
        delivered: true,
        messageId: data.messageId,
        subject: typeof data.subject === 'string' ? data.subject : '',
        status: response.status,
      };
    }

    if (parseError && response.ok) {
      return {
        ok: false,
        delivered: false,
        fallbackMode: 'mailto',
        error: 'Received an incomplete response from the server. Please retry.',
        status: 502,
      };
    }

    return {
      ok: false,
      delivered: false,
      dailyLimitReached: Boolean(data?.dailyLimitReached),
      fallbackMode: data?.fallbackMode,
      retryAfterSeconds: data?.retryAfterSeconds,
      error:
        typeof data?.error === 'string' && data.error
          ? data.error
          : 'Unable to deliver your feedback directly right now. You can retry or send it with your email app below.',
      status: response.status,
    };
  } catch (err) {
    if (isTimeoutError(err)) {
      return {
        ok: false,
        delivered: false,
        fallbackMode: 'mailto',
        error: err.message,
        status: 504,
      };
    }
    return {
      ok: false,
      delivered: false,
      fallbackMode: 'mailto',
      error:
        err instanceof Error
          ? err.message
          : 'Unable to deliver your feedback directly right now. You can retry or send it with your email app below.',
      status: 0,
    };
  }
}
