import {
  ELIGIBILITY_POLICY_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  type EligibilityConfirmResponse,
  type EligibilityStatusResponse,
} from '../../shared/eligibility';

const GUEST_TOKEN_STORAGE_KEY = 'breachroom_eligibility_token_v1:guest';
const USER_TOKEN_STORAGE_PREFIX = 'breachroom_eligibility_token_v1:user:';

let activeEligibilityUid: string | null = null;
const memoryTokens = new Map<string, string>();

function getStorageKey(uid: string | null | undefined): string {
  const cleanUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
  return cleanUid ? `${USER_TOKEN_STORAGE_PREFIX}${cleanUid}` : GUEST_TOKEN_STORAGE_KEY;
}

export function setActiveEligibilityScope(uid: string | null | undefined): void {
  activeEligibilityUid = typeof uid === 'string' && uid.trim() ? uid.trim() : null;
}

export function getStoredEligibilityToken(uid?: string | null): string | null {
  const targetUid = uid === undefined ? activeEligibilityUid : uid;
  const key = getStorageKey(targetUid);
  const inMem = memoryTokens.get(key);
  if (inMem) return inMem;
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw && raw.trim().startsWith('bre1.')) {
      memoryTokens.set(key, raw.trim());
      return raw.trim();
    }
  } catch {
    // Ignore storage access restrictions
  }
  return null;
}

export function storeEligibilityToken(token: string, uid?: string | null): void {
  const clean = token.trim();
  if (!clean) return;
  const targetUid = uid === undefined ? activeEligibilityUid : uid;
  const key = getStorageKey(targetUid);
  memoryTokens.set(key, clean);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(key, clean);
  } catch {
    // Ignore quota/privacy-mode errors; memory token still serves active session
  }
}

export function clearStoredEligibilityToken(uid?: string | null): void {
  const targetUid = uid === undefined ? activeEligibilityUid : uid;
  const key = getStorageKey(targetUid);
  memoryTokens.delete(key);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function clearAllEligibilityMemoryCache(): void {
  memoryTokens.clear();
  activeEligibilityUid = null;
}

function isApiUrl(input: RequestInfo | URL): boolean {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : input.url;
  return url.startsWith('/api/') || url.includes('/api/');
}

/**
 * Automatically attaches the stored server-signed `X-Eligibility-Token` header
 * to same-origin `/api/*` requests unless already explicitly provided by the caller.
 */
export function withEligibilityHeader(
  input: RequestInfo | URL,
  headers?: HeadersInit
): HeadersInit | undefined {
  if (!isApiUrl(input)) return headers;
  const token = getStoredEligibilityToken();
  if (!token) return headers;

  if (!headers) {
    return { [ELIGIBILITY_TOKEN_HEADER]: token };
  }
  if (headers instanceof Headers) {
    if (!headers.has(ELIGIBILITY_TOKEN_HEADER)) {
      const next = new Headers(headers);
      next.set(ELIGIBILITY_TOKEN_HEADER, token);
      return next;
    }
    return headers;
  }
  if (Array.isArray(headers)) {
    const hasHeader = headers.some(
      ([k]) => k.toLowerCase() === ELIGIBILITY_TOKEN_HEADER.toLowerCase()
    );
    return hasHeader ? headers : [...headers, [ELIGIBILITY_TOKEN_HEADER, token]];
  }
  const hasHeader = Object.keys(headers).some(
    (k) => k.toLowerCase() === ELIGIBILITY_TOKEN_HEADER.toLowerCase()
  );
  if (hasHeader) return headers;
  return {
    ...headers,
    [ELIGIBILITY_TOKEN_HEADER]: token,
  };
}

export async function fetchEligibilityStatusFromServer(options: {
  idToken?: string | null;
  uid?: string | null;
  signal?: AbortSignal;
} = {}): Promise<EligibilityStatusResponse> {
  const targetUid = options.uid ?? null;
  const storedToken = getStoredEligibilityToken(targetUid);
  const headers: Record<string, string> = {};
  if (options.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }
  if (storedToken) {
    headers[ELIGIBILITY_TOKEN_HEADER] = storedToken;
  }

  const res = await fetch('/api/eligibility/status', {
    method: 'GET',
    headers,
    credentials: 'same-origin',
    signal: options.signal,
  });

  if (!res.ok) {
    throw new Error(`Unable to verify age eligibility status (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as EligibilityStatusResponse;
  if (data.eligible && typeof data.token === 'string' && data.token.trim()) {
    storeEligibilityToken(data.token, targetUid);
  } else if (!data.eligible && storedToken) {
    // Discard invalid/tampered/expired client token so we never rely on stale storage
    clearStoredEligibilityToken(targetUid);
  }
  return data;
}

export async function confirmEligibilityWithServer(options: {
  idToken?: string | null;
  uid?: string | null;
  signal?: AbortSignal;
} = {}): Promise<EligibilityConfirmResponse> {
  const targetUid = options.uid ?? null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.idToken) {
    headers.Authorization = `Bearer ${options.idToken}`;
  }

  const res = await fetch('/api/eligibility/confirm', {
    method: 'POST',
    headers,
    credentials: 'same-origin',
    body: JSON.stringify({
      confirmed: true,
      policyVersion: ELIGIBILITY_POLICY_VERSION,
    }),
    signal: options.signal,
  });

  if (!res.ok) {
    let errMsg = 'Unable to record your age eligibility confirmation. Please try again.';
    try {
      const errBody = (await res.json()) as { error?: string };
      if (typeof errBody.error === 'string' && errBody.error.trim()) {
        errMsg = errBody.error.trim();
      }
    } catch {
      // Ignore parse errors
    }
    throw new Error(errMsg);
  }

  const data = (await res.json()) as EligibilityConfirmResponse;
  if (typeof data.token === 'string' && data.token.trim()) {
    storeEligibilityToken(data.token, targetUid);
  }
  return data;
}
