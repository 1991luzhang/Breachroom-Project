import type { SavedChallengeSummary, SavedInvestigationDraft } from '../types/game';
import type { LocalDynamicSavedDraftEntry } from './guestChallengeLibrary';

export type CommittedDraftSource = 'backend' | 'firestore' | 'none';
export type ReconciledDraftSource = 'backend' | 'firestore' | 'local' | 'none';
export type DraftReconciliationMode = 'resume' | 'review' | 'resume_replay';

export interface CommittedDraftSelection {
  draft: SavedInvestigationDraft | null;
  revision: number | undefined;
  source: CommittedDraftSource;
  staleSource: 'backend' | 'firestore' | null;
}

export interface ReconciledDraftConflict {
  latestRevision: number;
  cloudDraft: SavedInvestigationDraft;
  message: string;
}

export type LocalReplayDraftValidityStatus =
  | 'none'
  | 'completed_or_empty'
  | 'valid_unfinished_replay'
  | 'stale_synced_invalidated'
  | 'unsynced_conflict';

export interface LocalReplayDraftValidityResult {
  status: LocalReplayDraftValidityStatus;
  /** True when the local replay draft is outdated and synchronized (safe and required to clear from localStorage). */
  shouldClearLocal: boolean;
  /** Authoritative committed cloud revision that superseded the local replay, if known. */
  authoritativeCloudRevision?: number;
}

export interface ReconciledDynamicDraftResult {
  /** The single inseparable draft record to display in the workspace. */
  draft: SavedInvestigationDraft | null;
  /** The authoritative expected revision bound strictly to `draft` (never inherited from a different draft). */
  expectedRevision: number | undefined;
  /** Which storage layer supplied `draft`. */
  source: ReconciledDraftSource;
  /** The newest committed cloud draft across backend and Firestore (if any). */
  committedCloudDraft: SavedInvestigationDraft | null;
  /** The authoritative revision of `committedCloudDraft` (if any). */
  committedCloudRevision: number | undefined;
  /** Which cloud backend supplied `committedCloudDraft`. */
  committedCloudSource: CommittedDraftSource;
  /** True when the workspace is holding unsynchronized local edits rather than a confirmed cloud draft. */
  hasUnsyncedLocalEdits: boolean;
  /** Present when unsynchronized local edits conflict with a newer committed cloud draft. */
  conflict: ReconciledDraftConflict | null;
  /** True when backend has a newer committed draft than Firestore (safe to backfill Firestore). */
  shouldSyncBackendToFirestore: boolean;
  /** True when an outdated synchronized local replay draft was invalidated by a newer completed cloud revision. */
  staleLocalReplayInvalidated?: boolean;
}

export function getValidDraftRevision(
  draft: SavedInvestigationDraft | null | undefined
): number | null {
  if (
    draft &&
    typeof draft.revision === 'number' &&
    Number.isInteger(draft.revision) &&
    draft.revision >= 0
  ) {
    return draft.revision;
  }
  return null;
}

export function hasMeaningfulDynamicDraftContent(
  draft: SavedInvestigationDraft | null | undefined
): boolean {
  if (!draft) return false;
  if (typeof draft.answer === 'string' && draft.answer.trim().length > 0) return true;
  if (typeof draft.notes === 'string' && draft.notes.trim().length > 0) return true;
  if (Array.isArray(draft.bookmarkedEvidenceIds) && draft.bookmarkedEvidenceIds.length > 0) {
    return true;
  }
  if (
    draft.markedLines &&
    typeof draft.markedLines === 'object' &&
    Object.values(draft.markedLines).some((lines) => Array.isArray(lines) && lines.length > 0)
  ) {
    return true;
  }
  if (
    draft.selectedAnswers &&
    typeof draft.selectedAnswers === 'object' &&
    Object.values(draft.selectedAnswers).some((val) =>
      Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
    )
  ) {
    return true;
  }
  return false;
}

