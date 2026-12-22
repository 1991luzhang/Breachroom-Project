/**
 * Centralized Phase 1.7 sign-out privacy, targeted cache cleanup,
 * session write-fence, cross-tab sign-out coordination, and pending-sync warning registry.
 *
 * Security & privacy invariants:
 * - NEVER calls localStorage.clear(), sessionStorage.clear(), or deletes IndexedDB databases.
 * - NEVER touches Firebase SDK-managed auth storage keys.
 * - NEVER removes guest progress keys, guest eligibility sessionStorage tokens,
 *   or global non-sensitive UI preferences (theme, mute).
 * - Blocks outgoing-UID cache writes synchronously BEFORE React unmounts so unmount flushes,
 *   debounced timers, and late async API/Firestore responses cannot repopulate cleared caches.
 */

export type AccountSignOutReason =
  | 'user_sign_out'
  | 'auth_state_cleared'
  | 'account_switch'
  | 'cross_tab_sign_out'
  | 'auth_expired'
  | 'account_deleted';

export interface AccountSignOutEvent {
  outgoingUid: string | null;
  nextUid: string | null;
  reason: AccountSignOutReason;
  generation: number;
}

export interface AccountCleanupResult {
  outgoingUid: string | null;
  generation: number;
  removedKeys: string[];
  failedKeys: string[];
  ok: boolean;
}

export interface PendingSyncWarning {
  source: 'campaign' | 'academy' | 'dynamic' | 'assistant' | 'account';
  detail: string;
  failed?: boolean;
}

const CROSS_TAB_CHANNEL_NAME = 'breachroom_auth_session_v1';
const CROSS_TAB_STORAGE_EVENT_KEY = 'breachroom_auth_session_event_v1';
const DYNAMIC_SAVED_DRAFTS_PREFIX = 'breachroom_dynamic_saved_drafts_v1:user:';

export const GUEST_MIGRATION_CLAIMS_KEY = 'breachroom_guest_migration_claims_v1';
export const ANONYMIZED_GUEST_CLAIM_UID = 'deleted';

const TAB_INSTANCE_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

const FATAL_AUTH_ERROR_CODES = new Set([
  'auth/user-token-expired',
  'auth/id-token-revoked',
  'auth/user-disabled',
  'auth/invalid-user-token',
  'auth/user-not-found',
  'auth/session-cookie-expired',
  'auth/session-cookie-revoked',
]);

let authSessionGeneration = 0;
let activeTrackedUid: string | null = null;
const blockedExitingUids = new Set<string>();
const signOutListeners = new Set<(event: AccountSignOutEvent) => void>();
const pendingSyncProviders = new Map<string, () => PendingSyncWarning | null>();

/**
 * Returns the exact, explicit list of application-managed browser storage keys
 * scoped to an authenticated Firebase UID.
 *
 * Intentionally excludes:
 * - Guest progress & guest dynamic library keys
 * - Guest eligibility token in sessionStorage (`breachroom_guest_eligibility_v1`)
 * - Global UI preferences (`breachroom_ui_settings_v1`, `breachroom_save_v3`)
 * - Firebase Auth / Firestore SDK-managed storage
 */
export function getAccountScopedStorageKeys(uid: string): string[] {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return [];
  return [
    `breachroom_progress_v2:user:${cleanUid}`,
    `breachroom_active_campaign_rooms_v2:user:${cleanUid}`,
    `breachroom_campaign_room_drafts_v1:user:${cleanUid}`,
    `breachroom_campaign_room_drafts_v2:user:${cleanUid}`,
    `breachroom_academy_progress_v1:${cleanUid}`,
    `breachroom_dynamic_ledger_v2:user:${cleanUid}`,
    `breachroom_dynamic_deleted_ids_v1:user:${cleanUid}`,
    `breachroom_dynamic_saved_drafts_v1:user:${cleanUid}`,
    `breachroom_tutor_threads_v1:${cleanUid}`,
    `breachroom_account_profile_v1:user:${cleanUid}`,
  ];
}

export function getAuthSessionGeneration(): number {
  return authSessionGeneration;
}

export function getActiveTrackedAuthenticatedUid(): string | null {
  return activeTrackedUid;
}

/**
 * Marks `uid` as the sole active authenticated session in this tab.
 * Clears any prior sign-out write fence for `uid` and advances the session generation.
 */
