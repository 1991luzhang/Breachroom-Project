import type { User } from 'firebase/auth';
import { FEEDBACK_CONTACT_EMAIL } from '../../shared/feedback';
import {
  fetchJsonWithTimeout,
  isAbortError,
  isTimeoutError,
} from './fetchWithTimeout';

export const ACCOUNT_DELETION_CONFIRMATION_TEXT = 'DELETE';
export const RECENT_AUTH_MAX_AGE_SECONDS = 300;
export const RECENT_AUTH_CLIENT_BUFFER_SECONDS = 270;

export const ACCOUNT_DELETION_IN_PROGRESS_MESSAGE =
  'Your account deletion request is being processed. Please do not close this page.';
export const ACCOUNT_DELETION_UNAVAILABLE_MESSAGE =
  'Account deletion is temporarily unavailable. Please try again later.';
export const ACCOUNT_DELETION_COMPLETED_MESSAGE =
  'Your Breachroom account has been permanently deleted.';
export const ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE =
  'The active account changed before deletion was submitted. No account deletion request was sent. Please confirm which account is signed in and try again.';
export const ACCOUNT_DELETION_SUPPORT_EMAIL = FEEDBACK_CONTACT_EMAIL;

export interface BoundReauthOptions {
  expectedUid?: string;
  expectedEpoch?: number;
  targetUser?: User | null;
}

export type ReauthenticationErrorCode =
  | 'cancelled'
  | 'popup_blocked'
  | 'invalid_credential'
  | 'user_mismatch'
  | 'account_changed'
  | 'network'
  | 'too_many_requests'
  | 'session_expired'
  | 'unsupported_provider'
  | 'stale_session'
  | 'unknown';

export class ReauthenticationError extends Error {
  readonly code: ReauthenticationErrorCode;

  constructor(code: ReauthenticationErrorCode, message: string) {
    super(message);
    this.name = 'ReauthenticationError';
    this.code = code;
  }
}

export interface DeletedAccountExitResult {
  skippedStale: boolean;
  signOutOk: boolean;
  localCleanupOk: boolean;
  warning?: string;
}

export interface SupportedReauthProviders {
  hasGoogle: boolean;
  hasPassword: boolean;
}

interface AccountDeletionApiPayload {
  deleted?: boolean;
  alreadyDeleted?: boolean;
  status?: string;
  completedAt?: string;
  error?: string;
  errorCode?: string;
  retryable?: boolean;
  retryAfterSeconds?: number;
  maxAuthAgeSeconds?: number;
}

export type AccountDeletionResult =
  | {
      outcome: 'completed';
      alreadyDeleted: boolean;
      completedAt: string | null;
    }
  | {
      outcome: 'account_changed';
      message: string;
    }
  | {
      outcome: 'stale_session';
    }
  | {
      outcome: 'recent_login_required';
      maxAuthAgeSeconds: number;
    }
  | {
      outcome: 'unavailable';
      retryable: boolean;
      mayHaveStarted: boolean;
      message: string;
    }
  | {
      outcome: 'in_progress';
      retryable: boolean;
      retryAfterSeconds?: number;
      message: string;
    }
  | {
      outcome: 'retryable_failure';
      errorCode: string;
      mayHaveStarted: boolean;
      retryAfterSeconds?: number;
      message: string;
    }
  | {
      outcome: 'non_retryable_failure';
      errorCode: string;
      mayHaveStarted: boolean;
      authExpired?: boolean;
      message: string;
    }
  | {
      outcome: 'network_unknown';
      message: string;
    };

