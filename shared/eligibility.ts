/**
 * Phase 1.6 — Persistent Terms Acceptance & Age Eligibility Shared Contracts
 *
 * Policy versions are explicit, immutable strings that clients MUST send
 * explicitly on acceptance. Updating either constant requires all existing
 * users and guests to re-confirm acceptance before accessing gameplay or AI
 * endpoints.
 */

export const CURRENT_TERMS_VERSION = '2026-12-21-v1';
export const CURRENT_PRIVACY_VERSION = '2026-12-21-v1';
export const MINIMUM_AGE_REQUIREMENT = 18;

/** HTTP header used to carry a guest's server-issued opaque eligibility token. */
export const ELIGIBILITY_TOKEN_HEADER = 'x-eligibility-token';

/** Machine-readable error code returned with HTTP 403 when eligibility is missing/outdated. */
export const ELIGIBILITY_ERROR_CODE = 'eligibility_required';

/** Maximum lifetime for server-issued guest opaque eligibility tokens (24 hours). */
export const GUEST_ELIGIBILITY_TTL_MS = 24 * 60 * 60 * 1000;

export type EligibilityScope = 'user' | 'guest';

export type EligibilityFailureReason =
  | 'missing'
  | 'outdated_policy'
  | 'invalid_guest_token'
  | 'expired_guest_token';

/**
 * Persisted legal acceptance record for an authenticated Firebase user.
 * Stored under `users/{uid}/private/legalAcceptance` in Firestore (Admin SDK only)
 * and `legal-acceptances.json` in LocalAtomicStore.
 *
 * Contains zero extra personal data (no DOB, IP, user-agent, or identity docs).
 */
export interface UserLegalAcceptanceRecord {
  uid: string;
  minimumAge: number;
  ageConfirmed: true;
  termsAccepted: true;
  privacyAcknowledged: true;
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: string;
  updatedAt: string;
}

/**
 * Persisted server-side guest eligibility record indexed by SHA-256 token hash.
 * Stored under `guestEligibilityTokens/{tokenHash}` in Firestore (Admin SDK only)
 * and `guest-eligibility-tokens.json` in LocalAtomicStore.
 *
 * Contains zero PII and cannot substitute for an authenticated user.
 */
export interface GuestEligibilityRecord {
  tokenHash: string;
  minimumAge: number;
  ageConfirmed: true;
  termsAccepted: true;
  privacyAcknowledged: true;
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: string;
  expiresAt: string;
  expiresAtMs: number;
}

/** Response returned by GET /api/eligibility/status. */
export interface EligibilityStatusResponse {
  eligible: boolean;
  scope: EligibilityScope;
  requiredTermsVersion: string;
  requiredPrivacyVersion: string;
  minimumAge: number;
  acceptedTermsVersion: string | null;
  acceptedPrivacyVersion: string | null;
  acceptedAt: string | null;
  expiresAt: string | null;
  requiresReacceptance: boolean;
  reason?: EligibilityFailureReason;
}

/** Request payload accepted by POST /api/eligibility/accept. */
export interface EligibilityAcceptRequest {
  ageConfirmed: boolean;
  termsAccepted: boolean;
  termsVersion: string;
  privacyVersion: string;
}

/** Response returned by POST /api/eligibility/accept on HTTP 200. */
export interface EligibilityAcceptResponse {
  eligible: true;
  scope: EligibilityScope;
  termsVersion: string;
  privacyVersion: string;
  minimumAge: number;
  acceptedAt: string;
  expiresAt: string | null;
  /** Present ONLY when `scope === 'guest'`. Stored in browser sessionStorage. */
  guestToken?: string;
}

/** Standard HTTP 403 error payload when protected gameplay/AI endpoints reject ineligible callers. */
export interface EligibilityRequiredErrorPayload {
  error: string;
  errorCode: typeof ELIGIBILITY_ERROR_CODE;
  scope: EligibilityScope;
  reason: EligibilityFailureReason;
  requiredTermsVersion: string;
  requiredPrivacyVersion: string;
  minimumAge: number;
  requiresReacceptance: boolean;
}

/** Checks whether a persisted legal acceptance record satisfies the current policy versions and age minimum. */
export function isAcceptanceCurrent(
  record:
    | Pick<
        UserLegalAcceptanceRecord,
        'ageConfirmed' | 'termsAccepted' | 'privacyAcknowledged' | 'minimumAge' | 'termsVersion' | 'privacyVersion'
      >
    | null
    | undefined,
  requiredTermsVersion: string = CURRENT_TERMS_VERSION,
  requiredPrivacyVersion: string = CURRENT_PRIVACY_VERSION
): boolean {
  if (!record) return false;
  return (
    record.ageConfirmed === true &&
    record.termsAccepted === true &&
    record.privacyAcknowledged === true &&
    typeof record.minimumAge === 'number' &&
    record.minimumAge >= MINIMUM_AGE_REQUIREMENT &&
    record.termsVersion === requiredTermsVersion &&
    record.privacyVersion === requiredPrivacyVersion
  );
}

/** Checks whether a guest eligibility record is both version-current and unexpired at `nowMs`. */
export function isGuestEligibilityValid(
  record: GuestEligibilityRecord | null | undefined,
  nowMs: number = Date.now(),
  requiredTermsVersion: string = CURRENT_TERMS_VERSION,
  requiredPrivacyVersion: string = CURRENT_PRIVACY_VERSION
): boolean {
  if (!record) return false;
  if (!Number.isFinite(record.expiresAtMs) || record.expiresAtMs <= nowMs) {
    return false;
  }
  return isAcceptanceCurrent(record, requiredTermsVersion, requiredPrivacyVersion);
}
