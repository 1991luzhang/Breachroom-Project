import type { Request } from 'express';
import type { AuthenticatedUser } from './auth';
import type { ServerConfig } from './config';

export const RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60;
export const RECENT_AUTH_MAX_AGE_MS = RECENT_AUTH_MAX_AGE_SECONDS * 1000;
export const ACCOUNT_DELETION_LEASE_TTL_MS = 90_000;
// Firebase ID tokens remain valid for up to 1 hour after issuance; 2 hours safely covers
// all outstanding ID tokens plus clock-skew headroom for completed deletion tombstones.
export const ACCOUNT_DELETION_COMPLETED_TTL_MS = 2 * 60 * 60_000;
export const FIRESTORE_DELETE_BATCH_SIZE = 400;

export const VALID_FIREBASE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const TARGET_UID_SPOOF_FIELDS = [
  'uid',
  'userId',
  'targetUid',
  'accountId',
  'deleteUid',
] as const;

const DIRECT_UID_RATE_LIMIT_PREFIXES = [
  'migrate:',
  'campaign-session:',
  'campaign-draft:',
  'campaign-hint:',
  'campaign-mistake:',
  'campaign:',
  'campaign-sol:',
  'leaderboard:',
  'library:',
] as const;

export type AccountDeletionLifecycleStatus = 'in_progress' | 'failed' | 'completed';

export interface AccountDeletionStatusRecord {
  status: AccountDeletionLifecycleStatus;
  leaseId: string | null;
  leaseExpiresAtMs: number;
  attemptCount: number;
  lastStage: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string | null;
  // Null for incomplete ('in_progress' | 'failed') records so write protection never expires
  // until deletion completes; populated only when status === 'completed'.
  expiresAtMs: number | null;
}

export class AccountDeletionUnavailableError extends Error {
  readonly statusCode = 503;
  readonly errorCode = 'account_deletion_unavailable';
  readonly retryable: boolean;

  constructor(
    message = 'Account deletion is unavailable in this environment.',
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AccountDeletionUnavailableError';
    this.retryable = options?.retryable ?? false;
  }
}

export class AccountDeletionBlockedError extends Error {
  readonly statusCode = 409;
  readonly errorCode = 'account_deletion_in_progress';
  readonly retryable: boolean;

  constructor(
    message = 'This account is currently being deleted or has been deleted. Mutations are disabled.',
    options?: { retryable?: boolean }
  ) {
    super(message);
    this.name = 'AccountDeletionBlockedError';
    this.retryable = options?.retryable ?? false;
  }
}

export class AccountDeletionLeaseLostError extends AccountDeletionBlockedError {
  constructor(
    message = 'Account deletion processing lease expired or was acquired by another worker. Please retry if deletion is not yet complete.'
  ) {
    super(message, { retryable: true });
    this.name = 'AccountDeletionLeaseLostError';
  }
}

export class AccountDeletionAuthFailureError extends Error {
  readonly statusCode = 503;
  readonly errorCode = 'account_deletion_auth_failed';
  readonly retryable = true;

  constructor(
    message = 'Account data was removed, but authentication record removal could not be completed right now. Please retry to finish deleting your account.',
    options?: { cause?: unknown }
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AccountDeletionAuthFailureError';
  }
}

export interface AccountDeletionAuthAdmin {
  verifyCapability(uid: string): Promise<{ available: true; userExists: boolean }>;
  deleteUser(uid: string): Promise<{ deleted: boolean; alreadyDeleted: boolean }>;
}

function getFirebaseErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const obj = err as { code?: unknown; errorInfo?: { code?: unknown } };
  if (typeof obj.code === 'string') return obj.code;
  if (typeof obj.code === 'number') return String(obj.code);
  if (obj.errorInfo && typeof obj.errorInfo.code === 'string') return obj.errorInfo.code;
  return '';
}

export function isFirebasePermissionOrConfigError(err: unknown): boolean {
  const code = getFirebaseErrorCode(err).toLowerCase();
  if (
    code === '7' ||
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    code.includes('insufficient-permission') ||
    code.includes('invalid-credential') ||
    code.includes('project-not-found') ||
    code.includes('unauthenticated')
  ) {
    return true;
  }
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('insufficient permission') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('caller does not have permission')
  );
}