function decodeBase64UrlUtf8(segment: string): string | null {
  if (!segment || !/^[A-Za-z0-9_-]+={0,2}$/.test(segment)) {
    return null;
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const remainder = normalized.length % 4;
  if (remainder === 1) {
    return null;
  }
  const padded = remainder === 0 ? normalized : normalized + '='.repeat(4 - remainder);
  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      if (typeof TextDecoder !== 'undefined') {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      }
      return binary;
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(padded, 'base64').toString('utf8');
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Extracts the subject UID (`sub` / `user_id`) from a Firebase ID token JWT payload.
 * Fails closed (`null`) if the token is not a well-formed 3-segment JWT, has invalid
 * base64url JSON, lacks a non-empty subject claim, or has conflicting `sub` and `user_id` claims.
 */
export function extractFirebaseIdTokenSubjectUid(token: string | null | undefined): string | null {
  if (typeof token !== 'string') {
    return null;
  }
  const trimmed = token.trim();
  if (!trimmed) {
    return null;
  }
  const segments = trimmed.split('.');
  if (segments.length !== 3 || !segments[0] || !segments[1] || !segments[2]) {
    return null;
  }
  const payloadJson = decodeBase64UrlUtf8(segments[1]);
  if (!payloadJson) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const claims = parsed as Record<string, unknown>;
  const sub = typeof claims.sub === 'string' && claims.sub.trim() ? claims.sub.trim() : null;
  const userId =
    typeof claims.user_id === 'string' && claims.user_id.trim() ? claims.user_id.trim() : null;
  if (sub && userId && sub !== userId) {
    return null;
  }
  return sub ?? userId;
}

/**
 * Verifies that a Firebase ID token's subject UID matches the confirmed account UID.
 */
export function doesFirebaseTokenMatchUid(
  token: string | null | undefined,
  expectedUid: string
): boolean {
  const cleanExpected = typeof expectedUid === 'string' ? expectedUid.trim() : '';
  if (!cleanExpected) {
    return false;
  }
  const subjectUid = extractFirebaseIdTokenSubjectUid(token);
  return subjectUid !== null && subjectUid === cleanExpected;
}

export function getSupportedReauthProviders(user: User | null): SupportedReauthProviders {
  const providerData = Array.isArray(user?.providerData) ? user.providerData : [];
  let hasGoogle = false;
  let hasPassword = false;
  for (const entry of providerData) {
    if (entry?.providerId === 'google.com') {
      hasGoogle = true;
    } else if (entry?.providerId === 'password') {
      hasPassword = true;
    }
  }
  return { hasGoogle, hasPassword };
}

/**
 * Checks the Firebase ID token's auth_time claim locally to determine whether
 * recent reauthentication (within the backend's 5-minute window) is needed.
 * Always treats the server's 403 `recent_login_required` response as authoritative
 * even if local clock checks pass.
 */
export async function checkRequiresReauthentication(
  user: User | null,
  nowMs: number = Date.now()
): Promise<boolean> {
  if (!user || typeof user.getIdTokenResult !== 'function') {
    return false;
  }
  try {
    const tokenResult = await user.getIdTokenResult(false);
    const rawAuthTimeClaim = tokenResult?.claims?.auth_time;
    let authTimeSec: number | null = null;

    if (typeof rawAuthTimeClaim === 'number' && Number.isFinite(rawAuthTimeClaim)) {
      authTimeSec = rawAuthTimeClaim;
    } else if (typeof rawAuthTimeClaim === 'string' && rawAuthTimeClaim.trim()) {
      const parsed = Number(rawAuthTimeClaim);
      if (Number.isFinite(parsed)) {
        authTimeSec = parsed;
      }
    } else if (typeof tokenResult?.authTime === 'string' && tokenResult.authTime.trim()) {
      const parsedMs = Date.parse(tokenResult.authTime);
      if (Number.isFinite(parsedMs)) {
        authTimeSec = Math.floor(parsedMs / 1000);
      }
    }

    if (authTimeSec === null || authTimeSec <= 0) {
      return true;
    }

    const nowSec = Math.floor(nowMs / 1000);
    if (authTimeSec > nowSec + 60) {
      return true;
    }
    return nowSec - authTimeSec >= RECENT_AUTH_CLIENT_BUFFER_SECONDS;
  } catch {
    // Fall back to authoritative server check if local token inspection fails.
    return false;
  }
}

function parseRetryAfterHeader(headers: Headers): number | undefined {
  const raw = headers.get('retry-after');
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function sanitizeClientMessage(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 320) return fallback;
  // Never surface stack traces or raw internal exception strings.
  if (/\n\s*at\s+|Error:|TypeError:|FirebaseError:|ECONNREFUSED|SQLITE/i.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export interface RequestAccountDeletionOptions {
  expectedUid: string;
  targetUser?: User | null;
  getIdToken?: (forceRefresh?: boolean) => Promise<string | null>;
  tokenOverride?: string | null;
  expectedEpoch?: number;
  getAuthSessionEpoch?: () => number;
  getActiveUid?: () => string | null;
  isSessionActive?: () => boolean;
  onBeforeSendRequest?: () => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Calls POST /api/account/delete with strict confirmation and account-binding semantics:
 * - Binds token acquisition directly to the confirmed Firebase User when supplied.
 * - Verifies that the acquired token's JWT subject UID matches `expectedUid` before sending.
 * - Rechecks active account identity and session epoch immediately before sending.
 * - Aborts without submitting any request if any identity, token, or session mismatch occurs.
 * - Never sends a client-supplied UID or password, and never logs or persists tokens.
 * - Never auto-retries destructive requests.
 * - Only reports success on an authoritative HTTP 200 with deleted === true and status === 'completed'.
 */
export async function requestAccountDeletion(
  options: RequestAccountDeletionOptions
): Promise<AccountDeletionResult> {
  const confirmedUid = typeof options.expectedUid === 'string' ? options.expectedUid.trim() : '';

  const isConfirmedIdentityCurrent = (): boolean => {
    if (!confirmedUid) return false;
    if (options.targetUser && options.targetUser.uid !== confirmedUid) {
      return false;
    }
    if (options.getActiveUid && options.getActiveUid() !== confirmedUid) {
      return false;
    }
    if (
      typeof options.expectedEpoch === 'number' &&
      options.getAuthSessionEpoch &&
      options.getAuthSessionEpoch() !== options.expectedEpoch
    ) {
      return false;
    }
    if (options.isSessionActive && !options.isSessionActive()) {
      return false;
    }
    return true;
  };

  if (!isConfirmedIdentityCurrent()) {
    return {
      outcome: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    };
  }

  let token: string | null = null;
  if (typeof options.tokenOverride === 'string' && options.tokenOverride.trim()) {
    token = options.tokenOverride.trim();
  } else if (options.targetUser && typeof options.targetUser.getIdToken === 'function') {
    try {
      token = await options.targetUser.getIdToken(false);
    } catch {
      token = null;
    }
  } else if (typeof options.getIdToken === 'function') {
    try {
      token = await options.getIdToken(false);
    } catch {
      token = null;
    }
  }

  if (!isConfirmedIdentityCurrent()) {
    return {
      outcome: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    };
  }

  if (!token) {
    return {
      outcome: 'non_retryable_failure',
      errorCode: 'missing_auth_token',
      mayHaveStarted: false,
      authExpired: true,
      message: 'Your sign-in session has expired. Sign in again to delete your account.',
    };
  }

  if (!doesFirebaseTokenMatchUid(token, confirmedUid)) {
    return {
      outcome: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    };
  }

  if (
    !options.tokenOverride &&
    options.targetUser &&
    typeof options.targetUser.getIdTokenResult === 'function'
  ) {
    try {
      const tokenResult = await options.targetUser.getIdTokenResult(false);
      const claimSub =
        typeof tokenResult?.claims?.sub === 'string' && tokenResult.claims.sub.trim()
          ? tokenResult.claims.sub.trim()
          : null;
      const claimUserId =
        typeof tokenResult?.claims?.user_id === 'string' && tokenResult.claims.user_id.trim()
          ? tokenResult.claims.user_id.trim()
          : null;
      if ((claimSub && claimSub !== confirmedUid) || (claimUserId && claimUserId !== confirmedUid)) {
        return {
          outcome: 'account_changed',
          message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
        };
      }
    } catch {
      // Primary JWT subject verification above remains authoritative on the acquired token string.
    }
  }

  // Final synchronous recheck of active Firebase account and session epoch immediately before sending.
  if (!isConfirmedIdentityCurrent()) {
    return {
      outcome: 'account_changed',
      message: ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
    };
  }

  options.onBeforeSendRequest?.();

  try {
    const { response, data } = await fetchJsonWithTimeout<AccountDeletionApiPayload>(
      '/api/account/delete',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ confirmAccountDeletion: true }),
        skipGuestEligibilityHeader: true,
        timeoutMs: options.timeoutMs ?? 45_000,
        signal: options.signal,
      }
    );

    if (!isConfirmedIdentityCurrent()) {
      return { outcome: 'stale_session' };
    }

    if (response.ok) {
      if (data && data.deleted === true && data.status === 'completed') {
        return {
          outcome: 'completed',
          alreadyDeleted: data.alreadyDeleted === true,
          completedAt: typeof data.completedAt === 'string' ? data.completedAt : null,
        };
      }
      return {
        outcome: 'network_unknown',
        message:
          'Received an unexpected response while deleting your account. The final account status is unknown. Please refresh or sign in again to check your account status.',
      };
    }

    const errorCode =
      typeof data?.errorCode === 'string' && data.errorCode.trim()
        ? data.errorCode.trim()
        : `http_${response.status}`;
    const retryAfterSeconds =
      typeof data?.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0
        ? data.retryAfterSeconds
        : parseRetryAfterHeader(response.headers);

    if (response.status === 403 && errorCode === 'recent_login_required') {
      const maxAuthAgeSeconds =
        typeof data?.maxAuthAgeSeconds === 'number' && data.maxAuthAgeSeconds > 0
          ? data.maxAuthAgeSeconds
          : RECENT_AUTH_MAX_AGE_SECONDS;
      return {
        outcome: 'recent_login_required',
        maxAuthAgeSeconds,
      };
    }

    if (response.status === 409 && errorCode === 'account_deletion_in_progress') {
      const retryable = data?.retryable !== false;
      const waitHint = retryAfterSeconds
        ? ` Please wait about ${retryAfterSeconds} seconds before checking again.`
        : ' Please wait a moment before trying again.';
      return {
        outcome: 'in_progress',
        retryable,
        retryAfterSeconds,
        message: `Your account deletion is already in progress.${waitHint}`,
      };
    }

    if (response.status === 503 && errorCode === 'account_deletion_unavailable') {
      const rawError = typeof data?.error === 'string' ? data.error : '';
      const mayHaveStarted =
        data?.retryable === true ||
        /remain disabled|could not remove the Firebase Authentication/i.test(rawError);
      return {
        outcome: 'unavailable',
        retryable: data?.retryable === true,
        mayHaveStarted,
        message: ACCOUNT_DELETION_UNAVAILABLE_MESSAGE,
      };
    }

    if (errorCode === 'account_deletion_incomplete') {
      const retryable = data?.retryable !== false;
      const msg =
        'Account deletion started, but some stored records could not be verified as removed yet. Account changes remain restricted until deletion finishes. Select Retry Account Deletion to complete removal.';
      return retryable
        ? {
            outcome: 'retryable_failure',
            errorCode,
            mayHaveStarted: true,
            retryAfterSeconds,
            message: msg,
          }
        : {
            outcome: 'non_retryable_failure',
            errorCode,
            mayHaveStarted: true,
            message: msg,
          };
    }

    if (errorCode === 'account_deletion_auth_failed') {
      const retryable = data?.retryable !== false;
      const msg =
        'Your stored Breachroom data was removed, but removing your sign-in account failed due to a temporary service issue. Select Retry Account Deletion to finish deleting your account.';
      return retryable
        ? {
            outcome: 'retryable_failure',
            errorCode,
            mayHaveStarted: true,
            retryAfterSeconds,
            message: msg,
          }
        : {
            outcome: 'non_retryable_failure',
            errorCode,
            mayHaveStarted: true,
            message: msg,
          };
    }

    if (errorCode === 'account_deletion_failed') {
      const retryable = data?.retryable !== false;
      const msg =
        'Account deletion was interrupted before it could finish. Some account data may already have been removed. Select Retry Account Deletion to try again.';
      return retryable
        ? {
            outcome: 'retryable_failure',
            errorCode,
            mayHaveStarted: true,
            retryAfterSeconds,
            message: msg,
          }
        : {
            outcome: 'non_retryable_failure',
            errorCode,
            mayHaveStarted: true,
            message: msg,
          };
    }

    if (response.status === 429 || errorCode === 'rate_limit_exceeded') {
      const waitHint = retryAfterSeconds
        ? ` Wait ${retryAfterSeconds} seconds and try again.`
        : ' Please wait a few minutes before trying again.';
      return {
        outcome: 'retryable_failure',
        errorCode: 'rate_limit_exceeded',
        mayHaveStarted: false,
        retryAfterSeconds,
        message: `Too many account deletion requests.${waitHint}`,
      };
    }

    if (response.status === 401) {
      return {
        outcome: 'non_retryable_failure',
        errorCode,
        mayHaveStarted: false,
        authExpired: true,
        message:
          'Your sign-in session is no longer valid. Sign in again if you still want to delete your account.',
      };
    }

    if (response.status === 400 || response.status === 403) {
      return {
        outcome: 'non_retryable_failure',
        errorCode,
        mayHaveStarted: false,
        message: sanitizeClientMessage(
          data?.error,
          'This account deletion request could not be completed.'
        ),
      };
    }

    if (data?.retryable === true) {
      return {
        outcome: 'retryable_failure',
        errorCode,
        mayHaveStarted: true,
        retryAfterSeconds,
        message: sanitizeClientMessage(
          data?.error,
          'Account deletion could not finish due to a temporary service issue. Some data may already have been removed. Select Retry Account Deletion to try again.'
        ),
      };
    }

    return {
      outcome: 'non_retryable_failure',
      errorCode,
      mayHaveStarted: response.status >= 500,
      message: sanitizeClientMessage(
        data?.error,
        'Account deletion could not be completed right now. Please try again later or contact support.'
      ),
    };
  } catch (err) {
    if (!isConfirmedIdentityCurrent()) {
      return { outcome: 'stale_session' };
    }
    if (isAbortError(err) && options.signal?.aborted) {
      return { outcome: 'stale_session' };
    }
    if (isTimeoutError(err)) {
      return {
        outcome: 'network_unknown',
        message:
          'The request timed out while waiting for confirmation. Your account deletion may still be processing on the server. Refresh the page or sign in again to check your account status before retrying.',
      };
    }
    return {
      outcome: 'network_unknown',
      message:
        'A network error occurred before deletion could be confirmed. The final status of your account is unknown. Check your connection and refresh or sign in again to verify whether your account still exists.',
    };
  }
}
