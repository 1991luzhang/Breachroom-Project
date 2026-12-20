import type { SavedInvestigationDraft } from '../types/game';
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
    // In resume_replay, cloud might still hold a completed draft with a higher revision than localBaseRev
    if (
      mode === 'resume_replay' &&
      cloudDraft &&
      cloudRev !== undefined &&
      (localBaseRev === null || cloudRev > localBaseRev) &&
      usableLocalEntry?.unsynced !== false
    ) {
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
          cloudDraft,
          message:
            'A newer draft version exists in cloud storage. Your unsynchronized local edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
        },
        shouldSyncBackendToFirestore,
      };
    }
    return {
      draft: localDraft,
      expectedRevision: localBaseRev ?? (mode === 'resume_replay' ? cloudRev : undefined),
      source: 'local',
      committedCloudDraft: cloudDraft,
      committedCloudRevision: cloudRev,
      committedCloudSource: cloudSource,
      hasUnsyncedLocalEdits: usableLocalEntry?.unsynced !== false,
      conflict: null,
      shouldSyncBackendToFirestore,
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
