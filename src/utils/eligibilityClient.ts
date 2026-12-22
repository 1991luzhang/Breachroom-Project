import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  type EligibilityAcceptResponse,
  type EligibilityStatusResponse,
} from '../../shared/eligibility';
import {
  clearGuestEligibilitySession,
  getGuestEligibilityToken,
  writeGuestEligibilitySession,
} from './eligibilityTransport';
import { fetchWithTimeout } from './fetchWithTimeout';

const ELIGIBILITY_REQUEST_TIMEOUT_MS = 12_000;

export class EligibilityVerificationError extends Error {
  status: number;
  errorCode?: string;
  retryable: boolean;
  requiredTermsVersion?: string;
  requiredPrivacyVersion?: string;

  constructor(
    message: string,
    options: {
      status: number;
      errorCode?: string;
      retryable?: boolean;
      requiredTermsVersion?: string;
      requiredPrivacyVersion?: string;
    }
  ) {
    super(message);
    this.name = 'EligibilityVerificationError';
    this.status = options.status;
    this.errorCode = options.errorCode;
    this.retryable = options.retryable ?? (options.status >= 500 || options.status === 0);
    this.requiredTermsVersion = options.requiredTermsVersion;
    this.requiredPrivacyVersion = options.requiredPrivacyVersion;
  }
}

/**
 * Verifies current eligibility status with the server.
 * Fails closed: throws EligibilityVerificationError on network/5xx/invalid responses.
 */
export async function fetchServerEligibilityStatus(
  idToken: string | null,
  signal?: AbortSignal
): Promise<EligibilityStatusResponse> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (idToken) {
    headers.Authorization = `Bearer ${idToken}`;
  } else {
    const guestToken = getGuestEligibilityToken();
    if (guestToken) {
      headers[ELIGIBILITY_TOKEN_HEADER] = guestToken;
    }
  }

  let response: Response;
  try {
    response = await fetchWithTimeout('/api/eligibility/status', {
      method: 'GET',
      headers,
      signal,
      timeoutMs: ELIGIBILITY_REQUEST_TIMEOUT_MS,
      skipGuestEligibilityHeader: true,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new EligibilityVerificationError(
      'Unable to reach the server to verify eligibility. Please check your connection and retry.',
      { status: 0, errorCode: 'eligibility_network_error', retryable: true }
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || typeof payload.eligible !== 'boolean') {
    throw new EligibilityVerificationError(
      (typeof payload?.error === 'string' && payload.error) ||
        'Unable to verify your eligibility status right now. Please try again.',
      {
        status: response.status,
        errorCode: typeof payload?.errorCode === 'string' ? payload.errorCode : undefined,
        retryable: response.status >= 500 || response.status === 429 || response.status === 0,
      }
    );
  }

  const status = payload as unknown as EligibilityStatusResponse;

  // If the server rejected a stale/invalid/expired guest token, clear it locally so
  // subsequent checks start clean until the guest re-confirms.
  if (
    !idToken &&
    !status.eligible &&
    (status.reason === 'invalid_guest_token' || status.reason === 'expired_guest_token')
  ) {
    clearGuestEligibilitySession();
  }

  return status;
}

export interface AcceptEligibilityParams {
  idToken: string | null;
  termsVersion?: string;
  privacyVersion?: string;
  signal?: AbortSignal;
}

/**
 * Persists Terms of Use, Privacy Policy, and 18+ eligibility confirmation via the server.
 * Always sends explicit `termsVersion` and `privacyVersion`.
 */
export async function acceptServerEligibility(
  params: AcceptEligibilityParams
): Promise<EligibilityAcceptResponse> {
  const termsVersion = params.termsVersion || CURRENT_TERMS_VERSION;
  const privacyVersion = params.privacyVersion || CURRENT_PRIVACY_VERSION;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (params.idToken) {
    headers.Authorization = `Bearer ${params.idToken}`;
  }

  let response: Response;
  try {
    response = await fetchWithTimeout('/api/eligibility/accept', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion,
        privacyVersion,
      }),
      signal: params.signal,
      timeoutMs: ELIGIBILITY_REQUEST_TIMEOUT_MS,
      skipGuestEligibilityHeader: true,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new EligibilityVerificationError(
      'Unable to save your confirmation right now. Please check your connection and try again.',
      { status: 0, errorCode: 'eligibility_network_error', retryable: true }
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload || payload.eligible !== true) {
    throw new EligibilityVerificationError(
      (typeof payload?.error === 'string' && payload.error) ||
        'Unable to record your eligibility confirmation. Please try again.',
      {
        status: response.status,
        errorCode: typeof payload?.errorCode === 'string' ? payload.errorCode : undefined,
        retryable: response.status >= 500 || response.status === 429 || response.status === 0,
        requiredTermsVersion:
          typeof payload?.requiredTermsVersion === 'string'
            ? payload.requiredTermsVersion
            : undefined,
        requiredPrivacyVersion:
          typeof payload?.requiredPrivacyVersion === 'string'
            ? payload.requiredPrivacyVersion
            : undefined,
      }
    );
  }

  const accepted = payload as unknown as EligibilityAcceptResponse;

  if (!params.idToken && accepted.scope === 'guest' && accepted.guestToken && accepted.expiresAt) {
    writeGuestEligibilitySession({
      token: accepted.guestToken,
      termsVersion: accepted.termsVersion,
      privacyVersion: accepted.privacyVersion,
      acceptedAt: accepted.acceptedAt,
      expiresAt: accepted.expiresAt,
    });
  }

  return accepted;
}
