// @vitest-environment jsdom
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';
import {
  beginAuthenticatedSession,
  beginSignOutCleanup,
  broadcastCrossTabSignOut,
  cleanupAccountBrowserStorage,
  getAccountScopedStorageKeys,
  getPendingSignOutWarnings,
  isFatalAuthSessionError,
  isUidStorageWriteAllowed,
  registerPendingSyncWarningProvider,
  resetAccountSessionFenceForTests,
  subscribeAccountSignOut,
  subscribeCrossTabSignOut,
} from '../src/utils/accountSessionCleanup';
import { loadStoredAccountProfile, saveStoredAccountProfile } from '../src/utils/accountProfile';
import { loadLocalAcademyProgressMap, saveLocalAcademyProgressMap } from '../src/utils/academyStorage';
import {
  loadLocalDeletedChallengeIds,
  loadLocalDynamicStats,
  reconcileLocalDynamicStatsFromValidChallenges,
  recordLocalDeletedChallengeIds,
  recordLocalDynamicStats,
} from '../src/utils/dynamicChallenges';
import {
  loadLocalDynamicDraft,
  saveLocalDynamicDraftWithStatus,
} from '../src/utils/guestChallengeLibrary';
import {
  loadCampaignRoomDraftSlots,
  loadLocalActiveCampaignRoomState,
  loadProgress,
  saveCampaignRoomDraftWithStatus,
  saveLocalActiveCampaignRoomState,
  saveProgress,
} from '../src/utils/storage';
import { loadLocalTutorThread, saveLocalTutorThread } from '../src/utils/tutorStorage';
import {
  getGuestEligibilityToken,
  readGuestEligibilitySession,
  writeGuestEligibilitySession,
} from '../src/utils/eligibilityTransport';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../shared/eligibility';

const adminFsState = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
}));

function makeFakeFirestoreDb() {
  const makeDocRef = (docPath: string): any => {
    const id = docPath.split('/').pop() || '';
    const ref: any = {
      id,
      path: docPath,
      async get() {
        const d = adminFsState.docs.get(docPath);
        return {
          id,
          exists: d !== undefined,
          ref,
          data: () => (d ? structuredClone(d) : undefined),
        };
      },
      async set(data: Record<string, unknown>, options?: { merge?: boolean }) {
        const cur = options?.merge ? adminFsState.docs.get(docPath) ?? {} : {};
        adminFsState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async update(data: Record<string, unknown>) {
        const cur = adminFsState.docs.get(docPath) ?? {};
        adminFsState.docs.set(docPath, { ...structuredClone(cur), ...structuredClone(data) });
      },
      async delete() {
        adminFsState.docs.delete(docPath);
      },
      collection(subName: string) {
        return makeCollectionRef(`${docPath}/${subName}`);
      },
    };
    return ref;
  };
  const makeCollectionRef = (colPath: string): any => ({
    doc(id: string) {
      return makeDocRef(`${colPath}/${id}`);
    },
    where() {
      return makeCollectionRef(colPath);
    },
    orderBy() {
      return makeCollectionRef(colPath);
    },
    limit() {
      return makeCollectionRef(colPath);
    },
    async get() {
      const prefix = `${colPath}/`;
      const matched: Array<{ id: string; ref: any; data: () => Record<string, unknown> }> = [];
      for (const [k, v] of adminFsState.docs.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          const id = k.slice(prefix.length);
          matched.push({ id, ref: makeDocRef(k), data: () => structuredClone(v) });
        }
      }
      return { docs: matched, empty: matched.length === 0, size: matched.length };
    },
  });
  return {
    settings() {},
    collection(colName: string) {
      return makeCollectionRef(colName);
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const tx = {
        get: (ref: any) => ref.get(),
        set: (ref: any, data: Record<string, unknown>, options?: { merge?: boolean }) =>
          ref.set(data, options),
        update: (ref: any, data: Record<string, unknown>) => ref.update(data),
        delete: (ref: any) => ref.delete(),
      };
      return fn(tx);
    },
  };
}

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'test-app' }],
  getApp: () => ({ name: 'test-app' }),
  initializeApp: () => ({ name: 'test-app' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => new Date().toISOString(),
    delete: () => undefined,
  },
  getFirestore: () => makeFakeFirestoreDb(),
}));

