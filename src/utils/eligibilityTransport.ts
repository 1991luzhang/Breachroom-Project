import {
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
  type EligibilityRequiredErrorPayload,
} from '../../shared/eligibility';

const GUEST_ELIGIBILITY_SESSION_KEY = 'breachroom_guest_eligibility_v1';

export interface StoredGuestEligibilitySession {
  token: string;
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: string;
  expiresAt: string;
}

type EligibilityRequiredListener = (payload: EligibilityRequiredErrorPayload) => void;
const eligibilityRequiredListeners = new Set<EligibilityRequiredListener>();

function getSessionStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** Reads the guest opaque eligibility session from browser sessionStorage (never localStorage or cookies). */
export function readGuestEligibilitySession(): StoredGuestEligibilitySession | null {
  const storage = getSessionStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(GUEST_ELIGIBILITY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredGuestEligibilitySession>;
    if (
      typeof parsed?.token === 'string' &&
      parsed.token.trim().length > 0 &&
      typeof parsed.termsVersion === 'string' &&
      typeof parsed.privacyVersion === 'string' &&
      typeof parsed.acceptedAt === 'string' &&
      typeof parsed.expiresAt === 'string'
    ) {
      return {
        token: parsed.token,
        termsVersion: parsed.termsVersion,
        privacyVersion: parsed.privacyVersion,
        acceptedAt: parsed.acceptedAt,
        expiresAt: parsed.expiresAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** Saves the server-issued guest opaque eligibility token in browser sessionStorage. */
export function writeGuestEligibilitySession(session: StoredGuestEligibilitySession): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    storage.setItem(GUEST_ELIGIBILITY_SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota/privacy mode errors; server remains authoritative
  }
}

/** Removes the guest opaque eligibility token from browser sessionStorage. */
export function clearGuestEligibilitySession(): void {
  const storage = getSessionStorage();
  if (!storage) return;
  try {
    storage.removeItem(GUEST_ELIGIBILITY_SESSION_KEY);
  } catch {
    // Ignore
  }
}

/** Returns the raw guest opaque token if present in sessionStorage. */
export function getGuestEligibilityToken(): string | null {
  return readGuestEligibilitySession()?.token ?? null;
}

/**
 * Attaches the guest `X-Eligibility-Token` header automatically for unauthenticated API calls.
 * Never attaches a guest token when an `Authorization` header is already present.
 */
export function withGuestEligibilityHeaders(headersInit?: HeadersInit): Headers {
  const headers = new Headers(headersInit);
  const hasAuthorization = headers.has('authorization');
  if (!hasAuthorization && !headers.has(ELIGIBILITY_TOKEN_HEADER)) {
    const guestToken = getGuestEligibilityToken();
    if (guestToken) {
      headers.set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    }
  }
  return headers;
}

/** Type guard for HTTP 403 `eligibility_required` payloads returned by protected backend routes. */
export function isEligibilityRequiredPayload(
  value: unknown
): value is EligibilityRequiredErrorPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return candidate.errorCode === ELIGIBILITY_ERROR_CODE;
}

/**
 * Inspects a cloned HTTP 403 Response for an `eligibility_required` JSON payload.
 * When detected, clears stale guest tokens (for guest scope) and notifies App listeners
 * so the eligibility gate is immediately displayed.
 */
export async function inspectEligibilityRequiredResponse(
  response: Response
): Promise<EligibilityRequiredErrorPayload | null> {
  if (response.status !== 403) return null;
  try {
    const cloned = response.clone();
    const contentType = cloned.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) return null;
    const body = (await cloned.json()) as unknown;
    if (isEligibilityRequiredPayload(body)) {
      if (body.scope === 'guest') {
        clearGuestEligibilitySession();
      }
      emitEligibilityRequired(body);
      return body;
    }
  } catch {
    // Non-JSON or unreadable body
  }
  return null;
}

export function onEligibilityRequired(listener: EligibilityRequiredListener): () => void {
  eligibilityRequiredListeners.add(listener);
  return () => {
    eligibilityRequiredListeners.delete(listener);
  };
}

export function emitEligibilityRequired(payload: EligibilityRequiredErrorPayload): void {
  for (const listener of eligibilityRequiredListeners) {
    try {
      listener(payload);
    } catch {
      // Isolate listener errors
    }
  }
}
