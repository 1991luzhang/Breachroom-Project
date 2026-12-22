import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
} from '../../shared/eligibility';

export const GUEST_ELIGIBILITY_STORAGE_KEY = 'breachroom_guest_eligibility_v1';

interface StoredGuestEligibility {
  token: string;
  termsVersion: string;
  privacyVersion: string;
  expiresAt?: string;
}

export interface EligibilityRequiredPayload {
  error?: string;
  errorCode?: string;
  requiredTermsVersion?: string;
  requiredPrivacyVersion?: string;
}

type EligibilityRequiredListener = (detail: EligibilityRequiredPayload) => void;

const eligibilityRequiredListeners = new Set<EligibilityRequiredListener>();

export function onEligibilityRequired(listener: EligibilityRequiredListener): () => void {
  eligibilityRequiredListeners.add(listener);
  return () => {
    eligibilityRequiredListeners.delete(listener);
  };
}

export function emitEligibilityRequired(detail: EligibilityRequiredPayload): void {
  if (detail && typeof detail === 'object') {
    for (const listener of eligibilityRequiredListeners) {
      try {
        listener(detail);
      } catch {
        // Ignore subscriber errors so all UI listeners receive notification.
      }
    }
  }
}

export function isEligibilityRequiredResponse(status: number, data: unknown): boolean {
  if (status !== 403 || !data || typeof data !== 'object') return false;
  return (data as { errorCode?: unknown }).errorCode === ELIGIBILITY_ERROR_CODE;
}

export function readStoredGuestEligibilityToken(): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(GUEST_ELIGIBILITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuestEligibility>;
    if (
      typeof parsed.token !== 'string' ||
      !parsed.token.trim() ||
      parsed.termsVersion !== CURRENT_TERMS_VERSION ||
      parsed.privacyVersion !== CURRENT_PRIVACY_VERSION
    ) {
      window.sessionStorage.removeItem(GUEST_ELIGIBILITY_STORAGE_KEY);
      return null;
    }
    if (typeof parsed.expiresAt === 'string' && parsed.expiresAt) {
      const expiresMs = Date.parse(parsed.expiresAt);
      if (Number.isFinite(expiresMs) && Date.now() >= expiresMs) {
        window.sessionStorage.removeItem(GUEST_ELIGIBILITY_STORAGE_KEY);
        return null;
      }
    }
    return parsed.token.trim();
  } catch {
    return null;
  }
}

export function saveStoredGuestEligibilityToken(params: {
  token: string;
  termsVersion?: string;
  privacyVersion?: string;
  expiresAt?: string;
}): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    const payload: StoredGuestEligibility = {
      token: params.token,
      termsVersion: params.termsVersion ?? CURRENT_TERMS_VERSION,
      privacyVersion: params.privacyVersion ?? CURRENT_PRIVACY_VERSION,
      ...(params.expiresAt ? { expiresAt: params.expiresAt } : {}),
    };
    window.sessionStorage.setItem(GUEST_ELIGIBILITY_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Session storage unavailable or full; in-memory state still governs current page.
  }
}

export function clearStoredGuestEligibilityToken(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(GUEST_ELIGIBILITY_STORAGE_KEY);
  } catch {
    // Ignore storage removal failures.
  }
}

export function getGuestEligibilityHeaders(): Record<string, string> {
  const token = readStoredGuestEligibilityToken();
  return token ? { [ELIGIBILITY_TOKEN_HEADER]: token } : {};
}