export function beginAuthenticatedSession(uid: string): number {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return authSessionGeneration;
  authSessionGeneration += 1;
  blockedExitingUids.delete(cleanUid);
  activeTrackedUid = cleanUid;
  return authSessionGeneration;
}

/**
 * Guard invoked before writing any UID-scoped browser cache.
 * - Guest writes (`!uid`) are always allowed.
 * - Authenticated writes are blocked if the target UID is signing out / has exited
 *   or if another authenticated account is currently active in this tab.
 */
export function isUidStorageWriteAllowed(uid?: string | null): boolean {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return true;
  if (blockedExitingUids.has(cleanUid)) return false;
  if (activeTrackedUid !== null && activeTrackedUid !== cleanUid) return false;
  return true;
}

function tryGetLocalStorage():
  | { available: true; storage: Storage }
  | { available: false; isServer: boolean } {
  if (typeof window === 'undefined') {
    return { available: false, isServer: true };
  }
  try {
    const storage = window.localStorage;
    if (!storage) {
      return { available: false, isServer: false };
    }
    return { available: true, storage };
  } catch {
    return { available: false, isServer: false };
  }
}

/**
 * Removes ONLY the explicit account-scoped localStorage keys for `uid`.
 * Never clears guest data, global settings, or Firebase SDK-managed storage.
 */
export function cleanupAccountBrowserStorage(uid?: string | null): {
  removedKeys: string[];
  failedKeys: string[];
  ok: boolean;
} {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  const removedKeys: string[] = [];
  const failedKeys: string[] = [];
  if (!cleanUid) {
    return { removedKeys, failedKeys, ok: true };
  }

  const keys = getAccountScopedStorageKeys(cleanUid);
  const storageLookup = tryGetLocalStorage();
  if (!storageLookup.available) {
    if (storageLookup.isServer) {
      return { removedKeys, failedKeys, ok: true };
    }
    return {
      removedKeys,
      failedKeys: [...keys],
      ok: false,
    };
  }

  const { storage } = storageLookup;
  for (const key of keys) {
    try {
      storage.removeItem(key);
      removedKeys.push(key);
    } catch {
      failedKeys.push(key);
    }
  }

  return {
    removedKeys,
    failedKeys,
    ok: failedKeys.length === 0,
  };
}

/**
 * Broadcasts a non-PII sign-out signal to sibling tabs via BroadcastChannel and
 * a transient localStorage event key that is removed immediately after writing.
 */
export function broadcastCrossTabSignOut(): void {
  if (typeof window === 'undefined') return;
  const payload = {
    type: 'sign_out',
    sourceTabId: TAB_INSTANCE_ID,
    ts: Date.now(),
    nonce: Math.random().toString(36).slice(2, 10),
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
      channel.postMessage(payload);
      channel.close();
    }
  } catch {
    // Fallback to storage event below
  }

  const storageLookup = tryGetLocalStorage();
  if (storageLookup.available) {
    try {
      storageLookup.storage.setItem(CROSS_TAB_STORAGE_EVENT_KEY, JSON.stringify(payload));
      storageLookup.storage.removeItem(CROSS_TAB_STORAGE_EVENT_KEY);
    } catch {
      // Ignore restricted storage errors
    }
  }
}

/**
 * Subscribes to sign-out signals broadcast by sibling tabs in the same browser context.
 */
export function subscribeCrossTabSignOut(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const handlePayload = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as { type?: unknown; sourceTabId?: unknown };
    if (obj.type !== 'sign_out') return;
    if (obj.sourceTabId === TAB_INSTANCE_ID) return;
    listener();
  };

  let channel: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(CROSS_TAB_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent) => {
        handlePayload(event.data);
      };
    }
  } catch {
    channel = null;
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== CROSS_TAB_STORAGE_EVENT_KEY || !event.newValue) return;
    try {
      handlePayload(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed payloads
    }
  };

  window.addEventListener('storage', onStorage);

  return () => {
    window.removeEventListener('storage', onStorage);
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
    }
  };
}

/**
 * Subscribes to synchronous pre-unmount sign-out / account-switch notifications so
 * active workspaces and streaming clients can cancel debounced timers, abort fetches,
 * and suppress unmount localStorage flushes before React unmounts them.
 */
