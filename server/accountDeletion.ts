import type { Request } from 'express';
import type { AuthenticatedUser } from './auth';
import type { ServerConfig } from './config';

export const RECENT_AUTH_MAX_AGE_SECONDS = 5 * 60;
export const RECENT_AUTH_MAX_AGE_MS = RECENT_AUTH_MAX_AGE_SECONDS * 1000;
export const ACCOUNT_DELETION_LEASE_TTL_MS = 90_000;
export const ACCOUNT_DELETION_INCOMPLETE_TTL_MS = 24 * 60 * 60_000;
export const ACCOUNT_DELETION_COMPLETED_TTL_MS = 2 * 60 * 60_000;
export const FIRESTORE_DELETE_BATCH_SIZE = 400;

const VALID_FIREBASE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

const TARGET_UID_SPOOF_FIELDS = [
  'uid',
  'userId',
  'targetUid',
  'accountId',
  'deleteUid',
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
  expiresAtMs: number;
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
  readonly retryable = false;

  constructor(
    message = 'This account is currently being deleted or has been deleted. Mutations are disabled.'
  ) {
    super(message);
    this.name = 'AccountDeletionBlockedError';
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
  config: Pick<ServerConfig, 'firestoreAdminEnabled' | 'firebaseProjectId'>
): AccountDeletionAuthAdmin {
  const getAdminAuth = async () => {
    if (!config.firestoreAdminEnabled || !config.firebaseProjectId) {
      throw new AccountDeletionUnavailableError(
        'Account deletion requires full server-side Firebase Admin access and is unavailable in this environment.'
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
        await auth.getUser(uid);
        return { available: true as const, userExists: true };
      } catch (err) {
        const code = getFirebaseErrorCode(err);
        if (code === 'auth/user-not-found') {
          // Proves roles/firebaseauth.admin IAM access works AND supports idempotent retries
          // if a prior deletion attempt already completed Step 9 (deleteUser).
          return { available: true as const, userExists: false };
        }
        throw new AccountDeletionUnavailableError(
          'Account deletion is unavailable because server authentication management permissions are not configured.',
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
