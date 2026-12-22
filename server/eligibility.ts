import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
  isAcceptanceCurrent,
  isGuestEligibilityValid,
  type EligibilityFailureReason,
  type EligibilityRequiredErrorPayload,
  type EligibilityStatusResponse,
  type GuestEligibilityRecord,
  type UserLegalAcceptanceRecord,
} from '../shared/eligibility';
import type { AuthenticatedUser } from './auth';
import type { PersistenceStore } from './store';

/**
 * Guest Opaque Bearer Credential Security & Limitations Note:
 *
 * - Guest eligibility uses a cryptographically random 256-bit opaque bearer token
 *   (`crypto.randomBytes(32).toString('base64url')`) stored in the browser's `sessionStorage`.
 * - Only the SHA-256 hash of the token, accepted policy versions, and a bounded TTL
 *   (<= 24 hours) are persisted server-side. Zero PII, zero signing secrets, zero HMAC
 *   frameworks, and zero browser fingerprinting are used.
 * - Limitations:
 *   1. As a bearer credential, anyone possessing the raw guest token within its TTL can
 *      present it for guest-scoped eligibility checks.
 *   2. Tokens are scoped to the browser session (`sessionStorage`) and expire server-side
 *      after at most 24 hours; clearing sessionStorage or opening a new browser session
 *      requires fresh confirmation.
 *   3. Guest tokens are strictly ignored whenever a request carries an authenticated
 *      Firebase user identity and can never substitute for authenticated acceptance.
 */

const OPAQUE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function generateOpaqueGuestToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function isValidOpaqueGuestTokenFormat(token: unknown): token is string {
  return typeof token === 'string' && OPAQUE_TOKEN_PATTERN.test(token);
}

