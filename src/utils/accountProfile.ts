import type { User } from 'firebase/auth';
import { isUidStorageWriteAllowed } from './accountSessionCleanup';

export type AccountDisplayNameSource = 'provider' | 'custom';

export interface StoredAccountProfile {
  uid: string;
  displayName: string;
  displayNameSource: AccountDisplayNameSource;
  updatedAt: string;
}

export const ACCOUNT_DISPLAY_NAME_MIN_LENGTH = 2;
export const ACCOUNT_DISPLAY_NAME_MAX_LENGTH = 40;
const ACCOUNT_PROFILE_STORAGE_PREFIX = 'breachroom_account_profile_v1:user:';

/**
 * Strip control characters, collapse whitespace, and trim display name input.
 */
export function sanitizeAccountDisplayName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Validate a user-edited account display name against blueprint constraints (2..40 chars).
 */
export function validateAccountDisplayName(raw: unknown): {
  valid: boolean;
  value: string;
  error?: string;
} {
  const value = sanitizeAccountDisplayName(raw);
  if (value.length < ACCOUNT_DISPLAY_NAME_MIN_LENGTH) {
    return {
      valid: false,
      value,
      error: `Display name must be at least ${ACCOUNT_DISPLAY_NAME_MIN_LENGTH} characters.`,
    };
  }
  if (value.length > ACCOUNT_DISPLAY_NAME_MAX_LENGTH) {
    return {
      valid: false,
      value,
      error: `Display name must be ${ACCOUNT_DISPLAY_NAME_MAX_LENGTH} characters or fewer.`,
    };
  }
  return { valid: true, value };
}

/**
 * Clamp a provider-supplied display name (e.g., Google profile name) to blueprint bounds (1..40 chars).
 */
export function normalizeProviderDisplayName(raw: unknown): string | null {
  const clean = sanitizeAccountDisplayName(raw).slice(0, ACCOUNT_DISPLAY_NAME_MAX_LENGTH).trim();
  return clean.length >= 1 ? clean : null;
}

/**
 * Extract the best available provider display name from a Firebase User object,
 * optionally preferring a freshly received OAuth profile name (e.g. from Google signInWithPopup).
 */
export function extractProviderDisplayName(
  user: User | null | undefined,
  oauthProfileName?: unknown
): string | null {
  const oauthName = normalizeProviderDisplayName(oauthProfileName);
  if (oauthName) return oauthName;

  if (!user) return null;

  // For Google accounts, providerData often reflects updated Google profile names after re-auth/reload
  const providerList = Array.isArray(user.providerData) ? user.providerData : [];
  const googleProvider = providerList.find((p) => p?.providerId === 'google.com');
  const googleProviderName = normalizeProviderDisplayName(googleProvider?.displayName);
  const topLevelName = normalizeProviderDisplayName(user.displayName);

  if (topLevelName) return topLevelName;
  if (googleProviderName) return googleProviderName;

  for (const p of providerList) {
    const candidate = normalizeProviderDisplayName(p?.displayName);
    if (candidate) return candidate;
  }

  return null;
}

/**
 * Extract the Google-specific provider display name (if present on providerData or OAuth response).
 */
export function extractGoogleProviderName(
  user: User | null | undefined,
  oauthProfileName?: unknown
): string | null {
  const oauthName = normalizeProviderDisplayName(oauthProfileName);
  if (oauthName) return oauthName;
  if (!user || !Array.isArray(user.providerData)) return null;
  const googleProvider = user.providerData.find((p) => p?.providerId === 'google.com');
  return normalizeProviderDisplayName(googleProvider?.displayName);
}

/**
 * Resolve the final label shown in the account navigation bar.
 * STRICTLY separate from Campaign leaderboard callsign — never uses `progress.callsign`.
 */
export function resolveAccountNavDisplayName(params: {
  accountDisplayName?: string | null;
  user?: User | null;
}): string {
  const persisted = normalizeProviderDisplayName(params.accountDisplayName);
  if (persisted) return persisted;

  const provider = extractProviderDisplayName(params.user);
  if (provider) return provider;

  const email = typeof params.user?.email === 'string' ? params.user.email.trim() : '';
  if (email.includes('@')) {
    const prefix = sanitizeAccountDisplayName(email.split('@')[0]).slice(
      0,
      ACCOUNT_DISPLAY_NAME_MAX_LENGTH
    );
    if (prefix) return prefix;
  }

  return 'Account';
}

function getProfileStorageKey(uid: string): string {
  return `${ACCOUNT_PROFILE_STORAGE_PREFIX}${uid.trim()}`;
}

/**
 * Load cached account profile strictly scoped to the given Firebase UID.
 * Refuses to read or inherit data if UID is missing or mismatches stored uid.
 */
export function loadStoredAccountProfile(uid: string | null | undefined): StoredAccountProfile | null {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getProfileStorageKey(cleanUid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAccountProfile>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.uid !== cleanUid) return null;
    const displayName = normalizeProviderDisplayName(parsed.displayName);
    if (!displayName) return null;
    const displayNameSource: AccountDisplayNameSource =
      parsed.displayNameSource === 'custom' ? 'custom' : 'provider';
    return {
      uid: cleanUid,
      displayName,
      displayNameSource,
      updatedAt:
        typeof parsed.updatedAt === 'string' && parsed.updatedAt
          ? parsed.updatedAt
          : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Persist account display name strictly keyed by Firebase UID.
 */
export function saveStoredAccountProfile(
  uid: string | null | undefined,
  displayName: string,
  displayNameSource: AccountDisplayNameSource
): StoredAccountProfile | null {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const cleanName = normalizeProviderDisplayName(displayName);
  if (!cleanUid || !cleanName) return null;
  if (!isUidStorageWriteAllowed(cleanUid)) return null;

  const record: StoredAccountProfile = {
    uid: cleanUid,
    displayName: cleanName,
    displayNameSource,
    updatedAt: new Date().toISOString(),
  };

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(getProfileStorageKey(cleanUid), JSON.stringify(record));
    } catch {
      // Ignore storage quota errors
    }
  }

  return record;
}

export function clearStoredAccountProfile(uid: string | null | undefined): void {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid || typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(getProfileStorageKey(cleanUid));
  } catch {
    // Ignore storage removal errors
  }
}