export function subscribeAccountSignOut(
  listener: (event: AccountSignOutEvent) => void
): () => void {
  signOutListeners.add(listener);
  return () => {
    signOutListeners.delete(listener);
  };
}

/**
 * Scrubs a permanently deleted account's UID from the shared localStorage guest migration
 * ledger (`breachroom_guest_migration_claims_v1`) without creating a ledger when none exists:
 * - Removes `uid` from `dismissedByUids` while preserving other users' UIDs.
 * - Anonymizes `claimedByUid` to `'deleted'` when it matches `uid`, preserving `snapshotId`,
 *   `claimedAt`, and non-null anti-replay protection.
 * - Leaves other users' records and unrelated guest progress untouched.
 * - Handles inaccessible storage, malformed JSON, and storage write failures without throwing.
 */
export function scrubDeletedUidFromGuestMigrationLedger(uid?: string | null): {
  ok: boolean;
  modified: boolean;
} {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) {
    return { ok: true, modified: false };
  }

  const storageLookup = tryGetLocalStorage();
  if (!storageLookup.available) {
    return { ok: storageLookup.isServer, modified: false };
  }

  const { storage } = storageLookup;
  let raw: string | null;
  try {
    raw = storage.getItem(GUEST_MIGRATION_CLAIMS_KEY);
  } catch {
    return { ok: false, modified: false };
  }

  // Never create a new migration ledger when none exists.
  if (raw === null) {
    return { ok: true, modified: false };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, modified: false };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, modified: false };
  }

  const record = parsed as Record<string, unknown>;
  if (record.dismissedByUids !== undefined && !Array.isArray(record.dismissedByUids)) {
    return { ok: false, modified: false };
  }
  if (
    record.claimedByUid !== undefined &&
    record.claimedByUid !== null &&
    typeof record.claimedByUid !== 'string'
  ) {
    return { ok: false, modified: false };
  }

  let modified = false;
  const nextRecord: Record<string, unknown> = { ...record };

  if (
    typeof record.claimedByUid === 'string' &&
    record.claimedByUid.trim() === cleanUid &&
    cleanUid !== ANONYMIZED_GUEST_CLAIM_UID
  ) {
    nextRecord.claimedByUid = ANONYMIZED_GUEST_CLAIM_UID;
    modified = true;
  }

  if (Array.isArray(record.dismissedByUids)) {
    const filteredDismissed = record.dismissedByUids.filter(
      (entry) => !(typeof entry === 'string' && entry.trim() === cleanUid)
    );
    if (filteredDismissed.length !== record.dismissedByUids.length) {
      nextRecord.dismissedByUids = filteredDismissed;
      modified = true;
    }
  }

  if (!modified) {
    return { ok: true, modified: false };
  }

  try {
    storage.setItem(GUEST_MIGRATION_CLAIMS_KEY, JSON.stringify(nextRecord));
    return { ok: true, modified: true };
  } catch {
    return { ok: false, modified: false };
  }
}

/**
 * Executes the centralized account cleanup sequence:
 * 1. Captures outgoing UID and advances session generation.
 * 2. Activates write-fence for the outgoing UID (blocking late async/debounced/unmount writes).
 * 3. Synchronously notifies registered workspaces/streams to cancel timers and abort requests.
 * 4. Performs targeted removal of all 10 UID-scoped localStorage keys.
 * 5. For confirmed permanent account deletion only, scrubs the deleted UID from the shared
 *    guest migration ledger while preserving anti-replay protection and other users' records.
 * 6. Optionally broadcasts a non-PII cross-tab sign-out event.
 */
