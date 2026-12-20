// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { SavedInvestigationDraft } from '../src/types/game';
import {
  areDraftContentsEqual,
  evaluateLocalReplayDraftValidity,
  reconcileDynamicDrafts,
  selectAuthoritativeSummaryDraftMeta,
  selectNewestCommittedDraft,
} from '../src/utils/dynamicDraftReconciliation';
import type { SavedChallengeSummary } from '../src/types/game';
import {
  loadLocalDynamicDraft,
  saveLocalDynamicDraftWithStatus,
} from '../src/utils/guestChallengeLibrary';

function makeDraft(overrides: Partial<SavedInvestigationDraft> = {}): SavedInvestigationDraft {
  return {
    answer: 'Root cause: Option A',
    answerFormat: 'selection',
    selectedAnswers: {
      root_cause: 'rc_wrong',
      remediation_actions: ['rem_1'],
    },
    optionOrderByField: {
      root_cause: ['rc_wrong', 'rc_correct'],
      remediation_actions: ['rem_1', 'rem_2'],
    },
    notes: 'Notes A',
    bookmarkedEvidenceIds: ['ev-1'],
    markedLines: { 'ev-1': [1] },
    updatedAt: '2026-05-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('Cross-Device Dynamic Draft Reconciliation (Unit & LocalStorage)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('Scenario 1: Backend rev 1 (Answer A) vs Firestore rev 3 (Answer B) selects Firestore rev 3 as one inseparable record', () => {
    const backendDraft = makeDraft({
      revision: 1,
      answer: 'Answer A',
      selectedAnswers: { root_cause: 'rc_wrong', remediation_actions: ['rem_1'] },
      notes: 'Notes A',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
      // Even if backend has a slightly newer clock timestamp, rev 3 MUST win
      updatedAt: '2026-05-01T12:00:00.000Z',
    });
    const firestoreDraft = makeDraft({
      revision: 3,
      answer: 'Answer B',
      selectedAnswers: { root_cause: 'rc_correct', remediation_actions: ['rem_1', 'rem_2'] },
      notes: 'Notes B',
      bookmarkedEvidenceIds: ['ev-2'],
      markedLines: { 'ev-2': [4, 7] },
      updatedAt: '2026-05-01T11:00:00.000Z',
    });

    const result = reconcileDynamicDrafts({
      backendDraft,
      firestoreDraft,
      localEntry: null,
      mode: 'resume',
    });

    expect(result.source).toBe('firestore');
    expect(result.expectedRevision).toBe(3);
    expect(result.draft).toEqual(firestoreDraft);
    expect(result.draft?.selectedAnswers).toEqual(firestoreDraft.selectedAnswers);
    expect(result.draft?.notes).toBe('Notes B');
    expect(result.draft?.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(result.draft?.markedLines).toEqual({ 'ev-2': [4, 7] });
    expect(result.conflict).toBeNull();
    expect(result.shouldSyncBackendToFirestore).toBe(false);
  });

  it('Scenario 2: Firestore rev 1 (Answer A) vs Backend rev 3 (Answer B) selects Backend rev 3 and marks Firestore for backfill', () => {
    const firestoreDraft = makeDraft({
      revision: 1,
      answer: 'Answer A',
      selectedAnswers: { root_cause: 'rc_wrong', remediation_actions: ['rem_1'] },
      notes: 'Notes A',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
      updatedAt: '2026-05-01T12:00:00.000Z',
    });
    const backendDraft = makeDraft({
      revision: 3,
      answer: 'Answer B',
      selectedAnswers: { root_cause: 'rc_correct', remediation_actions: ['rem_2'] },
      notes: 'Notes B from backend',
      bookmarkedEvidenceIds: ['ev-2'],
      markedLines: { 'ev-2': [2] },
      updatedAt: '2026-05-01T11:00:00.000Z',
    });

    const result = reconcileDynamicDrafts({
      backendDraft,
      firestoreDraft,
      localEntry: null,
      mode: 'resume',
    });

    expect(result.source).toBe('backend');
    expect(result.expectedRevision).toBe(3);
    expect(result.draft).toEqual(backendDraft);
    expect(result.conflict).toBeNull();
    expect(result.shouldSyncBackendToFirestore).toBe(true);
  });

  it('Scenario 4: Unsynchronized local edits (baseRevision 1) conflicting with newer cloud draft (rev 3) preserve local edits without inheriting rev 3', () => {
    const uid = 'uid-conflict';
    const challengeId = 'chal-conflict-1';
    const localUnsyncedDraft = makeDraft({
      revision: 1,
      answer: 'Local Offline Edit A',
      selectedAnswers: { root_cause: 'rc_wrong', remediation_actions: ['rem_1'] },
      notes: 'Offline notes',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [3] },
      updatedAt: '2026-05-01T10:30:00.000Z',
    });
    const saved = saveLocalDynamicDraftWithStatus(uid, challengeId, localUnsyncedDraft, {
      isReplay: false,
      unsynced: true,
      baseRevision: 1,
      force: true,
    });
    expect(saved.ok).toBe(true);

    const reloadedLocal = loadLocalDynamicDraft(uid, challengeId);
    expect(reloadedLocal?.draft.revision).toBe(1);
    expect(reloadedLocal?.unsynced).toBe(true);
    expect(reloadedLocal?.baseRevision).toBe(1);

    const cloudRev3 = makeDraft({
      revision: 3,
      answer: 'Cloud Device B Edit',
      selectedAnswers: { root_cause: 'rc_correct', remediation_actions: ['rem_1', 'rem_2'] },
      notes: 'Device B notes',
      bookmarkedEvidenceIds: ['ev-2'],
      markedLines: { 'ev-2': [9] },
      updatedAt: '2026-05-01T11:00:00.000Z',
    });

    const result = reconcileDynamicDrafts({
      backendDraft: makeDraft({ revision: 1, answer: 'Old Backend Rev 1' }),
      firestoreDraft: cloudRev3,
      localEntry: reloadedLocal,
      mode: 'resume',
    });

    // Preserves local unsynced edits AND keeps expectedRevision bound to 1 (NEVER 3!)
    expect(result.source).toBe('local');
    expect(result.draft?.notes).toBe('Offline notes');
    expect(result.draft?.selectedAnswers).toEqual(localUnsyncedDraft.selectedAnswers);
    expect(result.expectedRevision).toBe(1);
    expect(result.hasUnsyncedLocalEdits).toBe(true);
    expect(result.conflict).not.toBeNull();
    expect(result.conflict?.latestRevision).toBe(3);
    expect(result.conflict?.cloudDraft).toEqual(cloudRev3);
  });

  it('Scenario 6: Completed Review adopts newest committed cloud draft, and Resume Replay reconciles unfinished replay draft without attaching rev 3 to rev 1', () => {
    const backendRev1 = makeDraft({
      revision: 1,
      completed: true,
      answer: 'Completed Rev 1',
      selectedAnswers: { root_cause: 'rc_wrong' },
      notes: 'Old completed notes',
      bookmarkedEvidenceIds: ['ev-1'],
      markedLines: { 'ev-1': [1] },
    });
    const firestoreRev3 = makeDraft({
      revision: 3,
      completed: false,
      answer: 'In-Progress Replay Rev 3',
      selectedAnswers: { root_cause: 'rc_correct', remediation_actions: ['rem_2'] },
      notes: 'Replay notes from Device B',
      bookmarkedEvidenceIds: ['ev-2'],
      markedLines: { 'ev-2': [5] },
    });

    const reviewRes = reconcileDynamicDrafts({
      backendDraft: backendRev1,
      firestoreDraft: firestoreRev3,
      localEntry: null,
      mode: 'review',
    });
    expect(reviewRes.source).toBe('firestore');
    expect(reviewRes.expectedRevision).toBe(3);
    expect(reviewRes.draft?.notes).toBe('Replay notes from Device B');

    const replayRes = reconcileDynamicDrafts({
      backendDraft: backendRev1,
      firestoreDraft: firestoreRev3,
      localEntry: null,
      mode: 'resume_replay',
    });
    expect(replayRes.source).toBe('firestore');
    expect(replayRes.expectedRevision).toBe(3);
    expect(replayRes.draft?.selectedAnswers).toEqual(firestoreRev3.selectedAnswers);
    expect(replayRes.draft?.bookmarkedEvidenceIds).toEqual(['ev-2']);
    expect(replayRes.draft?.markedLines).toEqual({ 'ev-2': [5] });
  });

  it('Scenario 7: Local storage preserves revision/baseRevision/unsynced across reload and isolates accounts strictly', () => {
    const draftA = makeDraft({
      revision: 4,
      notes: 'Account A secret note',
      selectedAnswers: { root_cause: 'rc_correct' },
    });
    saveLocalDynamicDraftWithStatus('uid-alpha', 'chal-shared-id', draftA, {
      isReplay: false,
      unsynced: false,
      baseRevision: 4,
      force: true,
    });

    const loadedA = loadLocalDynamicDraft('uid-alpha', 'chal-shared-id');
    const loadedB = loadLocalDynamicDraft('uid-beta', 'chal-shared-id');
    const loadedGuest = loadLocalDynamicDraft(null, 'chal-shared-id');

    expect(loadedA?.draft.revision).toBe(4);
    expect(loadedA?.baseRevision).toBe(4);
    expect(loadedA?.unsynced).toBe(false);
    expect(loadedA?.draft.notes).toBe('Account A secret note');
    expect(loadedB).toBeNull();
    expect(loadedGuest).toBeNull();
  });

  it('Scenario 8: Legacy drafts without revisions fall back to updatedAt timestamps without fabricating a revision', () => {
    const legacyOlder = makeDraft({
      revision: undefined,
      answer: 'Legacy Older',
      notes: 'Older legacy notes',
      updatedAt: '2026-04-01T10:00:00.000Z',
    });
    const legacyNewer = makeDraft({
      revision: undefined,
      answer: 'Legacy Newer',
      selectedAnswers: { root_cause: 'rc_correct' },
      notes: 'Newer legacy notes',
      bookmarkedEvidenceIds: ['ev-2'],
      markedLines: { 'ev-2': [8] },
      updatedAt: '2026-04-02T10:00:00.000Z',
    });

    const selected = selectNewestCommittedDraft(legacyOlder, legacyNewer);
    expect(selected.source).toBe('firestore');
    expect(selected.revision).toBeUndefined();
    expect(selected.draft).toEqual(legacyNewer);

    const reconciled = reconcileDynamicDrafts({
      backendDraft: legacyOlder,
      firestoreDraft: legacyNewer,
      localEntry: null,
      mode: 'resume',
    });
    expect(reconciled.expectedRevision).toBeUndefined();
    expect(reconciled.draft).toEqual(legacyNewer);
    expect(reconciled.conflict).toBeNull();

    // Mixed legacy + revisioned: explicit rev > 0 supersedes legacy without revision
    const revisioned = makeDraft({
      revision: 2,
      notes: 'Revisioned notes',
      updatedAt: '2026-04-01T09:00:00.000Z',
    });
    const mixed = selectNewestCommittedDraft(legacyNewer, revisioned);
    expect(mixed.source).toBe('firestore');
    expect(mixed.revision).toBe(2);
    expect(areDraftContentsEqual(mixed.draft, revisioned)).toBe(true);
  });

  it('Stale Replay Invalidation: synced local replay rev 2 is invalidated when cloud completed rev 4 exists, while unsynced local replay edits preserve content and conflict', () => {
    const syncedLocalRev2 = {
      draft: makeDraft({
        revision: 2,
        completed: false,
        answer: 'Old Replay Rev 2',
        notes: 'Device A synced replay rev 2',
        updatedAt: '2026-05-01T10:00:00.000Z',
      }),
      isReplay: true,
      unsynced: false,
      baseRevision: 2,
      updatedAt: '2026-05-01T10:00:00.000Z',
    };
    const completedCloudRev4 = makeDraft({
      revision: 4,
      completed: true,
      answer: 'Completed Rev 4',
      selectedAnswers: { root_cause: 'rc_correct', remediation_actions: ['rem_1', 'rem_2'] },
      notes: 'Device B completed attempt rev 4',
      updatedAt: '2026-05-01T11:00:00.000Z',
    });

    // 1. Synced local replay rev 2 vs completed cloud rev 4 -> INVALIDATED (never restored, never inherits rev 4)
    const validity = evaluateLocalReplayDraftValidity({
      localEntry: syncedLocalRev2,
      cloudDraft: completedCloudRev4,
    });
    expect(validity.status).toBe('stale_synced_invalidated');
    expect(validity.shouldClearLocal).toBe(true);
    expect(validity.authoritativeCloudRevision).toBe(4);

    const reconciledStale = reconcileDynamicDrafts({
      backendDraft: syncedLocalRev2.draft,
      firestoreDraft: completedCloudRev4,
      localEntry: syncedLocalRev2,
      mode: 'resume_replay',
    });
    expect(reconciledStale.staleLocalReplayInvalidated).toBe(true);
    expect(reconciledStale.draft).toBeNull();
    expect(reconciledStale.source).toBe('none');
    expect(reconciledStale.expectedRevision).toBe(4);
    expect(reconciledStale.conflict).toBeNull();

    // 2. Unsynchronized local replay edits (baseRevision 2) vs completed cloud rev 4 -> PRESERVED with conflict & expectedRevision=2
    const unsyncedLocalRev2 = {
      ...syncedLocalRev2,
      unsynced: true,
      draft: makeDraft({
        revision: 2,
        completed: false,
        answer: 'Unsynced Offline Replay Edit',
        notes: 'Offline edit on Device A',
        updatedAt: '2026-05-01T10:30:00.000Z',
      }),
    };
    const unsyncedValidity = evaluateLocalReplayDraftValidity({
      localEntry: unsyncedLocalRev2,
      cloudDraft: completedCloudRev4,
    });
    expect(unsyncedValidity.status).toBe('unsynced_conflict');
    expect(unsyncedValidity.shouldClearLocal).toBe(false);

    const reconciledUnsynced = reconcileDynamicDrafts({
      backendDraft: completedCloudRev4,
      firestoreDraft: completedCloudRev4,
      localEntry: unsyncedLocalRev2,
      mode: 'resume_replay',
    });
    expect(reconciledUnsynced.staleLocalReplayInvalidated).toBe(false);
    expect(reconciledUnsynced.draft).toEqual(unsyncedLocalRev2.draft);
    expect(reconciledUnsynced.expectedRevision).toBe(2);
    expect(reconciledUnsynced.hasUnsyncedLocalEdits).toBe(true);
    expect(reconciledUnsynced.conflict?.latestRevision).toBe(4);
    expect(reconciledUnsynced.conflict?.cloudDraft).toEqual(completedCloudRev4);

    // 3. Valid latest unfinished replay (rev 5 > stale cloud rev 4 OR unfinished cloud rev 3) stays resumable
    const validNewerLocal = {
      ...syncedLocalRev2,
      baseRevision: 5,
      draft: makeDraft({ revision: 5, completed: false, notes: 'Newer replay rev 5' }),
    };
    expect(
      evaluateLocalReplayDraftValidity({
        localEntry: validNewerLocal,
        cloudDraft: completedCloudRev4,
      })
    ).toEqual({ status: 'valid_unfinished_replay', shouldClearLocal: false });

    // 4. Authoritative summary draft metadata chooses backend rev 4 completed over lagging Firestore rev 2 unfinished
    const baseSummary: SavedChallengeSummary = {
      challengeId: 'chal-meta-1',
      incidentId: 'INC-1',
      title: 'Test',
      domain: 'AAA',
      difficulty: 'Medium',
      severity: 'High',
      environment: 'Core',
      maxScore: 1000,
      source: 'live_generated',
      version: 2,
      generatedAt: '2026-05-01T09:00:00.000Z',
      status: 'completed',
      solved: true,
      gaveUp: false,
      solutionUnlocked: true,
      bestScore: 950,
      bestScorePercent: 95,
      attemptsCount: 1,
      maxAttempts: 3,
      replayCount: 2,
      hintsRevealed: 0,
      favorite: false,
      lastPlayedAt: '2026-05-01T11:00:00.000Z',
      completedAt: '2026-05-01T09:30:00.000Z',
      hasDraft: true,
    };
    const meta = selectAuthoritativeSummaryDraftMeta({
      firestoreSummary: {
        ...baseSummary,
        hasInProgressReplayDraft: true,
        draftRevision: 2,
        draftCompleted: false,
      },
      backendSummary: {
        ...baseSummary,
        hasInProgressReplayDraft: false,
        draftRevision: 4,
        draftCompleted: true,
      },
      firestoreDraft: syncedLocalRev2.draft,
    });
    expect(meta.source).toBe('backend');
    expect(meta.draftRevision).toBe(4);
    expect(meta.draftCompleted).toBe(true);
    expect(meta.hasInProgressReplayDraft).toBe(false);

    // Even when stale Firestore draft rev 2 is passed alongside newer merged summary rev 4, summary wins!
    const validityWithLaggingFs = evaluateLocalReplayDraftValidity({
      localEntry: syncedLocalRev2,
      cloudDraft: syncedLocalRev2.draft,
      cloudSummary: {
        ...baseSummary,
        hasInProgressReplayDraft: false,
        draftRevision: 4,
        draftCompleted: true,
      },
    });
    expect(validityWithLaggingFs.status).toBe('stale_synced_invalidated');
    expect(validityWithLaggingFs.shouldClearLocal).toBe(true);
    expect(validityWithLaggingFs.authoritativeCloudRevision).toBe(4);
  });
});