export function createFirebaseAccountDeletionAuthAdmin(
  config: Pick<ServerConfig, 'firestoreAdminEnabled' | 'firebaseProjectId'> & {
    accountDeletionEnabled?: boolean;
  }
): AccountDeletionAuthAdmin {
  const getAdminAuth = async () => {
    if (
      config.accountDeletionEnabled === false ||
      !config.firestoreAdminEnabled ||
      !config.firebaseProjectId
    ) {
      throw new AccountDeletionUnavailableError(
        'Account deletion is not enabled or lacks full server-side Firebase Admin configuration in this environment.'
      );
    }
    const { getApp, getApps, initializeApp } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    const app = getApps().length
      ? getApp()
      : initializeApp({ projectId: config.firebaseProjectId });
    return getAuth(app);
  };

  return {
    async verifyCapability(uid: string) {
      const auth = await getAdminAuth();
      try {
        // Non-destructive reachability & firebaseauth.users.get preflight only.
        // Note: getUser() does NOT prove firebaseauth.users.delete permission; operator
        // confirmation of roles/firebaseauth.admin is gated by ACCOUNT_DELETION_ENABLED=true
        // before destructive execution, and deleteUser() enforces firebaseauth.users.delete
        // while preserving the persistent deletion guard on failure.
        await auth.getUser(uid);
        return { available: true as const, userExists: true };
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        if (code === 'auth/user-not-found') {
          // Supports idempotent retries if a prior deletion attempt already removed the Auth user.
          return { available: true as const, userExists: false };
        }
        throw new AccountDeletionUnavailableError(
          'Account deletion is unavailable because server authentication management access is not configured or temporarily unreachable.',
          { retryable: !isFirebasePermissionOrConfigError(err), cause: err }
        );
      }
    },

    async deleteUser(uid: string) {
      const auth = await getAdminAuth();
      try {
        await auth.deleteUser(uid);
        return { deleted: true, alreadyDeleted: false };
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        if (code === 'auth/user-not-found') {
          return { deleted: false, alreadyDeleted: true };
        }
        if (isFirebasePermissionOrConfigError(err)) {
          throw new AccountDeletionUnavailableError(
            'Account deletion could not remove the Firebase Authentication user due to insufficient server permissions.',
            { retryable: false, cause: err }
          );
        }
        throw new AccountDeletionAuthFailureError(undefined, { cause: err });
      }
    },
  };
}

export type DeletionRequestValidationResult =
  | { ok: true; uid: string }
  | {
      ok: false;
      statusCode: 400 | 401 | 403;
      errorCode:
        | 'authentication_required'
        | 'guest_account_not_supported'
        | 'invalid_account_uid'
        | 'forbidden_target_uid'
        | 'deletion_confirmation_required'
        | 'recent_login_required';
      error: string;
      extra?: Record<string, unknown>;
    };

export function validateRecentAuthTime(
  authTimeSeconds: unknown,
  nowMs: number
): { valid: true } | { valid: false; reason: 'missing' | 'invalid' | 'future' | 'stale' } {
  if (authTimeSeconds === undefined || authTimeSeconds === null) {
    return { valid: false, reason: 'missing' };
  }
  if (
    typeof authTimeSeconds !== 'number' ||
    !Number.isFinite(authTimeSeconds) ||
    authTimeSeconds <= 0
  ) {
    return { valid: false, reason: 'invalid' };
  }
  const authTimeMs = authTimeSeconds * 1000;
  if (authTimeMs > nowMs) {
    return { valid: false, reason: 'future' };
  }
  if (nowMs - authTimeMs > RECENT_AUTH_MAX_AGE_MS) {
    return { valid: false, reason: 'stale' };
  }
  return { valid: true };
}