import { createPersistenceStore, LocalAtomicStore } from '../server/store';

const UID_A = 'uid-phase17-account-a';
const UID_B = 'uid-phase17-account-b';
const GUEST_ELIGIBILITY_KEY = 'breachroom_guest_eligibility_v1';

function seedAllAccountCaches(uid: string, tag: string) {
  saveProgress(
    {
      playerId: `uid_${uid}`,
      callsign: `Callsign-${tag}`,
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 1200,
          bestTimeSeconds: 42,
          hintsUsed: 0,
          attempts: 1,
          evaluatedAttempts: 1,
          outcome: 'solved',
          firstAttemptSuccess: true,
          forfeited: false,
          completedAt: '2026-12-20T10:00:00.000Z',
          verified: true,
        },
      },
      unlockedAchievements: ['first_breach'],
      readIntelIds: ['intel-01'],
      leaderboardHidden: false,
      muted: false,
    },
    uid
  );
  saveLocalActiveCampaignRoomState(2, { hintsRevealed: 1, attemptsUsed: 1 }, uid);
  window.localStorage.setItem(
    `breachroom_campaign_room_drafts_v1:user:${uid}`,
    JSON.stringify({
      2: { roomId: 2, puzzleState: { step: tag }, notes: `legacy-${tag}`, isReplay: false },
    })
  );
  saveCampaignRoomDraftWithStatus(
    2,
    {
      puzzleState: { selected: `answer-${tag}` },
      notes: `private-campaign-notes-${tag}`,
      isReplay: false,
    },
    uid
  );
  saveLocalAcademyProgressMap(
    {
      'acad-01': {
        challengeId: 'acad-01',
        topicSlug: 'firewall-acl-security',
        status: 'in_progress',
        completed: false,
        solutionViewed: false,
        favorite: true,
        attemptsCount: 1,
        bestScorePercent: 60,
        firstAttempt: null,
        bestAttempt: null,
        latestAttempt: null,
        revealedHintIndexes: [],
        revealedHints: [],
        draft: {
          answers: { q1: `acad-ans-${tag}` },
          notes: `private-academy-notes-${tag}`,
          bookmarkedEvidenceIds: ['ev-1'],
          markedLines: { 'ev-1': [3] },
          updatedAt: '2026-12-20T10:05:00.000Z',
        },
        lastPlayedAt: '2026-12-20T10:05:00.000Z',
        firstCompletedAt: null,
        updatedAt: '2026-12-20T10:05:00.000Z',
      },
    },
    uid
  );
  recordLocalDynamicStats(
    {
      sessionId: `dyn-sess-${tag}`,
      correct: true,
      score: 900,
      pointsAwarded: 900,
      maxScore: 1000,
      scorePercent: 90,
      feedback: 'Good',
      keyPointsCovered: [],
      keyPointsMissed: [],
      hintsUsed: 0,
      hintPenalty: 0,
      attemptsUsed: 1,
      attemptsRemaining: 2,
      maxAttempts: 3,
      gaveUp: false,
      solutionBreakdown: null,
      alreadySubmitted: false,
    },
    uid
  );
  recordLocalDeletedChallengeIds(uid, [`deleted-${tag}`]);
  saveLocalDynamicDraftWithStatus(
    uid,
    `chal-${tag}`,
    {
      answer: `dyn-ans-${tag}`,
      answerFormat: 'selection',
      notes: `private-dynamic-notes-${tag}`,
      selectedAnswers: { f1: 'opt-a' },
      bookmarkedEvidenceIds: ['e1'],
      markedLines: { e1: [2] },
      updatedAt: '2026-12-20T10:07:00.000Z',
    },
    { isReplay: true, unsynced: false }
  );
  saveLocalTutorThread(
    'global:assistant',
    [
      {
        id: `m-${tag}`,
        role: 'user',
        text: `Private AI prompt from ${tag}`,
        createdAt: '2026-12-20T10:08:00.000Z',
        mode: 'active_learning',
      },
    ],
    uid
  );
  saveStoredAccountProfile(uid, `Operator ${tag}`, 'custom');
}