export function beginSignOutCleanup(
  outgoingUid: string | null | undefined,
  options?: {
    reason?: AccountSignOutReason;
    nextUid?: string | null;
    broadcast?: boolean;
  }
): AccountCleanupResult {
  const reason: AccountSignOutReason = options?.reason ?? 'user_sign_out';
  const cleanOutgoingUid =
    (typeof outgoingUid === 'string' && outgoingUid.trim() ? outgoingUid.trim() : null) ??
    activeTrackedUid;
  const cleanNextUid =
    typeof options?.nextUid === 'string' && options.nextUid.trim() ? options.nextUid.trim() : null;

  authSessionGeneration += 1;
  const generation = authSessionGeneration;

  if (cleanOutgoingUid) {
    blockedExitingUids.add(cleanOutgoingUid);
    if (activeTrackedUid === cleanOutgoingUid) {
      activeTrackedUid = null;
    }
  } else if (!cleanNextUid) {
    activeTrackedUid = null;
  }

  const event: AccountSignOutEvent = {
    outgoingUid: cleanOutgoingUid,
    nextUid: cleanNextUid,
    reason,
    generation,
  };

  for (const listener of Array.from(signOutListeners)) {
    try {
      listener(event);
    } catch {
      // Never allow one listener failure to prevent privacy cleanup
    }
  }

  const cleanup = cleanupAccountBrowserStorage(cleanOutgoingUid);
  const failedKeys = [...cleanup.failedKeys];

  if (reason === 'account_deleted' && cleanOutgoingUid) {
    const ledgerCleanup = scrubDeletedUidFromGuestMigrationLedger(cleanOutgoingUid);
    if (!ledgerCleanup.ok && !failedKeys.includes(GUEST_MIGRATION_CLAIMS_KEY)) {
      failedKeys.push(GUEST_MIGRATION_CLAIMS_KEY);
    }
  }

  if (options?.broadcast !== false && reason !== 'cross_tab_sign_out' && reason !== 'account_switch') {
    broadcastCrossTabSignOut();
  }

  return {
    outgoingUid: cleanOutgoingUid,
    generation,
    removedKeys: cleanup.removedKeys,
    failedKeys,
    ok: failedKeys.length === 0,
  };
}

/**
 * Registers an active view/workspace check for unsynchronized local edits or sync failures
 * that should be disclosed before signing out.
 */
export function registerPendingSyncWarningProvider(
  id: string,
  provider: () => PendingSyncWarning | null
): () => void {
  pendingSyncProviders.set(id, provider);
  return () => {
    if (pendingSyncProviders.get(id) === provider) {
      pendingSyncProviders.delete(id);
    }
  };
}

function hasStoredUnsyncedDynamicDrafts(uid: string): boolean {
  const storageLookup = tryGetLocalStorage();
  if (!storageLookup.available) return false;
  try {
    const raw = storageLookup.storage.getItem(`${DYNAMIC_SAVED_DRAFTS_PREFIX}${uid}`);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    return Object.values(parsed as Record<string, { unsynced?: unknown }>).some(
      (entry) => entry && typeof entry === 'object' && entry.unsynced === true
    );
  } catch {
    return false;
  }
}

/**
 * Collects any active unsynchronized changes or cloud sync failures for the signed-in user.
 * Returns an empty array when everything is safely synchronized.
 */
export function getPendingSignOutWarnings(uid?: string | null): PendingSyncWarning[] {
  const cleanUid = typeof uid === 'string' ? uid.trim() : '';
  if (!cleanUid) return [];

  const warnings: PendingSyncWarning[] = [];
  const seenDetails = new Set<string>();

  for (const provider of pendingSyncProviders.values()) {
    try {
      const warning = provider();
      if (warning && warning.detail && !seenDetails.has(warning.detail)) {
        seenDetails.add(warning.detail);
        warnings.push(warning);
      }
    } catch {
      // Ignore failing diagnostic providers
    }
  }

  if (
    !warnings.some((w) => w.source === 'dynamic') &&
    hasStoredUnsyncedDynamicDrafts(cleanUid)
  ) {
    warnings.push({
      source: 'dynamic',
      detail: 'One or more Dynamic Challenge drafts have not finished syncing to your cloud account.',
      failed: true,
    });
  }

  return warnings;
}

/**
 * Identifies Firebase Auth errors that indicate the user's session was revoked,
 * disabled, or permanently expired and requires local session cleanup.
 */
export function isFatalAuthSessionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err && typeof (err as { code?: unknown }).code === 'string'
    ? (err as { code: string }).code
    : '';
  return FATAL_AUTH_ERROR_CODES.has(code);
}

/**
 * Resets module-level session-fence state. Intended strictly for isolated test suites.
 */
export function resetAccountSessionFenceForTests(): void {
  authSessionGeneration = 0;
  activeTrackedUid = null;
  blockedExitingUids.clear();
  pendingSyncProviders.clear();
}