function normalizeSelectedAnswersForCompare(
  selectedAnswers: SavedInvestigationDraft['selectedAnswers']
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  if (!selectedAnswers || typeof selectedAnswers !== 'object') return out;
  for (const key of Object.keys(selectedAnswers).sort()) {
    const val = selectedAnswers[key];
    if (Array.isArray(val)) {
      const cleaned = Array.from(
        new Set(val.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
      ).sort();
      if (cleaned.length > 0) out[key] = cleaned;
    } else if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = val.trim();
    }
  }
  return out;
}

function normalizeMarkedLinesForCompare(
  markedLines: SavedInvestigationDraft['markedLines']
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  if (!markedLines || typeof markedLines !== 'object') return out;
  for (const key of Object.keys(markedLines).sort()) {
    const lines = markedLines[key];
    if (!Array.isArray(lines)) continue;
    const cleaned = Array.from(
      new Set(lines.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0))
    ).sort((a, b) => a - b);
    if (cleaned.length > 0) out[key] = cleaned;
  }
  return out;
}

function normalizeBookmarksForCompare(bookmarks: unknown): string[] {
  if (!Array.isArray(bookmarks)) return [];
  return Array.from(
    new Set(bookmarks.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
  ).sort();
}

export function areDraftContentsEqual(
  a: SavedInvestigationDraft | null | undefined,
  b: SavedInvestigationDraft | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if ((a.answer ?? '').trim() !== (b.answer ?? '').trim()) return false;
  if ((a.notes ?? '').trim() !== (b.notes ?? '').trim()) return false;
  if (
    JSON.stringify(normalizeSelectedAnswersForCompare(a.selectedAnswers)) !==
    JSON.stringify(normalizeSelectedAnswersForCompare(b.selectedAnswers))
  ) {
    return false;
  }
  if (
    JSON.stringify(normalizeBookmarksForCompare(a.bookmarkedEvidenceIds)) !==
    JSON.stringify(normalizeBookmarksForCompare(b.bookmarkedEvidenceIds))
  ) {
    return false;
  }
  if (
    JSON.stringify(normalizeMarkedLinesForCompare(a.markedLines)) !==
    JSON.stringify(normalizeMarkedLinesForCompare(b.markedLines))
  ) {
    return false;
  }
  return true;
}

export function computeDynamicDraftContentSignature(input: {
  answer: string;
  selectedAnswers: Record<string, string | string[]>;
  optionOrderByField: Record<string, string[]>;
  notes: string;
  bookmarkedEvidenceIds: string[];
  markedLines: Record<string, number[]>;
}): string {
  return JSON.stringify({
    answer: input.answer,
    answerFormat: 'selection',
    selectedAnswers: input.selectedAnswers,
    optionOrderByField: input.optionOrderByField,
    notes: input.notes,
    bookmarkedEvidenceIds: input.bookmarkedEvidenceIds,
    markedLines: input.markedLines,
  });
}

function parseUpdatedAtMs(draft: SavedInvestigationDraft | null | undefined): number {
  if (!draft || typeof draft.updatedAt !== 'string' || !draft.updatedAt) return NaN;
  return Date.parse(draft.updatedAt);
}

/**
 * Selects the newest valid committed draft across backend storage and client Firestore.
 * Treats draft content and its revision as one inseparable record:
 * - Authoritative integer revision always wins over timestamps.
 * - A revisioned draft (rev > 0) supersedes an unrevisioned legacy draft.
 * - Timestamps are used only as a fallback when both lack revisions or share the same revision.
 */
export function selectNewestCommittedDraft(
  backendDraft: SavedInvestigationDraft | null | undefined,
  firestoreDraft: SavedInvestigationDraft | null | undefined
): CommittedDraftSelection {
  const b = backendDraft ?? null;
  const f = firestoreDraft ?? null;

  if (!b && !f) {
    return { draft: null, revision: undefined, source: 'none', staleSource: null };
  }
  if (b && !f) {
    const rev = getValidDraftRevision(b);
    return {
      draft: b,
      revision: rev ?? undefined,
      source: 'backend',
      staleSource: 'firestore',
    };
  }
  if (!b && f) {
    const rev = getValidDraftRevision(f);
    return {
      draft: f,
      revision: rev ?? undefined,
      source: 'firestore',
      staleSource: 'backend',
    };
  }

  // Both exist
  const bRev = getValidDraftRevision(b!);
  const fRev = getValidDraftRevision(f!);

  if (bRev !== null && fRev !== null && bRev !== fRev) {
    if (fRev > bRev) {
      return { draft: f!, revision: fRev, source: 'firestore', staleSource: 'backend' };
    }
    return { draft: b!, revision: bRev, source: 'backend', staleSource: 'firestore' };
  }

  // Mixed revisioned vs legacy draft: an explicitly persisted revision (> 0) supersedes a legacy draft
  if (fRev !== null && fRev > 0 && bRev === null) {
    return { draft: f!, revision: fRev, source: 'firestore', staleSource: 'backend' };
  }
  if (bRev !== null && bRev > 0 && fRev === null) {
    return { draft: b!, revision: bRev, source: 'backend', staleSource: 'firestore' };
  }

  // Same revision or both legacy without revisions -> avoid empty seed beating meaningful content
  const bHasContent = hasMeaningfulDynamicDraftContent(b);
  const fHasContent = hasMeaningfulDynamicDraftContent(f);
  if (fHasContent && !bHasContent) {
    return {
      draft: f!,
      revision: fRev ?? undefined,
      source: 'firestore',
      staleSource: bRev === fRev ? null : 'backend',
    };
  }
  if (bHasContent && !fHasContent) {
    return {
      draft: b!,
      revision: bRev ?? undefined,
      source: 'backend',
      staleSource: bRev === fRev ? null : 'firestore',
    };
  }

  // Fallback to updatedAt timestamps
  const bTs = parseUpdatedAtMs(b);
  const fTs = parseUpdatedAtMs(f);
  if (Number.isFinite(fTs) && Number.isFinite(bTs) && fTs !== bTs) {
    if (fTs > bTs) {
      return {
        draft: f!,
        revision: fRev ?? undefined,
        source: 'firestore',
        staleSource: 'backend',
      };
    }
    return {
      draft: b!,
      revision: bRev ?? undefined,
      source: 'backend',
      staleSource: 'firestore',
    };
  }
  if (Number.isFinite(fTs) && !Number.isFinite(bTs)) {
    return {
      draft: f!,
      revision: fRev ?? undefined,
      source: 'firestore',
      staleSource: 'backend',
    };
  }
  if (Number.isFinite(bTs) && !Number.isFinite(fTs)) {
    return {
      draft: b!,
      revision: bRev ?? undefined,
      source: 'backend',
      staleSource: 'firestore',
    };
  }

  // Complete tie: prefer backend as server-authoritative without marking Firestore stale if equal
  return {
    draft: b!,
    revision: bRev ?? undefined,
    source: 'backend',
    staleSource: areDraftContentsEqual(b, f) ? null : 'firestore',
  };
}

function getValidSummaryDraftRevision(
  summary: Pick<SavedChallengeSummary, 'draftRevision'> | null | undefined
): number | null {
  if (
    summary &&
    typeof summary.draftRevision === 'number' &&
    Number.isInteger(summary.draftRevision) &&
    summary.draftRevision >= 0
  ) {
    return summary.draftRevision;
  }
  return null;
}

/**
 * Reconciles draft-derived library summary metadata (`hasDraft`, `hasInProgressReplayDraft`,
 * `draftRevision`, `draftCompleted`) across Firestore and backend summaries by choosing the
 * newest authoritative committed draft revision (falling back to completion/timestamps when
 * revisions are absent).
 */
export function selectAuthoritativeSummaryDraftMeta(params: {
  firestoreSummary: SavedChallengeSummary;
  backendSummary: SavedChallengeSummary;
  firestoreDraft?: SavedInvestigationDraft | null;
}): {
  hasDraft: boolean;
  hasInProgressReplayDraft: boolean;
  draftRevision: number | null;
  draftCompleted?: boolean;
  source: 'firestore' | 'backend';
} {
  const { firestoreSummary, backendSummary, firestoreDraft } = params;
  const fsRev =
    getValidDraftRevision(firestoreDraft) ?? getValidSummaryDraftRevision(firestoreSummary);
  const beRev = getValidSummaryDraftRevision(backendSummary);

  const fsCompleted =
    firestoreDraft !== undefined && firestoreDraft !== null
      ? firestoreDraft.completed === true
      : firestoreSummary.draftCompleted;
  const beCompleted = backendSummary.draftCompleted;

  const fsHasInProgress =
    firestoreSummary.status === 'completed' || backendSummary.status === 'completed'
      ? firestoreDraft !== undefined && firestoreDraft !== null
        ? firestoreDraft.completed !== true && hasMeaningfulDynamicDraftContent(firestoreDraft)
        : Boolean(firestoreSummary.hasInProgressReplayDraft)
      : false;
  const beHasInProgress =
    firestoreSummary.status === 'completed' || backendSummary.status === 'completed'
      ? Boolean(backendSummary.hasInProgressReplayDraft)
      : false;

  const fromFirestore = () => ({
    hasDraft:
      firestoreDraft !== undefined && firestoreDraft !== null
        ? hasMeaningfulDynamicDraftContent(firestoreDraft)
        : Boolean(firestoreSummary.hasDraft),
    hasInProgressReplayDraft: fsHasInProgress,
    draftRevision: fsRev,
    ...(typeof fsCompleted === 'boolean' ? { draftCompleted: fsCompleted } : {}),
    source: 'firestore' as const,
  });

  const fromBackend = () => ({
    hasDraft: Boolean(backendSummary.hasDraft),
    hasInProgressReplayDraft: beHasInProgress,
    draftRevision: beRev,
    ...(typeof beCompleted === 'boolean' ? { draftCompleted: beCompleted } : {}),
    source: 'backend' as const,
  });

  // 1. Authoritative integer revision always wins
  if (fsRev !== null && beRev !== null && fsRev !== beRev) {
    return beRev > fsRev ? fromBackend() : fromFirestore();
  }
  if (fsRev !== null && fsRev > 0 && beRev === null) {
    return fromFirestore();
  }
  if (beRev !== null && beRev > 0 && fsRev === null) {
    return fromBackend();
  }

  // 2. Same revision (or both missing): if one side completed the attempt while the other shows unfinished, completed wins
  if (fsRev !== null && beRev !== null && fsRev === beRev) {
    if (fsCompleted === true && beCompleted !== true) return fromFirestore();
    if (beCompleted === true && fsCompleted !== true) return fromBackend();
  }

  // 3. Fallback when revisions are absent: newer lastPlayedAt or higher replayCount
  const fsTs = firestoreSummary.lastPlayedAt ? Date.parse(firestoreSummary.lastPlayedAt) : NaN;
  const beTs = backendSummary.lastPlayedAt ? Date.parse(backendSummary.lastPlayedAt) : NaN;
  if (Number.isFinite(fsTs) && Number.isFinite(beTs) && fsTs !== beTs) {
    return beTs > fsTs ? fromBackend() : fromFirestore();
  }
  if (backendSummary.replayCount !== firestoreSummary.replayCount) {
    return backendSummary.replayCount > firestoreSummary.replayCount
      ? fromBackend()
      : fromFirestore();
  }
  if (beCompleted === true && fsCompleted !== true) return fromBackend();
  if (fsCompleted === true && beCompleted !== true) return fromFirestore();

  return fromFirestore();
}

/**
 * Determines whether a locally cached replay draft is still a valid unfinished replay,
 * an outdated synchronized replay that must be invalidated because another device completed
 * a newer attempt, or an unsynchronized local replay that conflicts with a newer completed attempt.
 */
export function evaluateLocalReplayDraftValidity(params: {
  localEntry: LocalDynamicSavedDraftEntry | null | undefined;
  cloudDraft?: SavedInvestigationDraft | null | undefined;
  cloudSummary?: Pick<
    SavedChallengeSummary,
    'status' | 'hasInProgressReplayDraft' | 'draftRevision' | 'draftCompleted' | 'lastPlayedAt' | 'completedAt'
  > | null;
}): LocalReplayDraftValidityResult {
  const { localEntry, cloudDraft, cloudSummary } = params;
  if (!localEntry || !localEntry.isReplay) {
    return { status: 'none', shouldClearLocal: false };
  }
  if (
    localEntry.draft.completed === true ||
    !hasMeaningfulDynamicDraftContent(localEntry.draft)
  ) {
    return { status: 'completed_or_empty', shouldClearLocal: false };
  }

  const localRev = getValidDraftRevision(localEntry.draft);
  const localBaseRev =
    typeof localEntry.baseRevision === 'number' &&
    Number.isInteger(localEntry.baseRevision) &&
    localEntry.baseRevision >= 0
      ? localEntry.baseRevision
      : localRev;
  const isSynchronized = localEntry.unsynced === false;
  const isExplicitlyUnsynced = localEntry.unsynced === true;

  const draftRev = getValidDraftRevision(cloudDraft);
  const summaryRev = getValidSummaryDraftRevision(cloudSummary);
  const summarySupersedesDraft =
    summaryRev !== null && (draftRev === null || summaryRev > draftRev);

  const cloudRev = summarySupersedesDraft
    ? summaryRev
    : (draftRev ?? summaryRev);

  // Determine whether the authoritative cloud state represents a completed attempt (no unfinished cloud replay)
  const cloudIsCompletedAttempt =
    !summarySupersedesDraft && cloudDraft
      ? cloudDraft.completed === true
      : Boolean(
          cloudSummary &&
            cloudSummary.status === 'completed' &&
            (cloudSummary.draftCompleted === true ||
              cloudSummary.hasInProgressReplayDraft === false)
        );

  // If cloud itself holds an unfinished replay draft, the replay is still active & resumable.
  if (!cloudIsCompletedAttempt) {
    return { status: 'valid_unfinished_replay', shouldClearLocal: false };
  }

  const localTs = parseUpdatedAtMs(localEntry.draft);
  const cloudTs =
    !summarySupersedesDraft && cloudDraft
      ? parseUpdatedAtMs(cloudDraft)
      : cloudSummary?.lastPlayedAt
        ? Date.parse(cloudSummary.lastPlayedAt)
        : cloudSummary?.completedAt
          ? Date.parse(cloudSummary.completedAt)
          : NaN;

  // Case 1: Authoritative cloud revision is known
  if (cloudRev !== null) {
    // Local replay is strictly newer than the completed cloud record -> still valid unfinished replay
    if (localBaseRev !== null && localBaseRev > cloudRev) {
      return { status: 'valid_unfinished_replay', shouldClearLocal: false };
    }
    // Unsynced local edits built on top of the current completed cloud revision (not superseded)
    if (localBaseRev !== null && localBaseRev === cloudRev && !isSynchronized) {
      return { status: 'valid_unfinished_replay', shouldClearLocal: false };
    }
    // Cloud completed revision supersedes (or finalized) this local replay
    const supersededByRevision =
      localBaseRev === null ||
      cloudRev > localBaseRev ||
      (isSynchronized && cloudRev === localBaseRev);

    if (supersededByRevision) {
      if (isSynchronized) {
        return {
          status: 'stale_synced_invalidated',
          shouldClearLocal: true,
          authoritativeCloudRevision: cloudRev,
        };
      }
      // Unmarked legacy local cache with an older revision and older/equal timestamp -> stale cache
      const unmarkedStaleCache =
        !isExplicitlyUnsynced &&
        localBaseRev !== null &&
        cloudRev > localBaseRev &&
        Number.isFinite(localTs) &&
        Number.isFinite(cloudTs) &&
        cloudTs >= localTs;
      if (unmarkedStaleCache) {
        return {
          status: 'stale_synced_invalidated',
          shouldClearLocal: true,
          authoritativeCloudRevision: cloudRev,
        };
      }
      // Genuinely unsynchronized local replay edits conflict with the newer completed cloud attempt
      return {
        status: 'unsynced_conflict',
        shouldClearLocal: false,
        authoritativeCloudRevision: cloudRev,
      };
    }
  }

  // Case 2: Cloud lacks a revision number (legacy record or summary without draftRevision) -> timestamp fallback
  if (Number.isFinite(cloudTs) && (!Number.isFinite(localTs) || cloudTs > localTs || (localBaseRev === null && cloudTs >= localTs))) {
    if (isSynchronized || !isExplicitlyUnsynced) {
      return { status: 'stale_synced_invalidated', shouldClearLocal: true };
    }
    return { status: 'unsynced_conflict', shouldClearLocal: false };
  }

  return { status: 'valid_unfinished_replay', shouldClearLocal: false };
}

/**
 * Reconciles backend storage, client Firestore, and browser local storage into one inseparable
 * `(draft, expectedRevision)` record before initializing the workspace.
 *
 * Guarantees:
 * - Never attaches a higher cloud revision to older draft content.
 * - Preserves unsynchronized local edits separately from committed cloud drafts.
 * - Surfaces a conflict whenever unsynchronized local edits diverge from a newer committed cloud draft.
 */
export function reconcileDynamicDrafts(params: {
  backendDraft: SavedInvestigationDraft | null | undefined;
  firestoreDraft: SavedInvestigationDraft | null | undefined;
  localEntry: LocalDynamicSavedDraftEntry | null | undefined;
  mode: DraftReconciliationMode;
}): ReconciledDynamicDraftResult {
  const { backendDraft, firestoreDraft, localEntry, mode } = params;

  const committed = selectNewestCommittedDraft(backendDraft, firestoreDraft);
  const cloudDraft = committed.draft;
  const cloudRev = committed.revision;
  const cloudSource = committed.source;
  const shouldSyncBackendToFirestore =
    cloudSource === 'backend' && committed.staleSource === 'firestore';

  // For resume_replay, a committed draft with completed===true is the prior completed attempt,
  // not an unfinished replay draft. Still retain its committed revision for conflict detection.
  const displayableCloudDraft =
    mode === 'resume_replay' && cloudDraft?.completed === true ? null : cloudDraft;

  // Read-only Review always displays the newest committed cloud draft (or falls back to local only if cloud is empty).
  if (mode === 'review') {
    if (cloudDraft) {
      return {
        draft: cloudDraft,
        expectedRevision: cloudRev,
        source: cloudSource,
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: false,
        conflict: null,
        shouldSyncBackendToFirestore,
      };
    }
    const localDraft =
      localEntry && hasMeaningfulDynamicDraftContent(localEntry.draft) ? localEntry.draft : null;
    const localRev = localDraft ? (getValidDraftRevision(localDraft) ?? undefined) : undefined;
    return {
      draft: localDraft,
      expectedRevision: localRev,
      source: localDraft ? 'local' : 'none',
      committedCloudDraft: null,
      committedCloudRevision: undefined,
      committedCloudSource: 'none',
      hasUnsyncedLocalEdits: Boolean(localDraft && localEntry?.unsynced),
      conflict: null,
      shouldSyncBackendToFirestore: false,
    };
  }

  // Filter localEntry for resume_replay (ignore completed local drafts)
  const usableLocalEntry =
    localEntry && (mode !== 'resume_replay' || localEntry.draft.completed !== true)
      ? localEntry
      : null;
  const localDraft = usableLocalEntry?.draft ?? null;
  const localHasMeaningful = hasMeaningfulDynamicDraftContent(localDraft);
  const localRev = getValidDraftRevision(localDraft);
  const localBaseRev =
    usableLocalEntry &&
    typeof usableLocalEntry.baseRevision === 'number' &&
    Number.isInteger(usableLocalEntry.baseRevision) &&
    usableLocalEntry.baseRevision >= 0
      ? usableLocalEntry.baseRevision
      : localRev;

  // If no meaningful local draft exists, use the committed cloud draft cleanly.
  if (!localDraft || !localHasMeaningful) {
    // Preserve optionOrderByField from an empty local seed if cloud has no draft yet
    const fallbackSeed = !displayableCloudDraft ? localDraft : null;
    const chosenDraft = displayableCloudDraft ?? fallbackSeed;
    const chosenRevision = displayableCloudDraft
      ? cloudRev
      : mode === 'resume_replay' && cloudRev !== undefined
        ? cloudRev
        : (localBaseRev ?? undefined);
    return {
      draft: chosenDraft,
      expectedRevision: chosenRevision,
      source: displayableCloudDraft ? cloudSource : fallbackSeed ? 'local' : 'none',
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: false,
      conflict: null,
      shouldSyncBackendToFirestore,
    };
  }

  // Meaningful local draft exists, but no displayable cloud draft exists
  if (!displayableCloudDraft) {
    if (mode === 'resume_replay' && cloudDraft?.completed === true) {
      const replayValidity = evaluateLocalReplayDraftValidity({
        localEntry: usableLocalEntry,
        cloudDraft,
      });
      if (replayValidity.status === 'stale_synced_invalidated') {
        return {
          draft: null,
          expectedRevision: cloudRev,
          source: 'none',
          committedCloudDraft: cloudDraft,
          committedCloudRevision: cloudRev,
          committedCloudSource: cloudSource,
          hasUnsyncedLocalEdits: false,
          conflict: null,
          shouldSyncBackendToFirestore,
          staleLocalReplayInvalidated: true,
        };
      }
      if (replayValidity.status === 'unsynced_conflict') {
        return {
          draft: localDraft,
          expectedRevision: localBaseRev ?? undefined,
          source: 'local',
          committedCloudDraft: cloudDraft,
          committedCloudRevision: cloudRev,
          committedCloudSource: cloudSource,
          hasUnsyncedLocalEdits: true,
          conflict: {
            latestRevision: cloudRev ?? 0,
            cloudDraft,
            message:
              'A newer completed attempt exists in cloud storage. Your unsynchronized local replay edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
          },
          shouldSyncBackendToFirestore,
          staleLocalReplayInvalidated: false,
        };
      }
    }
    return {
      draft: localDraft,
      expectedRevision: localBaseRev ?? undefined,
      source: 'local',
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: usableLocalEntry?.unsynced !== false,
      conflict: null,
      shouldSyncBackendToFirestore,
      staleLocalReplayInvalidated: false,
    };
  }

  // Both meaningful local draft AND displayable committed cloud draft exist!
  if (areDraftContentsEqual(displayableCloudDraft, localDraft)) {
    // Identical content: adopt committed cloud draft & its authoritative revision
    const mergedDraft: SavedInvestigationDraft =
      !displayableCloudDraft.optionOrderByField && localDraft.optionOrderByField
        ? { ...displayableCloudDraft, optionOrderByField: localDraft.optionOrderByField }
        : displayableCloudDraft;
    return {
      draft: mergedDraft,
      expectedRevision: cloudRev ?? localRev ?? undefined,
      source: cloudSource,
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: false,
      conflict: null,
      shouldSyncBackendToFirestore,
    };
  }

  // Content differs between local and committed cloud draft.
  // Case 1: Local entry was previously confirmed synced (NOT unsynced local edits) -> stale cache vs newer cloud.
  if (usableLocalEntry?.unsynced === false) {
    if (
      localRev !== null &&
      (cloudRev === undefined || localRev > cloudRev)
    ) {
      // Local has a strictly higher synced revision (e.g. Firestore was temporarily unavailable on resume)
      return {
        draft: localDraft,
        expectedRevision: localRev,
        source: 'local',
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: false,
        conflict: null,
        shouldSyncBackendToFirestore,
      };
    }
    // Cloud is newer or equal -> adopt cloud cleanly
    return {
      draft: displayableCloudDraft,
      expectedRevision: cloudRev,
      source: cloudSource,
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: false,
      conflict: null,
      shouldSyncBackendToFirestore,
    };
  }

  // Case 2: Local entry has unsynchronized edits (unsynced === true) or is an unmarked legacy local entry (unsynced === undefined).
  const isExplicitlyUnsynced = usableLocalEntry?.unsynced === true;

  // 2a: Cloud has an authoritative revision strictly greater than local's base revision -> CONFLICT!
  if (
    cloudRev !== undefined &&
    (localBaseRev === null || cloudRev > localBaseRev)
  ) {
    // If local was NOT explicitly unsynced AND has an older revision (stale unmarked local cache from another session),
    // check timestamps: only treat unmarked local entry as unsynced edits if it was explicitly marked unsynced OR
    // has a newer timestamp than cloud (edited offline). Wait: if unmarked local has an older revision AND older timestamp,
    // it's just a stale browser cache from before another device saved!
    const localTs = parseUpdatedAtMs(localDraft);
    const cloudTs = parseUpdatedAtMs(displayableCloudDraft);
    const unmarkedStaleCache =
      !isExplicitlyUnsynced &&
      localBaseRev !== null &&
      cloudRev > localBaseRev &&
      Number.isFinite(localTs) &&
      Number.isFinite(cloudTs) &&
      cloudTs >= localTs;

    if (unmarkedStaleCache) {
      return {
        draft: displayableCloudDraft,
        expectedRevision: cloudRev,
        source: cloudSource,
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: false,
        conflict: null,
        shouldSyncBackendToFirestore,
      };
    }

    // Preserve unsynced local edits AND NEVER advance expectedRevision to cloudRev!
    return {
      draft: localDraft,
      expectedRevision: localBaseRev ?? undefined,
      source: 'local',
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: true,
      conflict: {
        latestRevision: cloudRev,
        cloudDraft: displayableCloudDraft,
        message:
          'A newer draft version was saved in cloud storage. Your unsynchronized local edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
      },
      shouldSyncBackendToFirestore,
    };
  }

  // 2b: Cloud has NOT advanced past localBaseRev (localBaseRev >= cloudRev).
  if (cloudRev !== undefined && localBaseRev !== null && localBaseRev >= cloudRev) {
    if (isExplicitlyUnsynced) {
      return {
        draft: localDraft,
        expectedRevision: localBaseRev,
        source: 'local',
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: true,
        conflict: null,
        shouldSyncBackendToFirestore,
      };
    }
    const localTs = parseUpdatedAtMs(localDraft);
    const cloudTs = parseUpdatedAtMs(displayableCloudDraft);
    if (Number.isFinite(localTs) && (!Number.isFinite(cloudTs) || localTs > cloudTs)) {
      return {
        draft: localDraft,
        expectedRevision: localBaseRev,
        source: 'local',
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: true,
        conflict: null,
        shouldSyncBackendToFirestore,
      };
    }
    return {
      draft: displayableCloudDraft,
      expectedRevision: cloudRev,
      source: cloudSource,
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: false,
      conflict: null,
      shouldSyncBackendToFirestore,
    };
  }

  // 2c: Both cloud and local are legacy drafts without revisions -> fall back to timestamps.
  const localTs = parseUpdatedAtMs(localDraft);
  const cloudTs = parseUpdatedAtMs(displayableCloudDraft);
  if (Number.isFinite(cloudTs) && (!Number.isFinite(localTs) || cloudTs > localTs)) {
    if (isExplicitlyUnsynced) {
      return {
        draft: localDraft,
        expectedRevision: localBaseRev ?? undefined,
        source: 'local',
        committedCloudDraft: cloudDraft,
        committedCloudRevision: cloudRev,
        committedCloudSource: cloudSource,
        hasUnsyncedLocalEdits: true,
        conflict: {
          latestRevision: cloudRev ?? 0,
          cloudDraft: displayableCloudDraft,
          message:
            'A newer draft version was found in cloud storage. Your unsynchronized local edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
        },
        shouldSyncBackendToFirestore,
      };
    }
    return {
      draft: displayableCloudDraft,
      expectedRevision: undefined,
      source: cloudSource,
      committedCloudDraft: cloudDraft,
      committedCloudRevision: undefined,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: false,
      conflict: null,
      shouldSyncBackendToFirestore,
    };
  }

  return {
    draft: localDraft,
    expectedRevision: localBaseRev ?? undefined,
    source: 'local',
    committedCloudDraft: cloudDraft,
    committedCloudRevision: cloudRev,
    committedCloudSource: cloudSource,
    hasUnsyncedLocalEdits: isExplicitlyUnsynced || true,
    conflict: null,
    shouldSyncBackendToFirestore,
  };
}
