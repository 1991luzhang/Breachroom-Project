export const ELIGIBILITY_POLICY_VERSION = '2026-12-20-v1';

export const ELIGIBILITY_CONFIRMATION_LABEL =
  'I confirm that I am at least 18 years old.';

export const ELIGIBILITY_TOKEN_HEADER = 'X-Eligibility-Token';

export const ELIGIBILITY_COOKIE_NAME = 'breachroom_eligibility';

export const ELIGIBILITY_ERROR_CODE = 'eligibility_required';

export interface EligibilityConfirmationRecord {
  confirmed: true;
  confirmedAt: string;
  policyVersion: string;
}

export interface EligibilityStatusResponse {
  eligible: boolean;
  confirmedAt: string | null;
  policyVersion: string | null;
  requiredPolicyVersion: string;
  scope: 'user' | 'guest';
  token?: string;
}

export interface EligibilityConfirmResponse {
  eligible: true;
  confirmedAt: string;
  policyVersion: string;
  scope: 'user' | 'guest';
  token: string;
}
