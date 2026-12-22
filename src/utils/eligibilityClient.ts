import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  type EligibilityAcceptResponse,
  type EligibilityStatusResponse,
} from '../../shared/eligibility';
import {
  clearStoredGuestEligibilityToken,
  emitEligibilityRequired,
  getGuestEligibilityHeaders,
  isEligibilityRequiredResponse,
  onEligibilityRequired,
  readStoredGuestEligibilityToken,
  saveStoredGuestEligibilityToken,
  type EligibilityRequiredPayload,
} from './eligibilityTransport';
import { fetchJsonWithTimeout, isTimeoutError } from './fetchWithTimeout';

export {
  clearStoredGuestEligibilityToken,
  emitEligibilityRequired,
  getGuestEligibilityHeaders,
  isEligibilityRequiredResponse,
  onEligibilityRequired,
  readStoredGuestEligibilityToken,
  saveStoredGuestEligibilityToken,
  type EligibilityRequiredPayload,
};

export class EligibilityVerificationError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'EligibilityVerificationError';
    this.status = status;
  }
}

export async function fetchServerEligibilityStatus(
  idToken?: string | null,
  signal?: AbortSignal
): Promise<EligibilityStatusResponse> {
  const headers: Record<string, string> = idToken
    ? { Authorization: `Bearer ${idToken}` }
    : getGuestEligibilityHeaders();

  try {
    const { response, data } = await fetchJsonWithTimeout<
      EligibilityStatusResponse & { error?: string }
    >('/api/eligibility/status', {
      method: 'GET',
      headers,
      signal,
      timeoutMs: 12_000,
    });
    if (!response.ok) {
      throw new EligibilityVerificationError(
        data?.error ||
          (response.status === 401
            ? 'Your session could not be verified. Please retry or sign in again.'
            : 'Unable to verify your terms acceptance right now. Please try again.'),
        response.status
      );
    }
    if (!data || typeof data.eligible !== 'boolean') {
      throw new EligibilityVerificationError(
        'Received an unexpected eligibility verification response. Please try again.',
        response.status
      );
    }
    return data;
  } catch (err) {
    if (
      err instanceof EligibilityVerificationError ||
      isTimeoutError(err) ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw err;
    }
    throw new EligibilityVerificationError(
      'Unable to reach Breachroom to verify terms acceptance. Check your connection and try again.'
    );
  }
}

export async function acceptServerEligibility(params: {
  idToken?: string | null;
  ageConfirmed: boolean;
  termsAccepted: boolean;
  signal?: AbortSignal;
}): Promise<EligibilityAcceptResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(params.idToken ? { Authorization: `Bearer ${params.idToken}` } : {}),
  };

  const { response, data } = await fetchJsonWithTimeout<
    EligibilityAcceptResponse & { error?: string; errorCode?: string }
  >('/api/eligibility/accept', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      ageConfirmed: params.ageConfirmed,
      termsAccepted: params.termsAccepted,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    }),
    signal: params.signal,
    timeoutMs: 15_000,
  });

  if (!response.ok || !data || data.eligible !== true) {
    throw new Error(
      data?.error || 'Unable to confirm your terms acceptance and age eligibility right now. Please try again.'
    );
  }

  if (data.scope === 'guest' && typeof data.guestToken === 'string' && data.guestToken.trim()) {
    saveStoredGuestEligibilityToken({
      token: data.guestToken.trim(),
      termsVersion: data.requiredTermsVersion,
      privacyVersion: data.requiredPrivacyVersion,
      expiresAt: data.expiresAt,
    });
  }

  return data;
}
