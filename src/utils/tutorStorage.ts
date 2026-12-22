import type { TutorMessageRecord } from '../types/game';
import { isUidStorageWriteAllowed } from './accountSessionCleanup';

const STORAGE_KEY_PREFIX = 'breachroom_tutor_threads_v1';
const MAX_MESSAGES_PER_THREAD = 40;
const MAX_THREADS_PER_SCOPE = 30;

interface StoredThreadEntry {
  updatedAt: string;
  messages: TutorMessageRecord[];
}

export const GLOBAL_ASSISTANT_THREAD_KEY = 'global:assistant';

export function buildDynamicTutorThreadKey(id: string): string {
  return `dynamic:${id}`;
}

export function buildCampaignTutorThreadKey(roomId: number): string {
  return `campaign:room-${roomId}`;
}

export function buildAcademyTutorThreadKey(challengeId: string): string {
  return `academy:${challengeId}`;
}

function getStorageKey(scopeUid?: string | null): string {
  const scope = scopeUid && scopeUid.trim() ? scopeUid.trim() : 'guest';
  return `${STORAGE_KEY_PREFIX}:${scope}`;
}

function readAllThreads(scopeUid?: string | null): Record<string, StoredThreadEntry> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(getStorageKey(scopeUid));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredThreadEntry>;
  } catch {
    return {};
  }
}

function writeAllThreads(
  scopeUid: string | null | undefined,
  threads: Record<string, StoredThreadEntry>
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  if (!isUidStorageWriteAllowed(scopeUid)) return;
  try {
    const entries = Object.entries(threads)
      .sort((a, b) => (b[1]?.updatedAt || '').localeCompare(a[1]?.updatedAt || ''))
      .slice(0, MAX_THREADS_PER_SCOPE);
    const bounded: Record<string, StoredThreadEntry> = {};
    for (const [k, v] of entries) {
      bounded[k] = {
        updatedAt: v.updatedAt || new Date().toISOString(),
        messages: Array.isArray(v.messages) ? v.messages.slice(-MAX_MESSAGES_PER_THREAD) : [],
      };
    }
    window.localStorage.setItem(getStorageKey(scopeUid), JSON.stringify(bounded));
  } catch {
    // Best-effort local storage persistence
  }
}

export function loadLocalTutorThread(
  threadKey: string,
  scopeUid?: string | null
): TutorMessageRecord[] {
  const all = readAllThreads(scopeUid);
  const entry = all[threadKey];
  if (!entry || !Array.isArray(entry.messages)) return [];
  return entry.messages.slice(-MAX_MESSAGES_PER_THREAD);
}

export function saveLocalTutorThread(
  threadKey: string,
  messages: TutorMessageRecord[],
  scopeUid?: string | null
): void {
  const all = readAllThreads(scopeUid);
  if (messages.length === 0) {
    delete all[threadKey];
  } else {
    all[threadKey] = {
      updatedAt: new Date().toISOString(),
      messages: messages.slice(-MAX_MESSAGES_PER_THREAD),
    };
  }
  writeAllThreads(scopeUid, all);
}

export function clearLocalTutorThread(threadKey: string, scopeUid?: string | null): void {
  if (!isUidStorageWriteAllowed(scopeUid)) return;
  const all = readAllThreads(scopeUid);
  if (threadKey in all) {
    delete all[threadKey];
    writeAllThreads(scopeUid, all);
  }
}

export function clearAllLocalTutorThreads(scopeUid?: string | null): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(getStorageKey(scopeUid));
  } catch {
    // Ignore storage removal errors
  }
}
