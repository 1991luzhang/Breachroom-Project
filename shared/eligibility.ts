export const CURRENT_TERMS_VERSION = '2026-12-21-v1';
export const CURRENT_PRIVACY_VERSION = '2026-12-21-v1';
export const MINIMUM_AGE_REQUIREMENT = 18;
export const ELIGIBILITY_TOKEN_HEADER = 'x-eligibility-token';
export const ELIGIBILITY_ERROR_CODE = 'eligibility_required';
export const GUEST_ELIGIBILITY_TTL_MS = 24 * 60 * 60 * 1000;

export interface UserLegalAcceptanceRecord {
  uid: string;
  termsVersion: string;
  privacyVersion: string;
  minimumAge: number;
  ageConfirmed: boolean;
  termsAccepted: boolean;
  acceptedAt: string;
  updatedAt?: string;
}

export interface EligibilityStatusResponse {
  eligible: boolean;
  scope: 'guest' | 'user';
  requiredTermsVersion: string;
  requiredPrivacyVersion: string;
  minimumAge: number;
  acceptedTermsVersion: string | null;
  acceptedPrivacyVersion: string | null;
  acceptedAt: string | null;
}

export interface EligibilityAcceptRequest {
  ageConfirmed: boolean;
  termsAccepted: boolean;
  termsVersion?: string;
  privacyVersion?: string;
}

export interface EligibilityAcceptResponse extends EligibilityStatusResponse {
  eligible: true;
  guestToken?: string;
  expiresAt?: string;
}

export function isCurrentLegalAcceptanceRecord(
  record: UserLegalAcceptanceRecord | null | undefined,
  requiredTermsVersion = CURRENT_TERMS_VERSION,
  requiredPrivacyVersion = CURRENT_PRIVACY_VERSION
): record is UserLegalAcceptanceRecord {
  if (!record || typeof record !== 'object') return false;
  return (
    typeof record.uid === 'string' &&
    record.uid.length > 0 &&
    record.ageConfirmed === true &&
    record.termsAccepted === true &&
    record.minimumAge === MINIMUM_AGE_REQUIREMENT &&
    record.termsVersion === requiredTermsVersion &&
    record.privacyVersion === requiredPrivacyVersion &&
    typeof record.acceptedAt === 'string' &&
    record.acceptedAt.length > 0
  );
}