function seedGuestAndGlobalStorage() {
  saveProgress(
    {
      playerId: 'guest-op-1',
      callsign: 'GuestRunner',
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 850,
          bestTimeSeconds: 90,
          hintsUsed: 1,
          attempts: 2,
          evaluatedAttempts: 2,
          outcome: 'solved',
          firstAttemptSuccess: false,
          forfeited: false,
          completedAt: '2026-12-19T08:00:00.000Z',
          verified: false,
        },
      },
      unlockedAchievements: ['first_breach'],
      readIntelIds: ['intel-01'],
      leaderboardHidden: false,
      muted: false,
    },
    null
  );
  saveCampaignRoomDraftWithStatus(
    1,
    { puzzleState: { guestAnswer: 'keep-me' }, notes: 'guest-notes', isReplay: true },
    null
  );
  saveLocalAcademyProgressMap(
    {
      'guest-acad-1': {
        challengeId: 'guest-acad-1',
        topicSlug: 'firewall-acl-security',
        status: 'in_progress',
        completed: false,
        solutionViewed: false,
        favorite: false,
        attemptsCount: 0,
        bestScorePercent: 0,
        firstAttempt: null,
        bestAttempt: null,
        latestAttempt: null,
        revealedHintIndexes: [],
        revealedHints: [],
        draft: {
          answers: { q1: 'guest-opt' },
          notes: 'guest-academy-notes',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          updatedAt: '2026-12-19T09:00:00.000Z',
        },
        lastPlayedAt: '2026-12-19T09:00:00.000Z',
        firstCompletedAt: null,
        updatedAt: '2026-12-19T09:00:00.000Z',
      },
    },
    null
  );
  window.localStorage.setItem(
    'breachroom_guest_challenge_library_v1',
    JSON.stringify([{ challengeId: 'guest-sample-01', note: 'guest-sample' }])
  );
  window.localStorage.setItem(
    'breachroom_guest_encounter_history_v1',
    JSON.stringify([{ id: 'guest-enc-1' }])
  );
  window.localStorage.setItem('breachroom_academy_option_seed_v1:guest', 'seed-guest-123');
  saveLocalTutorThread(
    'global:assistant',
    [
      {
        id: 'guest-msg-1',
        role: 'user',
        text: 'Guest question that must survive sign-out',
        createdAt: '2026-12-19T09:10:00.000Z',
        mode: 'active_learning',
      },
    ],
    null
  );
  window.localStorage.setItem(
    'breachroom_ui_settings_v1',
    JSON.stringify({ theme: 'light', muted: true })
  );
  window.localStorage.setItem('firebase:authUser:demo-key:[DEFAULT]', '{"uid":"sdk-managed"}');
  writeGuestEligibilitySession({
    token: 'opaque-guest-token-1234567890abcdef',
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    acceptedAt: '2026-12-20T00:00:00.000Z',
    expiresAt: '2026-12-21T00:00:00.000Z',
  });
}