export function hashGuestEligibilityToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function extractGuestEligibilityToken(req: Request): string | null {
  const headerValue = req.header(ELIGIBILITY_TOKEN_HEADER);
  if (typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildEligibilityRequiredPayload(
  status: EligibilityStatusResponse
): EligibilityRequiredErrorPayload {
  const reason: EligibilityFailureReason = status.reason ?? 'missing';
  let error =
    'You must confirm that you are at least 18 years old and agree to the Terms of Use and Privacy Policy before continuing.';
  if (reason === 'outdated_policy') {
    error =
      'Our Terms of Use or Privacy Policy has been updated. Please review and accept the latest version to continue.';
  } else if (reason === 'expired_guest_token') {
    error =
      'Your guest eligibility confirmation has expired. Please confirm your age and accept the Terms of Use and Privacy Policy again.';
  } else if (reason === 'invalid_guest_token') {
    error =
      'Your guest eligibility confirmation is no longer valid. Please confirm your age and accept the Terms of Use and Privacy Policy again.';
  }
  return {
    error,
    errorCode: ELIGIBILITY_ERROR_CODE,
    scope: status.scope,
    reason,
    requiredTermsVersion: status.requiredTermsVersion,
    requiredPrivacyVersion: status.requiredPrivacyVersion,
    minimumAge: status.minimumAge,
    requiresReacceptance: status.requiresReacceptance,
  };
}

export interface EligibilityEvaluationOptions {
  store: PersistenceStore;
  user: AuthenticatedUser | null;
  guestToken: string | null;
  nowMs?: number;
  requiredTermsVersion?: string;
  requiredPrivacyVersion?: string;
}

export async function evaluateRequestEligibility(
  options: EligibilityEvaluationOptions
): Promise<{
  status: EligibilityStatusResponse;
  userRecord?: UserLegalAcceptanceRecord | null;
  guestRecord?: GuestEligibilityRecord | null;
}> {
  const nowMs = options.nowMs ?? Date.now();
  const requiredTermsVersion = options.requiredTermsVersion ?? CURRENT_TERMS_VERSION;
  const requiredPrivacyVersion = options.requiredPrivacyVersion ?? CURRENT_PRIVACY_VERSION;

  // Authenticated callers MUST rely exclusively on their own server-persisted user record.
  // Guest tokens can NEVER satisfy an authenticated user's eligibility check.
  if (options.user) {
    const userRecord = await options.store.getUserLegalAcceptance(options.user.uid);
    if (!userRecord) {
      return {
        userRecord: null,
        status: {
          eligible: false,
          scope: 'user',
          requiredTermsVersion,
          requiredPrivacyVersion,
          minimumAge: MINIMUM_AGE_REQUIREMENT,
          acceptedTermsVersion: null,
          acceptedPrivacyVersion: null,
          acceptedAt: null,
          expiresAt: null,
          requiresReacceptance: false,
          reason: 'missing',
        },
      };
    }

    const current = isAcceptanceCurrent(userRecord, requiredTermsVersion, requiredPrivacyVersion);
    return {
      userRecord,
      status: {
        eligible: current,
        scope: 'user',
        requiredTermsVersion,
        requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: userRecord.termsVersion,
        acceptedPrivacyVersion: userRecord.privacyVersion,
        acceptedAt: userRecord.acceptedAt,
        expiresAt: null,
        requiresReacceptance: !current,
        ...(current ? {} : { reason: 'outdated_policy' as const }),
      },
    };
  }

  // Guest caller: validate opaque bearer token via SHA-256 hash lookup in persistence store.
  if (!options.guestToken) {
    return {
      guestRecord: null,
      status: {
        eligible: false,
        scope: 'guest',
        requiredTermsVersion,
        requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: null,
        acceptedPrivacyVersion: null,
        acceptedAt: null,
        expiresAt: null,
        requiresReacceptance: false,
        reason: 'missing',
      },
    };
  }

  if (!isValidOpaqueGuestTokenFormat(options.guestToken)) {
    return {
      guestRecord: null,
      status: {
        eligible: false,
        scope: 'guest',
        requiredTermsVersion,
        requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: null,
        acceptedPrivacyVersion: null,
        acceptedAt: null,
        expiresAt: null,
        requiresReacceptance: false,
        reason: 'invalid_guest_token',
      },
    };
  }

  const tokenHash = hashGuestEligibilityToken(options.guestToken);
  const guestRecord = await options.store.getGuestEligibilityByHash(tokenHash);
  if (!guestRecord) {
    return {
      guestRecord: null,
      status: {
        eligible: false,
        scope: 'guest',
        requiredTermsVersion,
        requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: null,
        acceptedPrivacyVersion: null,
        acceptedAt: null,
        expiresAt: null,
        requiresReacceptance: false,
        reason: 'invalid_guest_token',
      },
    };
  }

  if (!Number.isFinite(guestRecord.expiresAtMs) || guestRecord.expiresAtMs <= nowMs) {
    return {
      guestRecord,
      status: {
        eligible: false,
        scope: 'guest',
        requiredTermsVersion,
        requiredPrivacyVersion,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        acceptedTermsVersion: guestRecord.termsVersion,
        acceptedPrivacyVersion: guestRecord.privacyVersion,
        acceptedAt: guestRecord.acceptedAt,
        expiresAt: guestRecord.expiresAt,
        requiresReacceptance: false,
        reason: 'expired_guest_token',
      },
    };
  }

  const current = isGuestEligibilityValid(
    guestRecord,
    nowMs,
    requiredTermsVersion,
    requiredPrivacyVersion
  );
  return {
    guestRecord,
    status: {
      eligible: current,
      scope: 'guest',
      requiredTermsVersion,
      requiredPrivacyVersion,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      acceptedTermsVersion: guestRecord.termsVersion,
      acceptedPrivacyVersion: guestRecord.privacyVersion,
      acceptedAt: guestRecord.acceptedAt,
      expiresAt: guestRecord.expiresAt,
      requiresReacceptance: !current,
      ...(current ? {} : { reason: 'outdated_policy' as const }),
    },
  };
}

export interface EligibilityMiddlewareDeps {
  store: PersistenceStore;
  resolveOptionalUser: (req: Request) => Promise<AuthenticatedUser | null>;
  nowFn?: () => number;
  onError?: (err: unknown, req: Request) => void;
}

/**
 * Express middleware that enforces server-verified Terms acceptance and 18+ eligibility
 * for both authenticated users (via `users/{uid}/private/legalAcceptance`) and guests
 * (via SHA-256 hashed opaque bearer token in `X-Eligibility-Token`).
 *
 * Fails closed: returns 403 `eligibility_required` when unaccepted/outdated/expired,
 * 401 when an invalid Authorization header is supplied, and 503 if persistence fails.
 */
export function createRequireEligibilityMiddleware(deps: EligibilityMiddlewareDeps) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    let user: AuthenticatedUser | null = req.authUser ?? null;
    if (!user) {
      const authHeader = req.header('authorization');
      if (authHeader && authHeader.trim().length > 0) {
        try {
          user = await deps.resolveOptionalUser(req);
        } catch {
          res.status(401).json({ error: 'Invalid or expired authentication token.' });
          return;
        }
        if (!user) {
          res.status(401).json({ error: 'Invalid or expired authentication token.' });
          return;
        }
        req.authUser = user;
      }
    }

    try {
      const { status } = await evaluateRequestEligibility({
        store: deps.store,
        user,
        guestToken: user ? null : extractGuestEligibilityToken(req),
        nowMs: deps.nowFn ? deps.nowFn() : Date.now(),
      });

      if (!status.eligible) {
        res.status(403).json(buildEligibilityRequiredPayload(status));
        return;
      }

      next();
    } catch (err) {
      deps.onError?.(err, req);
      res.status(503).json({
        error: 'Unable to verify eligibility status right now. Please try again.',
        errorCode: 'eligibility_verification_unavailable',
        retryable: true,
      });
    }
  };
}