export function validateAccountDeletionRequest(
  req: Request,
  authUser: AuthenticatedUser | null | undefined,
  nowMs: number
): DeletionRequestValidationResult {
  if (!authUser || typeof authUser.uid !== 'string' || !authUser.uid.trim()) {
    return {
      ok: false,
      statusCode: 401,
      errorCode: 'authentication_required',
      error: 'Authentication required. Sign in to delete your account.',
    };
  }

  if (authUser.signInProvider === 'anonymous') {
    return {
      ok: false,
      statusCode: 403,
      errorCode: 'guest_account_not_supported',
      error: 'Guest sessions do not have a registered account to delete.',
    };
  }

  const uid = authUser.uid.trim();
  if (!VALID_FIREBASE_UID_RE.test(uid)) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: 'invalid_account_uid',
      error: 'Invalid authenticated account identifier.',
    };
  }

  // Never allow any caller (including administrators/developers) to target another user's UID
  // via request body or query parameters.
  const rawBody = req.body;
  const bodyObj =
    rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
      ? (rawBody as Record<string, unknown>)
      : null;
  const queryObj =
    req.query && typeof req.query === 'object'
      ? (req.query as Record<string, unknown>)
      : {};

  for (const field of TARGET_UID_SPOOF_FIELDS) {
    if (bodyObj && Object.prototype.hasOwnProperty.call(bodyObj, field) && bodyObj[field] !== undefined) {
      if (typeof bodyObj[field] !== 'string' || bodyObj[field] !== uid) {
        return {
          ok: false,
          statusCode: 403,
          errorCode: 'forbidden_target_uid',
          error: 'You may only delete your own authenticated account.',
        };
      }
    }
    if (Object.prototype.hasOwnProperty.call(queryObj, field) && queryObj[field] !== undefined) {
      if (typeof queryObj[field] !== 'string' || queryObj[field] !== uid) {
        return {
          ok: false,
          statusCode: 403,
          errorCode: 'forbidden_target_uid',
          error: 'You may only delete your own authenticated account.',
        };
      }
    }
  }

  // Explicit confirmation required in JSON request body before checking/modifying anything
  if (!bodyObj || bodyObj.confirmAccountDeletion !== true) {
    return {
      ok: false,
      statusCode: 400,
      errorCode: 'deletion_confirmation_required',
      error:
        'Explicit account deletion confirmation is required (`confirmAccountDeletion: true`).',
    };
  }

  const recentAuth = validateRecentAuthTime(authUser.authTimeSeconds, nowMs);
  if (!recentAuth.valid) {
    return {
      ok: false,
      statusCode: 403,
      errorCode: 'recent_login_required',
      error:
        'Recent sign-in is required to delete your account. Please sign in again within 5 minutes and retry.',
      extra: {
        maxAuthAgeSeconds: RECENT_AUTH_MAX_AGE_SECONDS,
      },
    };
  }

  return { ok: true, uid };
}

/**
 * Enumerates every per-UID rate-limit bucket key used across `server/app.ts` and
 * `server/academyRoutes.ts` so `rateLimits/{sha256(bucketKey)}` documents associated
 * with the deleted user are deterministically removed without scanning or touching
 * guest/IP or other users' rate-limit buckets.
 */
export function buildUserRateLimitBucketKeys(uid: string): string[] {
  const subjectKey = `user:${uid}`;
  return [
    `eligibility-accept:${subjectKey}`,
    `feedback:${subjectKey}`,
    `account-export:${subjectKey}`,
    `account-delete:${subjectKey}`,
    `migrate:${uid}`,
    `campaign-session:${uid}`,
    `campaign-draft:${uid}`,
    `campaign-hint:${uid}`,
    `campaign-mistake:${uid}`,
    `campaign:${uid}`,
    `campaign-sol:${uid}`,
    `campaign-r2lookup:${subjectKey}`,
    `guest-campaign-hint:${subjectKey}`,
    `guest-campaign:${subjectKey}`,
    `guest-campaign-sol:${subjectKey}`,
    `leaderboard:${uid}`,
    `gen:${subjectKey}`,
    `guest-sample:${subjectKey}`,
    `library:${uid}`,
    `hint:${subjectKey}`,
    `eval:${subjectKey}`,
    `giveup:${subjectKey}`,
    `replay:${subjectKey}`,
    `tutor:${subjectKey}`,
    `academy-read:${subjectKey}`,
    `academy-action:${subjectKey}`,
  ];
}

/**
 * Extracts the authenticated user UID from a rate-limit bucket key (excluding
 * `account-delete:*`, which must remain usable to rate-limit deletion retries
 * when an incomplete deletion record exists).
 */
export function extractUidFromRateLimitBucketKey(bucketKey: string): string | null {
  if (!bucketKey || bucketKey.startsWith('account-delete:')) {
    return null;
  }
  const userMarkerIdx = bucketKey.indexOf(':user:');
  if (userMarkerIdx > 0) {
    const uid = bucketKey.slice(userMarkerIdx + ':user:'.length).trim();
    return VALID_FIREBASE_UID_RE.test(uid) ? uid : null;
  }
  for (const prefix of DIRECT_UID_RATE_LIMIT_PREFIXES) {
    if (bucketKey.startsWith(prefix)) {
      const uid = bucketKey.slice(prefix.length).trim();
      return VALID_FIREBASE_UID_RE.test(uid) ? uid : null;
    }
  }
  return null;
}