describe('Phase 1.7: Centralized Sign-Out Privacy & Targeted Cache Cleanup', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    adminFsState.docs.clear();
    resetAccountSessionFenceForTests();
  });

  afterEach(() => {
    resetAccountSessionFenceForTests();
    vi.restoreAllMocks();
  });

  it('removes all 10 UID-scoped browser caches using targeted removeItem while preserving guest progress, global UI preferences, guest eligibility token, and Firebase SDK storage', () => {
    beginAuthenticatedSession(UID_A);
    seedAllAccountCaches(UID_A, 'Alpha');
    seedGuestAndGlobalStorage();

    // Verify all 10 keys exist before sign-out
    const expectedKeys = getAccountScopedStorageKeys(UID_A);
    expect(expectedKeys).toHaveLength(10);
    for (const key of expectedKeys) {
      expect(window.localStorage.getItem(key)).not.toBeNull();
    }

    const localClearSpy = vi.spyOn(Storage.prototype, 'clear');

    const result = beginSignOutCleanup(UID_A, { reason: 'user_sign_out', broadcast: true });
    expect(result.ok).toBe(true);
    expect(result.removedKeys).toEqual(expectedKeys);
    // Must NEVER call localStorage.clear() or sessionStorage.clear()
    expect(localClearSpy).not.toHaveBeenCalled();

    // All 10 Account A keys must be gone
    for (const key of expectedKeys) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }

    // Transient cross-tab event key must not remain in localStorage
    expect(window.localStorage.getItem('breachroom_auth_session_event_v1')).toBeNull();

    // Guest progress, guest dynamic sample, guest tutor, guest eligibility token MUST survive
    expect(loadProgress(null).callsign).toBe('GuestRunner');
    expect(loadProgress(null).completedRooms[1]?.bestScore).toBe(850);
    expect(loadCampaignRoomDraftSlots(1, null).replayDraft?.notes).toBe('guest-notes');
    expect(loadLocalAcademyProgressMap(null)['guest-acad-1']?.draft.notes).toBe(
      'guest-academy-notes'
    );
    expect(window.localStorage.getItem('breachroom_guest_challenge_library_v1')).toContain(
      'guest-sample-01'
    );
    expect(window.localStorage.getItem('breachroom_guest_encounter_history_v1')).toContain(
      'guest-enc-1'
    );
    expect(window.localStorage.getItem('breachroom_academy_option_seed_v1:guest')).toBe(
      'seed-guest-123'
    );
    expect(loadLocalTutorThread('global:assistant', null)[0]?.text).toBe(
      'Guest question that must survive sign-out'
    );
    expect(window.sessionStorage.getItem(GUEST_ELIGIBILITY_KEY)).not.toBeNull();
    expect(readGuestEligibilitySession()?.token).toBe('opaque-guest-token-1234567890abcdef');
    expect(getGuestEligibilityToken()).toBe('opaque-guest-token-1234567890abcdef');

    // Global preferences & Firebase SDK-managed keys MUST survive untouched
    expect(JSON.parse(window.localStorage.getItem('breachroom_ui_settings_v1') || '{}')).toEqual({
      theme: 'light',
      muted: true,
    });
    expect(window.localStorage.getItem('firebase:authUser:demo-key:[DEFAULT]')).toBe(
      '{"uid":"sdk-managed"}'
    );
  });

  it('blocks late async and debounced writes across all storage utilities after sign-out until the user signs back in', () => {
    beginAuthenticatedSession(UID_A);
    seedAllAccountCaches(UID_A, 'Alpha');

    const signOutEvents: string[] = [];
    const unsubscribe = subscribeAccountSignOut((ev) => {
      signOutEvents.push(`${ev.reason}:${ev.outgoingUid}`);
    });

    beginSignOutCleanup(UID_A, { reason: 'user_sign_out', broadcast: false });
    unsubscribe();

    expect(signOutEvents).toEqual([`user_sign_out:${UID_A}`]);
    expect(isUidStorageWriteAllowed(UID_A)).toBe(false);
    // Guest writes remain allowed
    expect(isUidStorageWriteAllowed(null)).toBe(true);

    // Simulate late async / debounced / unmount writes attempting to repopulate Account A caches
    expect(
      saveProgress(
        {
          playerId: 'late',
          callsign: 'LateGhost',
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          muted: false,
        },
        UID_A
      )
    ).toBe(false);
    saveLocalActiveCampaignRoomState(3, { hintsRevealed: 2, attemptsUsed: 1 }, UID_A);
    expect(
      saveCampaignRoomDraftWithStatus(
        3,
        { puzzleState: { late: true }, notes: 'late-note', isReplay: false },
        UID_A
      ).ok
    ).toBe(false);
    expect(saveLocalAcademyProgressMap({}, UID_A)).toBe(false);
    expect(
      saveLocalDynamicDraftWithStatus(UID_A, 'late-chal', {
        answer: 'late',
        answerFormat: 'selection',
        notes: 'late',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: new Date().toISOString(),
      }).ok
    ).toBe(false);
    recordLocalDynamicStats(
      {
        sessionId: 'late-sess',
        correct: true,
        score: 500,
        pointsAwarded: 500,
        maxScore: 1000,
        scorePercent: 50,
        feedback: 'late',
        keyPointsCovered: [],
        keyPointsMissed: [],
        hintsUsed: 0,
        hintPenalty: 0,
        attemptsUsed: 1,
        attemptsRemaining: 2,
        maxAttempts: 3,
        gaveUp: false,
        solutionBreakdown: null,
        alreadySubmitted: false,
      },
      UID_A
    );
    reconcileLocalDynamicStatsFromValidChallenges(UID_A, [
      {
        challengeId: 'late-chal',
        status: 'completed',
        solved: true,
        gaveUp: false,
        bestScore: 500,
        bestScorePercent: 50,
        attemptsCount: 1,
      },
    ]);
    recordLocalDeletedChallengeIds(UID_A, ['late-deleted']);
    saveLocalTutorThread(
      'global:assistant',
      [
        {
          id: 'late-msg',
          role: 'assistant',
          text: 'Late streamed reply',
          createdAt: new Date().toISOString(),
          mode: 'active_learning',
        },
      ],
      UID_A
    );
    expect(saveStoredAccountProfile(UID_A, 'Late Profile', 'custom')).toBeNull();

    // Verify ZERO Account A keys were recreated
    for (const key of getAccountScopedStorageKeys(UID_A)) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }

    // Account B signing in cannot see Account A's data and blocks any stray Account A writes
    beginAuthenticatedSession(UID_B);
    expect(isUidStorageWriteAllowed(UID_A)).toBe(false);
    expect(isUidStorageWriteAllowed(UID_B)).toBe(true);
    expect(loadLocalDynamicDraft(UID_B, 'chal-Alpha')).toBeNull();
    expect(loadLocalTutorThread('global:assistant', UID_B)).toEqual([]);
    expect(loadStoredAccountProfile(UID_B)).toBeNull();
    expect(loadLocalDeletedChallengeIds(UID_B)).toEqual([]);
    expect(loadLocalDynamicStats(UID_B).challengesAttempted).toBe(0);
    expect(loadLocalActiveCampaignRoomState(2, UID_B).hintsRevealed).toBe(0);

    // When Account A legitimately signs back in, its write fence lifts cleanly
    beginSignOutCleanup(UID_B, { reason: 'account_switch', nextUid: UID_A, broadcast: false });
    beginAuthenticatedSession(UID_A);
    expect(isUidStorageWriteAllowed(UID_A)).toBe(true);
    expect(saveStoredAccountProfile(UID_A, 'Alpha Restored', 'custom')?.displayName).toBe(
      'Alpha Restored'
    );
  });

  it('broadcasts non-PII cross-tab sign-out events and clears transient event key immediately', () => {
    const received: number[] = [];
    const unsubscribe = subscribeCrossTabSignOut(() => {
      received.push(Date.now());
    });

    // Simulate a sibling tab emitting a storage event (different sourceTabId)
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'breachroom_auth_session_event_v1',
        newValue: JSON.stringify({
          type: 'sign_out',
          sourceTabId: 'other-tab-id',
          ts: Date.now(),
          nonce: 'abc123',
        }),
      })
    );
    expect(received).toHaveLength(1);

    // Broadcast from current tab must leave ZERO persistent event key in localStorage
    broadcastCrossTabSignOut();
    expect(window.localStorage.getItem('breachroom_auth_session_event_v1')).toBeNull();

    unsubscribe();
  });

  it('detects unsynchronized drafts and active sync-failure providers for honest sign-out warnings', () => {
    beginAuthenticatedSession(UID_A);
    expect(getPendingSignOutWarnings(UID_A)).toEqual([]);

    saveLocalDynamicDraftWithStatus(
      UID_A,
      'chal-unsynced',
      {
        answer: 'draft',
        answerFormat: 'selection',
        notes: 'unsynced note',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: new Date().toISOString(),
      },
      { isReplay: false, unsynced: true }
    );
    const storedWarnings = getPendingSignOutWarnings(UID_A);
    expect(storedWarnings).toHaveLength(1);
    expect(storedWarnings[0].source).toBe('dynamic');

    const unreg = registerPendingSyncWarningProvider('test-sync-fail', () => ({
      source: 'campaign',
      detail: 'Campaign save failed while offline.',
      failed: true,
    }));
    const combinedWarnings = getPendingSignOutWarnings(UID_A);
    expect(combinedWarnings.map((w) => w.source)).toEqual(['campaign', 'dynamic']);
    unreg();

    expect(isFatalAuthSessionError({ code: 'auth/id-token-revoked' })).toBe(true);
    expect(isFatalAuthSessionError({ code: 'auth/user-token-expired' })).toBe(true);
    expect(isFatalAuthSessionError({ code: 'auth/network-request-failed' })).toBe(false);
  });

  it('preserves saved cloud progress in BOTH LocalAtomicStore and Firestore-backed PersistenceStore after browser sign-out cleanup and restores on re-sign-in', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-p17-local-'));
    try {
      const baseConfig = loadServerConfig();

      // 1. LocalAtomicStore backend verification
      const localStore = new LocalAtomicStore({
        ...baseConfig,
        dataDir: tmpDir,
        firestoreAdminEnabled: false,
      });
      await localStore.saveCampaignRoomDraft({
        uid: UID_A,
        roomId: 1,
        puzzleState: { step1: 'saved-cloud-local' },
        notes: 'cloud-local-note',
        isReplay: false,
        completed: false,
        updatedAt: '2026-12-20T11:05:00.000Z',
      });

      beginAuthenticatedSession(UID_A);
      seedAllAccountCaches(UID_A, 'AlphaLocal');
      beginSignOutCleanup(UID_A, { reason: 'user_sign_out', broadcast: false });

      for (const key of getAccountScopedStorageKeys(UID_A)) {
        expect(window.localStorage.getItem(key)).toBeNull();
      }

      const restoredLocal = await localStore.getUserProgress(UID_A);
      expect(restoredLocal?.roomDrafts?.[1]?.officialDraft?.notes).toBe('cloud-local-note');
      expect(restoredLocal?.roomDrafts?.[1]?.officialDraft?.puzzleState).toEqual({
        step1: 'saved-cloud-local',
      });

      // 2. Firestore-backed PersistenceStore verification (via mocked firebase-admin/firestore)
      const firestoreStore = await createPersistenceStore({
        ...baseConfig,
        dataDir: tmpDir,
        firestoreAdminEnabled: true,
        firebaseProjectId: 'breachroom-test',
        firebaseDatabaseId: '(default)',
      });
      await firestoreStore.saveCampaignRoomDraft({
        uid: UID_A,
        roomId: 1,
        puzzleState: { step1: 'saved-cloud-firestore' },
        notes: 'cloud-firestore-note',
        isReplay: false,
        completed: false,
        updatedAt: '2026-12-20T12:05:00.000Z',
      });

      beginAuthenticatedSession(UID_A);
      seedAllAccountCaches(UID_A, 'AlphaFS');
      const cleanRes = cleanupAccountBrowserStorage(UID_A);
      expect(cleanRes.ok).toBe(true);
      for (const key of getAccountScopedStorageKeys(UID_A)) {
        expect(window.localStorage.getItem(key)).toBeNull();
      }

      const restoredFs = await firestoreStore.getUserProgress(UID_A);
      expect(restoredFs?.roomDrafts?.[1]?.officialDraft?.notes).toBe('cloud-firestore-note');
      expect(restoredFs?.roomDrafts?.[1]?.officialDraft?.puzzleState).toEqual({
        step1: 'saved-cloud-firestore',
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('handles SecurityError when accessing window.localStorage and removeItem exceptions without crashing or claiming false success', () => {
    beginAuthenticatedSession(UID_A);
    seedAllAccountCaches(UID_A, 'Restricted');
    const expectedKeys = getAccountScopedStorageKeys(UID_A);
    const localStorageDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');

    // 1. Simulate browser privacy / restricted iframe throwing SecurityError on window.localStorage getter
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });

    try {
      expect(() => getPendingSignOutWarnings(UID_A)).not.toThrow();
      expect(getPendingSignOutWarnings(UID_A)).toEqual([]);

      const directResult = cleanupAccountBrowserStorage(UID_A);
      expect(directResult.ok).toBe(false);
      expect(directResult.removedKeys).toEqual([]);
      expect(directResult.failedKeys).toEqual(expectedKeys);

      const signOutEvents: string[] = [];
      const unsub = subscribeAccountSignOut((ev) => {
        signOutEvents.push(`${ev.reason}:${ev.outgoingUid}`);
      });
      const cleanupResult = beginSignOutCleanup(UID_A, {
        reason: 'user_sign_out',
        broadcast: true,
      });
      unsub();

      expect(cleanupResult.ok).toBe(false);
      expect(cleanupResult.removedKeys).toEqual([]);
      expect(cleanupResult.failedKeys).toEqual(expectedKeys);
      expect(signOutEvents).toEqual([`user_sign_out:${UID_A}`]);
      expect(isUidStorageWriteAllowed(UID_A)).toBe(false);
    } finally {
      if (localStorageDescriptor) {
        Object.defineProperty(window, 'localStorage', localStorageDescriptor);
      }
    }

    // 2. Simulate removeItem() throwing an exception on specific keys without ever calling .clear()
    beginAuthenticatedSession(UID_A);
    seedAllAccountCaches(UID_A, 'RemoveThrow');
    const clearSpy = vi.spyOn(Storage.prototype, 'clear');
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key: string) => {
      if (key.includes('tutor_threads') || key.includes('dynamic_saved_drafts')) {
        throw new DOMException('Storage write blocked', 'SecurityError');
      }
    });

    const partialResult = cleanupAccountBrowserStorage(UID_A);
    expect(partialResult.ok).toBe(false);
    expect(partialResult.failedKeys).toEqual([
      `breachroom_dynamic_saved_drafts_v1:user:${UID_A}`,
      `breachroom_tutor_threads_v1:${UID_A}`,
    ]);
    expect(partialResult.removedKeys).toHaveLength(expectedKeys.length - 2);
    expect(clearSpy).not.toHaveBeenCalled();

    removeSpy.mockRestore();
    clearSpy.mockRestore();

    // 3. Normal storage cleanup remains unchanged once storage access is normal
    const normalResult = cleanupAccountBrowserStorage(UID_A);
    expect(normalResult.ok).toBe(true);
    expect(normalResult.failedKeys).toEqual([]);
    expect(normalResult.removedKeys).toEqual(expectedKeys);
    for (const key of expectedKeys) {
      expect(window.localStorage.getItem(key)).toBeNull();
    }
  });
});

