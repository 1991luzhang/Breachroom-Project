import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Lock,
  RotateCcw,
} from 'lucide-react';
import {
  createEmptyAcademyProgress,
  type AcademyChallengeProgress,
  type AcademyChallengePublic,
  type AcademyChallengeSummary,
  type AcademyInvestigationField,
  type AcademySolutionBreakdown,
  type AcademySubmitResponse,
} from '../../shared/academy';
import {
  isAcademyChallengeGuestLocked,
  LOCKED_CTA_BUTTON_CLASS,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import { useAiAssistantActionsOptional } from '../contexts/AiAssistantContext';
import { useAuth } from '../contexts/AuthContext';
import type {
  CloudSyncStatus,
  TutorCitationTarget,
  TutorQuotaSummary,
  TutorSelectedEvidence,
} from '../types/game';
import {
  isUidStorageWriteAllowed,
  registerPendingSyncWarningProvider,
  subscribeAccountSignOut,
} from '../utils/accountSessionCleanup';
import { fetchAccountEntitlements } from '../utils/dynamicChallenges';
import {
  fetchAcademyChallenge,
  revealAcademyHint,
  revealAcademySolution,
  submitAcademyAttempt,
} from '../utils/academyClient';
import {
  applyAcademyHintReveal,
  applyAcademySolutionReveal,
  applyAcademySubmissionResult,
  hasMeaningfulDraftContent,
} from '../utils/academyStorage';
import {
  resolveChallengeOptionOrders,
  sanitizeSelectionAnswers,
} from '../utils/academyOptionOrder';
import { generateIdempotencyKey } from '../utils/fetchWithTimeout';
import {
  resolveSaveProgressState,
  type PersistenceSaveResult,
  type SaveProgressState,
} from '../utils/saveStatus';
import { soundFX } from '../utils/sound';
import { buildAcademyTutorThreadKey } from '../utils/tutorStorage';
import { useIsolatedPaneScroll } from '../utils/useIsolatedPaneScroll';
import {
  buildAcademySolutionAnalysis,
  replaceRawEvidenceIds,
  SolutionAndAnalysisSection,
  type OptionExplanationGroup,
} from './SolutionAndAnalysisSection';
import {
  ChallengeBriefingAndObjective,
  ChallengeWorkspaceHeader,
  EvaluationFeedbackSection,
  FloatingWorkspaceActions,
  InvestigationNotebookSection,
  InvestigationTaskField,
  InvestigationTasksSection,
  LoadingStateCard,
  StatusBanner,
  SubmissionControlsSection,
  WorkspaceEvidenceTopologySection,
  type ChallengeHeaderMetaItem,
  type EvidenceTopologyView,
} from './workspace';

const AskGeminiPanel = lazy(() =>
  import('./AskGeminiPanel').then((m) => ({ default: m.AskGeminiPanel }))
);

interface AcademyChallengeWorkspaceProps {
  challengeSummary: AcademyChallengeSummary;
  progress: AcademyChallengeProgress | undefined;
  nextChallengeSummary: AcademyChallengeSummary | null;
  muted?: boolean;
  onToggleMute?: () => void;
  cloudSyncStatus: CloudSyncStatus;
  cloudSyncError: string | null;
  onRetryCloudSync: () => void;
  onUpdateProgress: (
    next: AcademyChallengeProgress
  ) => PersistenceSaveResult | Promise<PersistenceSaveResult> | void;
  onBackToHub: () => void;
  onBackHome?: () => void;
  onOpenChallenge: (challengeId: string) => void;
  onRequestSignIn: () => void;
}

const DRAFT_SYNC_DEBOUNCE_MS = 1200;

const ACADEMY_FIELD_STATUS_LABELS = {
  correct: 'Correct',
  partial: 'Partially Correct',
  incorrect: 'Incorrect',
  missing: 'Incorrect',
} as const;

function hasAnySelectionValue(answers: Record<string, string | string[]>): boolean {
  return Object.values(answers).some((val) =>
    Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
  );
}

function formatSelectionLabels(
  field: AcademyInvestigationField,
  value: string | string[] | undefined
): string {
  const labelById = new Map(field.options.map((opt) => [opt.id, opt.label]));
  if (Array.isArray(value)) {
    return value
      .map((id) => labelById.get(id) ?? id)
      .filter((label) => label.trim().length > 0)
      .join('; ');
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    return labelById.get(value) ?? value;
  }
  return '';
}

export function AcademyChallengeWorkspace({
  challengeSummary,
  progress,
  nextChallengeSummary,
  cloudSyncStatus,
  cloudSyncError,
  onRetryCloudSync,
  onUpdateProgress,
  onBackToHub,
  onBackHome,
  onOpenChallenge,
  onRequestSignIn,
}: AcademyChallengeWorkspaceProps) {
  const assistantActions = useAiAssistantActionsOptional();
  const isGlobalHostActive = assistantActions.isGlobalHostActive;
  const { user, getFreshToken } = useAuth();
  const scopeUid = user?.uid ?? null;
  const isGuestRestricted = isAcademyChallengeGuestLocked(
    Boolean(user),
    challengeSummary.orderInTopic
  );
  const [tutorQuota, setTutorQuota] = useState<TutorQuotaSummary | null>(null);
  const leftPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const rightPaneScrollRef = useIsolatedPaneScroll<HTMLFormElement>(1024);

  const currentProgress: AcademyChallengeProgress = useMemo(
    () =>
      progress ??
      createEmptyAcademyProgress(challengeSummary.challengeId, challengeSummary.topicSlug),
    [progress, challengeSummary.challengeId, challengeSummary.topicSlug]
  );

  const [challenge, setChallenge] = useState<AcademyChallengePublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [answers, setAnswers] = useState<Record<string, string | string[]>>(
    () => currentProgress.draft.answers ?? {}
  );
  const [notes, setNotes] = useState(() => currentProgress.draft.notes ?? '');
  const [bookmarkedEvidenceIds, setBookmarkedEvidenceIds] = useState<string[]>(
    () => currentProgress.draft.bookmarkedEvidenceIds ?? []
  );
  const [markedLines, setMarkedLines] = useState<Record<string, number[]>>(
    () => currentProgress.draft.markedLines ?? {}
  );
  const [savedOptionOrderByField, setSavedOptionOrderByField] = useState<
    Record<string, string[]> | undefined
  >(() => currentProgress.draft.optionOrderByField);

  const resolvedOptionOrders = useMemo(
    () =>
      challenge
        ? resolveChallengeOptionOrders(
            challenge.investigationFields,
            savedOptionOrderByField,
            scopeUid,
            challenge.challengeId
          )
        : null,
    [challenge, savedOptionOrderByField, scopeUid]
  );

  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [evidenceView, setEvidenceView] = useState<EvidenceTopologyView>('evidence');
  const [draftSyncState, setDraftSyncState] = useState<SaveProgressState>('idle');
  const [saveButtonState, setSaveButtonState] = useState<SaveProgressState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const [revealingHint, setRevealingHint] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<AcademySubmitResponse | null>(null);
  const [modifiedAfterEvalIds, setModifiedAfterEvalIds] = useState<string[]>([]);
  const [unlockedSolution, setUnlockedSolution] = useState<AcademySolutionBreakdown | null>(null);
  const [confirmRevealSolution, setConfirmRevealSolution] = useState(false);
  const [revealingSolution, setRevealingSolution] = useState(false);
  const [practiceMode, setPracticeMode] = useState(false);
  const [isReviewMode, setIsReviewMode] = useState<boolean>(() => {
    const initReplay = Boolean(
      currentProgress.draft.practiceMode &&
        (currentProgress.completed || currentProgress.solutionViewed)
    );
    return !initReplay && Boolean(currentProgress.completed || currentProgress.solutionViewed);
  });
  const [practiceRevealedHintIndexes, setPracticeRevealedHintIndexes] = useState<number[]>([]);
  const [practiceRevealedHints, setPracticeRevealedHints] = useState<string[]>([]);

  const [showTutor, setShowTutor] = useState(false);
  const [hasOpenedTutor, setHasOpenedTutor] = useState(false);
  const [tutorSelectedEvidence, setTutorSelectedEvidence] =
    useState<TutorSelectedEvidence | null>(null);
  const [evidenceFocusTarget, setEvidenceFocusTarget] = useState<{
    artifactId: string;
    lineNumber?: number;
    nonce: number;
  } | null>(null);

  const evidenceSectionRef = useRef<HTMLDivElement | null>(null);
  const resultsRef = useRef<HTMLElement | null>(null);
  const solutionSectionRef = useRef<HTMLDivElement | null>(null);
  const draftFlushTimerRef = useRef<number | null>(null);

  // Synchronous refs eliminate stale closure reads, draft-flush overwrites, and cross-challenge async races
  const activeChallengeIdRef = useRef<string>(challengeSummary.challengeId);
  activeChallengeIdRef.current = challengeSummary.challengeId;
  const currentProgressRef = useRef<AcademyChallengeProgress>(currentProgress);
  currentProgressRef.current = currentProgress;
  const onUpdateProgressRef = useRef(onUpdateProgress);
  onUpdateProgressRef.current = onUpdateProgress;
  const answersRef = useRef<Record<string, string | string[]>>(answers);
  const optionOrderByFieldRef = useRef<Record<string, string[]> | undefined>(
    savedOptionOrderByField
  );
  optionOrderByFieldRef.current =
    resolvedOptionOrders?.optionOrderByField ?? savedOptionOrderByField;
  const practiceModeRef = useRef(false);
  practiceModeRef.current = practiceMode;
  const practiceRevealedHintIndexesRef = useRef<number[]>([]);
  practiceRevealedHintIndexesRef.current = practiceRevealedHintIndexes;
  const skipNextDraftDebounceRef = useRef(false);
  const hasLocalEditsRef = useRef(false);
  const hasPendingDraftRef = useRef(false);
  const lastHydratedDraftUpdatedAtRef = useRef<string>(currentProgress.draft.updatedAt ?? '');
  const submittingRef = useRef(false);
  const revealingHintRef = useRef(false);
  const revealingSolutionRef = useRef(false);
  const submitOpIdRef = useRef(0);
  const hintOpIdRef = useRef(0);
  const solutionOpIdRef = useRef(0);
  const saveSeqRef = useRef(0);
  const authEpochRef = useRef(0);
  const prevScopeUidRef = useRef<string | null>(scopeUid);
  if (prevScopeUidRef.current !== scopeUid) {
    prevScopeUidRef.current = scopeUid;
    authEpochRef.current += 1;
    saveSeqRef.current += 1;
  }
  const requiresCloudRef = useRef(Boolean(user));
  requiresCloudRef.current = Boolean(user);
  const isMountedRef = useRef(true);

  useEffect(() => {
    if (isGlobalHostActive || !showTutor) return;
    setHasOpenedTutor(true);
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = user && user.emailVerified ? await getFreshToken().catch(() => null) : null;
        if (cancelled) return;
        const ent = await fetchAccountEntitlements(token, controller.signal);
        if (!cancelled && ent?.tutorQuota) {
          setTutorQuota(ent.tutorQuota);
        }
      } catch {
        // Non-blocking: Academy gameplay and tutor remain usable even if entitlement prefetch fails.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [showTutor, user, getFreshToken]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      submitOpIdRef.current += 1;
      hintOpIdRef.current += 1;
      solutionOpIdRef.current += 1;
      submittingRef.current = false;
      revealingHintRef.current = false;
      revealingSolutionRef.current = false;
    };
  }, []);

  const cancelPendingDraftFlush = useCallback(() => {
    if (draftFlushTimerRef.current !== null) {
      window.clearTimeout(draftFlushTimerRef.current);
      draftFlushTimerRef.current = null;
    }
  }, []);

  // Sync local editor state when challenge changes
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    const controller = new AbortController();
    cancelPendingDraftFlush();
    submitOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    solutionOpIdRef.current += 1;
    const loadSolutionOpId = solutionOpIdRef.current;
    submittingRef.current = false;
    revealingHintRef.current = false;
    revealingSolutionRef.current = false;
    setSubmitting(false);
    setRevealingHint(false);
    setRevealingSolution(false);
    setLoading(true);
    setLoadError(null);
    setEvaluation(null);
    setModifiedAfterEvalIds([]);
    setUnlockedSolution(null);
    setConfirmRevealSolution(false);
    setHintError(null);
    setSubmitError(null);
    practiceModeRef.current = false;
    setPracticeMode(false);
    practiceRevealedHintIndexesRef.current = [];
    setPracticeRevealedHintIndexes([]);
    setPracticeRevealedHints([]);
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
    setEvidenceView('evidence');
    saveSeqRef.current += 1;
    setDraftSyncState('idle');
    setSaveButtonState('idle');
    setSaveError(null);

    const latestProg =
      progress ??
      createEmptyAcademyProgress(challengeSummary.challengeId, challengeSummary.topicSlug);
    const restoredPracticeMode = Boolean(
      latestProg.draft.practiceMode && (latestProg.completed || latestProg.solutionViewed)
    );
    practiceModeRef.current = restoredPracticeMode;
    setPracticeMode(restoredPracticeMode);
    setIsReviewMode(
      !restoredPracticeMode && Boolean(latestProg.completed || latestProg.solutionViewed)
    );

    hasLocalEditsRef.current = false;
    hasPendingDraftRef.current = false;
    lastHydratedDraftUpdatedAtRef.current = latestProg.draft.updatedAt ?? '';
    setSavedOptionOrderByField(latestProg.draft.optionOrderByField);

    const initialAnswers = latestProg.draft.answers ?? {};
    answersRef.current = initialAnswers;
    setAnswers(initialAnswers);
    setNotes(latestProg.draft.notes ?? '');
    setBookmarkedEvidenceIds(latestProg.draft.bookmarkedEvidenceIds ?? []);
    setMarkedLines(latestProg.draft.markedLines ?? {});

    if (isGuestRestricted) {
      setChallenge(null);
      setLoading(false);
      return () => {
        controller.abort();
      };
    }

    void (async () => {
      try {
        const token = user ? await getFreshToken().catch(() => null) : null;
        if (controller.signal.aborted) return;
        const data = await fetchAcademyChallenge(
          challengeSummary.challengeId,
          controller.signal,
          token
        );
        if (controller.signal.aborted) return;
        const freshProg = currentProgressRef.current;
        const sanitizedDraft = sanitizeSelectionAnswers(
          data.investigationFields,
          freshProg.draft.answers
        );
        const restoredAnswers =
          !hasAnySelectionValue(sanitizedDraft) &&
          !restoredPracticeMode &&
          !freshProg.completed &&
          freshProg.latestAttempt?.answers
            ? sanitizeSelectionAnswers(data.investigationFields, freshProg.latestAttempt.answers)
            : sanitizedDraft;

        skipNextDraftDebounceRef.current = true;
        answersRef.current = restoredAnswers;
        setAnswers(restoredAnswers);
        setSavedOptionOrderByField(freshProg.draft.optionOrderByField);
        setChallenge(data);
        setActiveArtifactId(data.evidence[0]?.id ?? null);
        setLoading(false);

        if (!restoredPracticeMode && (freshProg.completed || freshProg.solutionViewed)) {
          void revealAcademySolution(challengeSummary.challengeId, controller.signal, token)
            .then((solRes) => {
              if (!controller.signal.aborted && solutionOpIdRef.current === loadSolutionOpId) {
                setUnlockedSolution(solRes.solutionBreakdown);
              }
            })
            .catch(() => {});
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load challenge artifacts.');
        setLoading(false);
      }
    })();

    return () => {
      controller.abort();
    };
  }, [challengeSummary.challengeId, challengeSummary.orderInTopic, isGuestRestricted, scopeUid]);

  // Hydrate remote/account progress (e.g., after login sync) if the player has not edited locally yet
  useEffect(() => {
    if (!challenge || !progress) return;
    if (progress.challengeId !== challenge.challengeId) return;
    if (hasLocalEditsRef.current || practiceModeRef.current || submittingRef.current) return;

    const incomingUpdatedAt = progress.draft.updatedAt ?? '';
    const hasIncomingOrder = Boolean(
      progress.draft.optionOrderByField &&
        Object.keys(progress.draft.optionOrderByField).length > 0
    );
    if (
      incomingUpdatedAt === lastHydratedDraftUpdatedAtRef.current &&
      (!hasIncomingOrder || savedOptionOrderByField)
    ) {
      return;
    }

    lastHydratedDraftUpdatedAtRef.current = incomingUpdatedAt;
    const sanitizedDraft = sanitizeSelectionAnswers(
      challenge.investigationFields,
      progress.draft.answers
    );
    const hydratedAnswers =
      !hasAnySelectionValue(sanitizedDraft) &&
      !progress.completed &&
      progress.latestAttempt?.answers
        ? sanitizeSelectionAnswers(challenge.investigationFields, progress.latestAttempt.answers)
        : sanitizedDraft;

    skipNextDraftDebounceRef.current = true;
    answersRef.current = hydratedAnswers;
    setAnswers(hydratedAnswers);
    setNotes(progress.draft.notes ?? '');
    setBookmarkedEvidenceIds(progress.draft.bookmarkedEvidenceIds ?? []);
    setMarkedLines(progress.draft.markedLines ?? {});
    if (hasIncomingOrder) {
      setSavedOptionOrderByField(progress.draft.optionOrderByField);
    }
  }, [challenge, progress, scopeUid, savedOptionOrderByField]);

  const flushDraftUpdate = useCallback(
    (
      nextAnswers: Record<string, string | string[]>,
      nextNotes: string,
      nextBookmarks: string[],
      nextMarkedLines: Record<string, number[]>,
      explicitPracticeSave = false,
      nextOptionOrderByField?: Record<string, string[]>
    ) => {
      const latestProgress = currentProgressRef.current;
      if (latestProgress.challengeId !== activeChallengeIdRef.current) return;
      hasPendingDraftRef.current = false;
      const now = new Date().toISOString();
      const effectiveOptionOrder =
        nextOptionOrderByField ??
        optionOrderByFieldRef.current ??
        latestProgress.draft.optionOrderByField;
      const baseDraft = {
        answers: nextAnswers,
        notes: nextNotes,
        bookmarkedEvidenceIds: nextBookmarks,
        markedLines: nextMarkedLines,
        updatedAt: now,
        ...(effectiveOptionOrder && Object.keys(effectiveOptionOrder).length > 0
          ? { optionOrderByField: effectiveOptionOrder }
          : {}),
      };
      const hasDraft = hasMeaningfulDraftContent(baseDraft);
      const keepPracticeDraft =
        practiceModeRef.current && (explicitPracticeSave || hasDraft);
      const nextDraft = keepPracticeDraft
        ? { ...baseDraft, practiceMode: true }
        : baseDraft;
      const nextStatus = latestProgress.completed
        ? 'completed'
        : hasDraft ||
            latestProgress.bestScorePercent > 0 ||
            Boolean(latestProgress.latestAttempt) ||
            latestProgress.revealedHintIndexes.length > 0
          ? 'in_progress'
          : 'not_started';

      const updated: AcademyChallengeProgress = {
        ...latestProgress,
        status: nextStatus,
        draft: nextDraft,
        lastPlayedAt: now,
        updatedAt: now,
      };
      currentProgressRef.current = updated;
      const seq = ++saveSeqRef.current;
      const expectedChallengeId = activeChallengeIdRef.current;
      const expectedEpoch = authEpochRef.current;
      const requiresCloud = requiresCloudRef.current;
      const applySaveOutcome = (res: PersistenceSaveResult) => {
        if (
          res.stale ||
          !isMountedRef.current ||
          saveSeqRef.current !== seq ||
          authEpochRef.current !== expectedEpoch ||
          activeChallengeIdRef.current !== expectedChallengeId
        ) {
          return;
        }
        const nextState = resolveSaveProgressState({
          requiresCloud,
          localOk: res.localOk,
          cloudOk: res.cloudOk,
        });
        if (nextState === 'saved') {
          hasPendingDraftRef.current = false;
          setSaveError(null);
        } else {
          hasPendingDraftRef.current = true;
          setSaveError(
            res.error ||
              (nextState === 'saved_local_pending_cloud'
                ? 'Saved locally — cloud sync pending.'
                : 'Unable to save progress. Please retry.')
          );
        }
        setDraftSyncState(nextState);
        if (explicitPracticeSave) {
          setSaveButtonState(nextState);
        }
      };

      if (isMountedRef.current) {
        setDraftSyncState('saving');
        setSaveError(null);
        if (explicitPracticeSave) {
          setSaveButtonState('saving');
        }
      }

      const rawResult = onUpdateProgressRef.current(updated);
      if (rawResult && typeof (rawResult as Promise<PersistenceSaveResult>).then === 'function') {
        void (rawResult as Promise<PersistenceSaveResult>)
          .then((res) => applySaveOutcome(res))
          .catch((err) =>
            applySaveOutcome({
              localOk: false,
              cloudOk: false,
              error: err instanceof Error ? err.message : 'Unable to save progress.',
            })
          );
      } else if (rawResult && typeof rawResult === 'object') {
        applySaveOutcome(rawResult as PersistenceSaveResult);
      } else {
        applySaveOutcome({
          localOk: false,
          cloudOk: false,
          error: 'Save confirmation was not received. Please retry.',
        });
      }
    },
    []
  );

  const handleSaveProgress = useCallback(() => {
    if (!challenge || submittingRef.current || revealingSolutionRef.current) return;
    cancelPendingDraftFlush();
    soundFX.click();
    const snap = draftSnapshotRef.current;
    flushDraftUpdate(
      { ...answersRef.current },
      snap.notes,
      snap.bookmarkedEvidenceIds,
      snap.markedLines,
      true,
      optionOrderByFieldRef.current
    );
  }, [challenge, cancelPendingDraftFlush, flushDraftUpdate]);

  // Debounced draft persistence
  const draftSnapshotRef = useRef({ answers, notes, bookmarkedEvidenceIds, markedLines });
  draftSnapshotRef.current = { answers, notes, bookmarkedEvidenceIds, markedLines };
  const initialMountRef = useRef(true);
  const suppressUnmountFlushRef = useRef(false);
  const currentUidRef = useRef<string | null>(user?.uid ?? null);
  currentUidRef.current = user?.uid ?? null;

  useEffect(() => {
    return subscribeAccountSignOut((event) => {
      if (event.outgoingUid && currentUidRef.current && event.outgoingUid !== currentUidRef.current) {
        return;
      }
      suppressUnmountFlushRef.current = true;
      hasPendingDraftRef.current = false;
      cancelPendingDraftFlush();
    });
  }, [cancelPendingDraftFlush]);

  useEffect(() => {
    const uid = user?.uid ?? null;
    if (!uid) return;
    return registerPendingSyncWarningProvider('academy-workspace', () => {
      if (
        draftSyncState === 'saved_local_pending_cloud' ||
        draftSyncState === 'failed' ||
        saveButtonState === 'saved_local_pending_cloud' ||
        saveButtonState === 'failed'
      ) {
        return {
          source: 'academy',
          detail: 'Your latest Training Academy changes have not finished saving to your cloud account.',
          failed: true,
        };
      }
      if (draftSyncState === 'saving' || saveButtonState === 'saving' || hasPendingDraftRef.current) {
        return {
          source: 'academy',
          detail: 'Training Academy changes are currently saving to your cloud account.',
          failed: false,
        };
      }
      return null;
    });
  }, [draftSyncState, saveButtonState, user?.uid]);

  const flushPendingDraftNow = useCallback(() => {
    if (suppressUnmountFlushRef.current || !isUidStorageWriteAllowed(currentUidRef.current)) return;
    if (!hasPendingDraftRef.current) return;
    cancelPendingDraftFlush();
    const snap = draftSnapshotRef.current;
    flushDraftUpdate(
      { ...answersRef.current },
      snap.notes,
      snap.bookmarkedEvidenceIds,
      snap.markedLines,
      false,
      optionOrderByFieldRef.current
    );
  }, [cancelPendingDraftFlush, flushDraftUpdate]);

  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    if (skipNextDraftDebounceRef.current) {
      skipNextDraftDebounceRef.current = false;
      return;
    }
    if (!challenge) return;
    cancelPendingDraftFlush();
    hasPendingDraftRef.current = true;
    setDraftSyncState('saving');
    draftFlushTimerRef.current = window.setTimeout(() => {
      draftFlushTimerRef.current = null;
      const snap = draftSnapshotRef.current;
      flushDraftUpdate(
        { ...answersRef.current },
        snap.notes,
        snap.bookmarkedEvidenceIds,
        snap.markedLines,
        false,
        optionOrderByFieldRef.current
      );
    }, DRAFT_SYNC_DEBOUNCE_MS);

    return () => {
      cancelPendingDraftFlush();
    };
  }, [answers, notes, bookmarkedEvidenceIds, markedLines, challenge?.challengeId, cancelPendingDraftFlush, flushDraftUpdate]);

  useEffect(() => {
    const handlePageHide = () => {
      flushPendingDraftNow();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushPendingDraftNow();
      }
    };
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPendingDraftNow();
    };
  }, [flushPendingDraftNow, challengeSummary.challengeId]);

  useEffect(() => {
    initialMountRef.current = true;
  }, [challengeSummary.challengeId]);

  const markFieldModified = (fieldId: string) => {
    setModifiedAfterEvalIds((prev) => (prev.includes(fieldId) ? prev : [...prev, fieldId]));
  };

  const handleFieldChange = (fieldId: string, value: string | string[]) => {
    hasLocalEditsRef.current = true;
    hasPendingDraftRef.current = true;
    const next = { ...answersRef.current, [fieldId]: value };
    answersRef.current = next;
    setAnswers(next);
    setSaveButtonState('idle');
    markFieldModified(fieldId);
    if (submitError) setSubmitError(null);
  };

  const handleToggleMultiSelect = (fieldId: string, optionId: string) => {
    hasLocalEditsRef.current = true;
    hasPendingDraftRef.current = true;
    const existing = Array.isArray(answersRef.current[fieldId])
      ? (answersRef.current[fieldId] as string[])
      : [];
    const exists = existing.includes(optionId);
    const nextArr = exists ? existing.filter((id) => id !== optionId) : [...existing, optionId];
    const next = { ...answersRef.current, [fieldId]: nextArr };
    answersRef.current = next;
    setAnswers(next);
    setSaveButtonState('idle');
    markFieldModified(fieldId);
    if (submitError) setSubmitError(null);
  };

  const handleToggleBookmark = (artifactId: string) => {
    hasLocalEditsRef.current = true;
    hasPendingDraftRef.current = true;
    soundFX.click();
    setSaveButtonState('idle');
    setBookmarkedEvidenceIds((prev) =>
      prev.includes(artifactId) ? prev.filter((id) => id !== artifactId) : [...prev, artifactId]
    );
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
    hasLocalEditsRef.current = true;
    hasPendingDraftRef.current = true;
    soundFX.click();
    setSaveButtonState('idle');
    setMarkedLines((prev) => {
      const existing = prev[artifactId] ?? [];
      const nextLines = existing.includes(lineNumber)
        ? existing.filter((l) => l !== lineNumber)
        : [...existing, lineNumber].sort((a, b) => a - b);
      return { ...prev, [artifactId]: nextLines };
    });
  };

  const handleRevealNextHint = async () => {
    if (!challenge || revealingHintRef.current || revealingHint) return;
    const targetChallengeId = challenge.challengeId;
    const isReplayAtClick = practiceModeRef.current;
    const revealedIndexes = isReplayAtClick
      ? practiceRevealedHintIndexesRef.current
      : currentProgressRef.current.revealedHintIndexes;
    const nextIndex = [0, 1, 2].find((idx) => !revealedIndexes.includes(idx));
    if (nextIndex === undefined) return;

    const opId = ++hintOpIdRef.current;
    const isCurrentHintOp = () =>
      isMountedRef.current &&
      hintOpIdRef.current === opId &&
      activeChallengeIdRef.current === targetChallengeId;

    soundFX.click();
    revealingHintRef.current = true;
    setRevealingHint(true);
    setHintError(null);
    try {
      const token = user ? await getFreshToken().catch(() => null) : null;
      const res = await revealAcademyHint(targetChallengeId, nextIndex, undefined, token);
      if (!isCurrentHintOp()) return;
      soundFX.hint();
      if (practiceModeRef.current) {
        const pairMap = new Map<number, string>();
        practiceRevealedHintIndexesRef.current.forEach((idx, i) => {
          const text = practiceRevealedHints[i];
          if (text) pairMap.set(idx, text);
        });
        pairMap.set(res.hintIndex, res.hintText);
        const sortedIndexes = Array.from(pairMap.keys()).sort((a, b) => a - b);
        const sortedTexts = sortedIndexes.map((idx) => pairMap.get(idx) ?? '');
        practiceRevealedHintIndexesRef.current = sortedIndexes;
        setPracticeRevealedHintIndexes(sortedIndexes);
        setPracticeRevealedHints(sortedTexts);
      }
      const updated = applyAcademyHintReveal(
        currentProgressRef.current,
        challenge.challengeId,
        challenge.topicSlug,
        res.hintIndex,
        res.hintText
      );
      currentProgressRef.current = updated;
      onUpdateProgress(updated);
    } catch (err) {
      if (!isCurrentHintOp()) return;
      soundFX.error();
      setHintError(err instanceof Error ? err.message : 'Unable to reveal hint.');
    } finally {
      if (isCurrentHintOp()) {
        revealingHintRef.current = false;
        setRevealingHint(false);
      }
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!challenge || submittingRef.current || submitting) return;

    const targetChallengeId = challenge.challengeId;
    const isReplayAtSubmit = practiceModeRef.current;
    const submittedAnswers = { ...answersRef.current };
    const snap = draftSnapshotRef.current;
    const opId = ++submitOpIdRef.current;
    const isCurrentSubmitOp = () =>
      isMountedRef.current &&
      submitOpIdRef.current === opId &&
      activeChallengeIdRef.current === targetChallengeId;

    // Cancel any pending debounced draft flush so stale pre-submit progress can never overwrite completion
    cancelPendingDraftFlush();
    hasPendingDraftRef.current = false;
    soundFX.click();
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const token = user ? await getFreshToken().catch(() => null) : null;
      const result = await submitAcademyAttempt(targetChallengeId, submittedAnswers, {
        alreadyUnlockedSolution: Boolean(
          unlockedSolution || (!isReplayAtSubmit && currentProgressRef.current.solutionViewed)
        ),
        idempotencyKey: generateIdempotencyKey('acad'),
        token,
      });
      if (!isCurrentSubmitOp()) return;

      setEvaluation(result);
      setModifiedAfterEvalIds([]);
      if (result.solutionBreakdown) {
        setUnlockedSolution(result.solutionBreakdown);
      }
      if (result.correct) {
        soundFX.unlock();
        practiceModeRef.current = false;
        setPracticeMode(false);
      } else {
        soundFX.error();
      }

      const persistedOrder = optionOrderByFieldRef.current;
      const updated = applyAcademySubmissionResult(
        {
          ...currentProgressRef.current,
          draft: {
            answers: submittedAnswers,
            notes: snap.notes,
            bookmarkedEvidenceIds: snap.bookmarkedEvidenceIds,
            markedLines: snap.markedLines,
            updatedAt: new Date().toISOString(),
            ...(persistedOrder && Object.keys(persistedOrder).length > 0
              ? { optionOrderByField: persistedOrder }
              : {}),
          },
        },
        challenge.challengeId,
        challenge.topicSlug,
        submittedAnswers,
        result,
        {
          practiceMode: isReplayAtSubmit,
          optionOrderByField: persistedOrder,
        }
      );
      currentProgressRef.current = updated;
      const submitSeq = ++saveSeqRef.current;
      const submitEpoch = authEpochRef.current;
      const submitRequiresCloud = requiresCloudRef.current;
      const applySubmitSave = (res: PersistenceSaveResult) => {
        if (
          res.stale ||
          !isMountedRef.current ||
          saveSeqRef.current !== submitSeq ||
          authEpochRef.current !== submitEpoch ||
          activeChallengeIdRef.current !== targetChallengeId
        ) {
          return;
        }
        const nextState = resolveSaveProgressState({
          requiresCloud: submitRequiresCloud,
          localOk: res.localOk,
          cloudOk: res.cloudOk,
        });
        setDraftSyncState(nextState);
        setSaveError(nextState === 'saved' ? null : res.error || null);
      };
      const rawSubmitSave = onUpdateProgress(updated);
      if (rawSubmitSave && typeof (rawSubmitSave as Promise<PersistenceSaveResult>).then === 'function') {
        void (rawSubmitSave as Promise<PersistenceSaveResult>)
          .then(applySubmitSave)
          .catch((err) =>
            applySubmitSave({
              localOk: false,
              cloudOk: false,
              error: err instanceof Error ? err.message : 'Unable to save submission progress.',
            })
          );
      } else if (rawSubmitSave && typeof rawSubmitSave === 'object') {
        applySubmitSave(rawSubmitSave as PersistenceSaveResult);
      } else {
        applySubmitSave({
          localOk: false,
          cloudOk: false,
          error: 'Save confirmation was not received. Please retry.',
        });
      }

      window.setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 100);
    } catch (err) {
      if (!isCurrentSubmitOp()) return;
      soundFX.error();
      const msg = err instanceof Error ? err.message : 'Unable to grade submission.';
      setSubmitError(`${msg} Your answers were preserved so you can retry anytime.`);
    } finally {
      if (isCurrentSubmitOp()) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleConfirmViewSolution = async () => {
    if (!challenge || revealingSolutionRef.current || revealingSolution) return;
    const targetChallengeId = challenge.challengeId;
    const opId = ++solutionOpIdRef.current;
    const isCurrentSolutionOp = () =>
      isMountedRef.current &&
      solutionOpIdRef.current === opId &&
      activeChallengeIdRef.current === targetChallengeId;

    cancelPendingDraftFlush();
    hasPendingDraftRef.current = false;
    const snap = draftSnapshotRef.current;
    const snapshotAnswers = { ...answersRef.current };
    const persistedOrder = optionOrderByFieldRef.current;
    soundFX.click();
    revealingSolutionRef.current = true;
    setRevealingSolution(true);
    setSubmitError(null);
    try {
      const token = user ? await getFreshToken().catch(() => null) : null;
      const res = await revealAcademySolution(targetChallengeId, undefined, token);
      if (!isCurrentSolutionOp()) return;
      setUnlockedSolution(res.solutionBreakdown);
      setConfirmRevealSolution(false);
      practiceModeRef.current = false;
      setPracticeMode(false);
      const updated = applyAcademySolutionReveal(
        {
          ...currentProgressRef.current,
          draft: {
            answers: snapshotAnswers,
            notes: snap.notes,
            bookmarkedEvidenceIds: snap.bookmarkedEvidenceIds,
            markedLines: snap.markedLines,
            updatedAt: new Date().toISOString(),
            ...(persistedOrder && Object.keys(persistedOrder).length > 0
              ? { optionOrderByField: persistedOrder }
              : {}),
          },
        },
        challenge.challengeId,
        challenge.topicSlug
      );
      currentProgressRef.current = updated;
      const solSeq = ++saveSeqRef.current;
      const solEpoch = authEpochRef.current;
      const solRequiresCloud = requiresCloudRef.current;
      const applySolutionSave = (res: PersistenceSaveResult) => {
        if (
          res.stale ||
          !isMountedRef.current ||
          saveSeqRef.current !== solSeq ||
          authEpochRef.current !== solEpoch ||
          activeChallengeIdRef.current !== targetChallengeId
        ) {
          return;
        }
        const nextState = resolveSaveProgressState({
          requiresCloud: solRequiresCloud,
          localOk: res.localOk,
          cloudOk: res.cloudOk,
        });
        setDraftSyncState(nextState);
        setSaveError(nextState === 'saved' ? null : res.error || null);
      };
      const rawSolSave = onUpdateProgress(updated);
      if (rawSolSave && typeof (rawSolSave as Promise<PersistenceSaveResult>).then === 'function') {
        void (rawSolSave as Promise<PersistenceSaveResult>)
          .then(applySolutionSave)
          .catch((err) =>
            applySolutionSave({
              localOk: false,
              cloudOk: false,
              error: err instanceof Error ? err.message : 'Unable to save solution progress.',
            })
          );
      } else if (rawSolSave && typeof rawSolSave === 'object') {
        applySolutionSave(rawSolSave as PersistenceSaveResult);
      } else {
        applySolutionSave({
          localOk: false,
          cloudOk: false,
          error: 'Save confirmation was not received. Please retry.',
        });
      }
      window.setTimeout(() => {
        solutionSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      }, 100);
    } catch (err) {
      if (!isCurrentSolutionOp()) return;
      soundFX.error();
      setSubmitError(err instanceof Error ? err.message : 'Unable to unlock solution.');
    } finally {
      if (isCurrentSolutionOp()) {
        revealingSolutionRef.current = false;
        setRevealingSolution(false);
      }
    }
  };

  const handleStartPracticeAgain = () => {
    cancelPendingDraftFlush();
    hasPendingDraftRef.current = false;
    hasLocalEditsRef.current = true;
    submitOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    solutionOpIdRef.current += 1;
    submittingRef.current = false;
    revealingHintRef.current = false;
    revealingSolutionRef.current = false;
    setSubmitting(false);
    setRevealingHint(false);
    setRevealingSolution(false);
    soundFX.click();
    practiceModeRef.current = true;
    setPracticeMode(true);
    setIsReviewMode(false);
    setEvaluation(null);
    setUnlockedSolution(null);
    setConfirmRevealSolution(false);
    setModifiedAfterEvalIds([]);
    skipNextDraftDebounceRef.current = true;
    answersRef.current = {};
    setAnswers({});
    setNotes('');
    setBookmarkedEvidenceIds([]);
    setMarkedLines({});
    practiceRevealedHintIndexesRef.current = [];
    setPracticeRevealedHintIndexes([]);
    setPracticeRevealedHints([]);
    setActiveArtifactId(challenge?.evidence[0]?.id ?? null);
    setEvidenceView('evidence');
    setDraftSyncState('idle');
    setSaveButtonState('idle');
    setSubmitError(null);
    setHintError(null);
    draftSnapshotRef.current = {
      answers: {},
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
    };
    const now = new Date().toISOString();
    const persistedOrder = optionOrderByFieldRef.current;
    const updated: AcademyChallengeProgress = {
      ...currentProgressRef.current,
      draft: {
        answers: {},
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: now,
        ...(persistedOrder && Object.keys(persistedOrder).length > 0
          ? { optionOrderByField: persistedOrder }
          : {}),
      },
      lastPlayedAt: now,
      updatedAt: now,
    };
    currentProgressRef.current = updated;
    const practiceSeq = ++saveSeqRef.current;
    const expectedChallengeId = activeChallengeIdRef.current;
    const expectedEpoch = authEpochRef.current;
    const requiresCloud = requiresCloudRef.current;
    const applyActionOutcome = (res: PersistenceSaveResult) => {
      if (
        res.stale ||
        !isMountedRef.current ||
        saveSeqRef.current !== practiceSeq ||
        authEpochRef.current !== expectedEpoch ||
        activeChallengeIdRef.current !== expectedChallengeId
      ) {
        return;
      }
      const nextState = resolveSaveProgressState({
        requiresCloud,
        localOk: res.localOk,
        cloudOk: res.cloudOk,
      });
      setDraftSyncState(nextState);
      setSaveError(
        nextState === 'saved'
          ? null
          : res.error ||
              (nextState === 'saved_local_pending_cloud'
                ? 'Saved locally — cloud sync pending.'
                : 'Unable to save progress. Please retry.')
      );
    };
    const rawPracticeResult = onUpdateProgress(updated);
    if (
      rawPracticeResult &&
      typeof (rawPracticeResult as Promise<PersistenceSaveResult>).then === 'function'
    ) {
      setDraftSyncState('saving');
      setSaveError(null);
      void (rawPracticeResult as Promise<PersistenceSaveResult>)
        .then(applyActionOutcome)
        .catch((err) =>
          applyActionOutcome({
            localOk: false,
            cloudOk: false,
            error: err instanceof Error ? err.message : 'Unable to save progress.',
          })
        );
    } else if (rawPracticeResult && typeof rawPracticeResult === 'object') {
      applyActionOutcome(rawPracticeResult as PersistenceSaveResult);
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleToggleFavorite = () => {
    soundFX.click();
    const now = new Date().toISOString();
    const expectedChallengeId = activeChallengeIdRef.current;
    const expectedEpoch = authEpochRef.current;
    const requiresCloud = requiresCloudRef.current;
    const rawFavResult = onUpdateProgress({
      ...currentProgress,
      favorite: !currentProgress.favorite,
      updatedAt: now,
    });
    const reportFavFailure = (res: PersistenceSaveResult) => {
      if (
        res.stale ||
        !isMountedRef.current ||
        authEpochRef.current !== expectedEpoch ||
        activeChallengeIdRef.current !== expectedChallengeId
      ) {
        return;
      }
      const nextState = resolveSaveProgressState({
        requiresCloud,
        localOk: res.localOk,
        cloudOk: res.cloudOk,
      });
      if (nextState !== 'saved') {
        setDraftSyncState(nextState);
        setSaveError(
          res.error ||
            (nextState === 'saved_local_pending_cloud'
              ? 'Saved locally — cloud sync pending.'
              : 'Unable to save favorite status. Please retry.')
        );
      }
    };
    if (
      rawFavResult &&
      typeof (rawFavResult as Promise<PersistenceSaveResult>).then === 'function'
    ) {
      void (rawFavResult as Promise<PersistenceSaveResult>)
        .then(reportFavFailure)
        .catch((err) =>
          reportFavFailure({
            localOk: false,
            cloudOk: false,
            error: err instanceof Error ? err.message : 'Unable to save favorite status.',
          })
        );
    } else if (rawFavResult && typeof rawFavResult === 'object') {
      reportFavFailure(rawFavResult as PersistenceSaveResult);
    }
  };

  const handleJumpToArtifact = (target: TutorCitationTarget) => {
    if (!challenge) return;
    const match = challenge.evidence.find(
      (ev) => ev.id.toLowerCase() === target.artifactId.toLowerCase()
    );
    if (!match) return;
    setActiveArtifactId(match.id);
    setEvidenceView('evidence');
    setEvidenceFocusTarget({
      artifactId: match.id,
      lineNumber: target.lineNumber,
      nonce: Date.now(),
    });
    evidenceSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const hasAnyAnswerInput = useMemo(
    () =>
      Object.values(answers).some((val) =>
        Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
      ),
    [answers]
  );

  const isSolutionUnlocked = Boolean(
    unlockedSolution || (!practiceMode && (currentProgress.completed || currentProgress.solutionViewed))
  );

  const academySolvedProof = useMemo(
    () => ({ academyCompleted: isSolutionUnlocked }),
    [isSolutionUnlocked]
  );
  const academyKnownArtifactIds = useMemo(
    () => (challenge ? challenge.evidence.map((ev) => ev.id) : []),
    [challenge]
  );
  const academyHintIndexes = practiceMode
    ? practiceRevealedHintIndexes
    : currentProgress.revealedHintIndexes;
  const academyActiveHints = practiceMode
    ? practiceRevealedHints
    : currentProgress.revealedHints;
  const academyHintsRevealedCount = academyHintIndexes.length;

  const citeRef = useRef(handleJumpToArtifact);
  citeRef.current = handleJumpToArtifact;
  const stableCiteHandler = useCallback((target: TutorCitationTarget) => {
    citeRef.current(target);
  }, []);
  const revealNextHintRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!isGlobalHostActive) return;
    if (loading || !challenge) {
      assistantActions.setChallengeContext('academy', null);
      assistantActions.setHintConfig('academy', null);
      return;
    }
    assistantActions.setChallengeContext('academy', {
      contextIdentity: `academy:${challenge.challengeId}:${scopeUid ?? 'guest'}`,
      challengeType: 'academy',
      challengeTitle: challenge.title,
      domain: challenge.topicTitle,
      difficulty: challenge.difficulty,
      challengeId: challenge.challengeId,
      isCompleted: isSolutionUnlocked,
      solvedProof: academySolvedProof,
      revealedHintsCount: academyHintsRevealedCount,
      knownArtifactIds: academyKnownArtifactIds,
      onCiteEvidence: stableCiteHandler,
    });
    assistantActions.setHintConfig('academy', {
      hintsRevealed: academyHintsRevealedCount,
      hintsTotal: challenge.hintsTotal,
      revealedHints: academyActiveHints,
      revealingHint,
      hintError,
      hintPenaltyNotice: 'Free learning guidance — revealing hints carries no score penalty.',
      onRevealHint: () => revealNextHintRef.current(),
    });
  }, [
    isGlobalHostActive,
    assistantActions,
    loading,
    challenge,
    scopeUid,
    isSolutionUnlocked,
    academySolvedProof,
    academyHintsRevealedCount,
    academyKnownArtifactIds,
    stableCiteHandler,
    academyActiveHints,
    revealingHint,
    hintError,
  ]);

  useEffect(() => {
    if (!isGlobalHostActive) return;
    return () => {
      assistantActions.setChallengeContext('academy', null);
      assistantActions.setHintConfig('academy', null);
    };
  }, [isGlobalHostActive, assistantActions]);

  const renderFieldInput = (field: AcademyInvestigationField) => {
    const val = answers[field.id];
    const stringVal = typeof val === 'string' ? val : '';
    const arrayVal = Array.isArray(val) ? val : [];
    const fieldEval = evaluation?.fieldResults.find((r) => r.fieldId === field.id);
    const fieldDisabled = submitting || revealingSolution || isSolutionUnlocked || isReviewMode;
    const orderedOptions =
      resolvedOptionOrders?.orderedOptionsByField[field.id] ?? field.options;
    const expectedCount =
      field.type === 'multi_select' ? Math.max(1, field.expectedSelectionCount ?? 2) : 1;
    const selectionHint =
      field.type === 'single_select'
        ? 'Select 1 option'
        : `Select ${expectedCount} option${expectedCount === 1 ? '' : 's'}`;
    const selectionCounter =
      field.type === 'multi_select'
        ? `${arrayVal.length} of ${expectedCount} selected`
        : undefined;
    const normalizedEvalStatus =
      fieldEval?.status === 'missing' ? 'incorrect' : fieldEval?.status;

    return (
      <InvestigationTaskField
        key={field.id}
        id={field.id}
        inputId={`academy-field-${field.id}`}
        label={field.label}
        prompt={field.prompt}
        metaText={fieldEval ? `${fieldEval.scorePercent}%` : `${field.weight} pts`}
        selectionHint={selectionHint}
        selectionCounter={selectionCounter}
        statusLabels={ACADEMY_FIELD_STATUS_LABELS}
        evaluation={
          fieldEval && normalizedEvalStatus
            ? {
                status: normalizedEvalStatus,
                feedback: fieldEval.feedback,
              }
            : null
        }
        modifiedSinceEvaluation={modifiedAfterEvalIds.includes(field.id)}
      >
        {field.type === 'single_select' ? (
          <div
            id={`academy-field-${field.id}`}
            className="space-y-1.5"
            role="radiogroup"
            aria-label={field.label}
          >
            {orderedOptions.map((opt) => {
              const selected = stringVal === opt.id;
              return (
                <label
                  key={opt.id}
                  data-option-id={opt.id}
                  className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                    fieldDisabled ? 'cursor-default opacity-80' : 'cursor-pointer'
                  } ${
                    selected
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`academy-radio-${field.id}`}
                    value={opt.id}
                    disabled={fieldDisabled}
                    checked={selected}
                    onChange={() => handleFieldChange(field.id, opt.id)}
                    className="mt-0.5 accent-sky-600 dark:accent-sky-400 shrink-0"
                  />
                  <div className="min-w-0">
                    <span className="font-medium block">{opt.label}</span>
                    {opt.description && (
                      <span className="text-[11px] text-slate-600 dark:text-slate-400 block mt-0.5">
                        {opt.description}
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        ) : (
          <div
            id={`academy-field-${field.id}`}
            className="space-y-1.5"
            role="group"
            aria-label={field.label}
          >
            {orderedOptions.map((opt) => {
              const checked = arrayVal.includes(opt.id);
              return (
                <label
                  key={opt.id}
                  data-option-id={opt.id}
                  className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                    fieldDisabled ? 'cursor-default opacity-80' : 'cursor-pointer'
                  } ${
                    checked
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    value={opt.id}
                    disabled={fieldDisabled}
                    checked={checked}
                    onChange={() => handleToggleMultiSelect(field.id, opt.id)}
                    className="mt-0.5 accent-sky-600 dark:accent-sky-400 shrink-0"
                  />
                  <div className="min-w-0">
                    <span className="font-medium block">{opt.label}</span>
                    {opt.description && (
                      <span className="text-[11px] text-slate-600 dark:text-slate-400 block mt-0.5">
                        {opt.description}
                      </span>
                    )}
                  </div>
                </label>
              );
            })}
          </div>
        )}
      </InvestigationTaskField>
    );
  };

  revealNextHintRef.current = () => {
    void handleRevealNextHint();
  };

  if (isGuestRestricted) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xs dark:shadow-none max-w-2xl mx-auto my-8">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {challengeSummary.topicTitle} · #{challengeSummary.orderInTopic}/10 Locked
            </span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {challengeSummary.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Guests can complete the first challenge in each Academy module. Create an account to unlock all 100 Academy labs.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onRequestSignIn();
            }}
            className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${LOCKED_CTA_BUTTON_CLASS}`}
          >
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{SIGN_UP_TO_UNLOCK_LABEL}</span>
          </button>
          <button
            type="button"
            onClick={onBackToHub}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Training Academy
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <LoadingStateCard
        title={`Loading ${challengeSummary.title}...`}
        description={`Preparing ${challengeSummary.artifactCount} forensic investigation artifacts and topology.`}
      />
    );
  }

  if (loadError || !challenge) {
    return (
      <StatusBanner
        tone="error"
        title="Unable to Load Academy Challenge"
        className="max-w-xl mx-auto my-10"
        actions={
          <button
            type="button"
            onClick={onBackToHub}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Training Academy
          </button>
        }
      >
        {loadError || 'Challenge not found.'}
      </StatusBanner>
    );
  }

  const activeRevealedHintIndexes = practiceMode
    ? practiceRevealedHintIndexes
    : currentProgress.revealedHintIndexes;
  const activeRevealedHints = practiceMode
    ? practiceRevealedHints
    : currentProgress.revealedHints;
  const hintsRevealedCount = activeRevealedHintIndexes.length;
  const isResubmit = Boolean(
    !isSolutionUnlocked &&
      !isReviewMode &&
      ((evaluation && !evaluation.correct) ||
        (!evaluation &&
          (currentProgress.bestScorePercent > 0 || Boolean(currentProgress.latestAttempt)) &&
          !currentProgress.completed &&
          !practiceMode))
  );

  const headerMetaItems: ChallengeHeaderMetaItem[] = [
    {
      id: 'order',
      label: `#${challenge.orderInTopic}/10`,
      tone: 'mono',
    },
    {
      id: 'status',
      label: currentProgress.completed
        ? 'Completed'
        : currentProgress.status === 'in_progress'
          ? 'In Progress'
          : 'Not Started',
      tone: currentProgress.completed
        ? 'success'
        : currentProgress.status === 'in_progress'
          ? 'warning'
          : 'default',
    },
    {
      id: 'mode',
      label: 'Untimed',
      tone: 'default',
    },
  ];

  const evaluationOutcome = evaluation
    ? evaluation.correct
      ? 'correct'
      : evaluation.scorePercent === 0
        ? 'incorrect'
        : 'partial'
    : null;

  const evaluationHeadline = evaluation
    ? evaluation.correct
      ? 'Challenge Solved'
      : evaluation.criticalGateFailed
        ? 'Critical Criteria Not Met'
        : evaluation.scorePercent === 0
          ? 'Investigation Needs Revision'
          : 'Partial Investigation'
    : '';

  const canonicalAnswers = unlockedSolution
    ? challenge.investigationFields.map((f) => {
        const ans = unlockedSolution.canonicalAnswersByField[f.id];
        return {
          id: f.id,
          label: f.label,
          answer: formatSelectionLabels(f, ans),
        };
      })
    : undefined;

  const optionExplanationGroups: OptionExplanationGroup[] | undefined =
    unlockedSolution && unlockedSolution.optionExplanationsByField
      ? (() => {
          const explanationsByField = unlockedSolution.optionExplanationsByField;
          const evidenceMap = new Map<string, string>();
          for (const ev of challenge.evidence) {
            if (ev.id && ev.label) {
              evidenceMap.set(ev.id.trim().toLowerCase(), ev.label.trim());
            }
          }
          return challenge.investigationFields
            .map((field) => {
              const rawList = explanationsByField[field.id];
              if (!Array.isArray(rawList) || rawList.length === 0) return null;
              const byId = new Map(rawList.map((item) => [item.optionId, item]));
              const orderedOpts =
                resolvedOptionOrders?.orderedOptionsByField[field.id] ?? field.options;
              const seenIds = new Set<string>();
              const orderedExplanations: OptionExplanationGroup['options'] = [];
              for (const opt of orderedOpts) {
                const match = byId.get(opt.id);
                if (match) {
                  seenIds.add(opt.id);
                  orderedExplanations.push({
                    optionId: match.optionId,
                    label: match.label || opt.label,
                    correct: match.correct,
                    explanation: replaceRawEvidenceIds(match.explanation, evidenceMap),
                  });
                }
              }
              for (const item of rawList) {
                if (!seenIds.has(item.optionId)) {
                  orderedExplanations.push({
                    optionId: item.optionId,
                    label: item.label,
                    correct: item.correct,
                    explanation: replaceRawEvidenceIds(item.explanation, evidenceMap),
                  });
                }
              }
              return {
                fieldId: field.id,
                fieldLabel: field.label,
                options: orderedExplanations,
              };
            })
            .filter((group): group is OptionExplanationGroup => Boolean(group));
        })()
      : undefined;

  const statusBanner =
    isReviewMode && !practiceMode ? (
      <div
        role="status"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-900 dark:text-emerald-100"
      >
        <span className="font-medium text-emerald-800 dark:text-emerald-200 inline-flex flex-wrap items-center gap-1.5">
          <BookOpen className="w-3.5 h-3.5 shrink-0" />
          <span>
            Completed Investigation Review
            {currentProgress.bestScorePercent > 0
              ? ` · Best Score: ${currentProgress.bestScorePercent}%`
              : ''}
          </span>
        </span>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="academy-top-replay-challenge-btn"
            onClick={handleStartPracticeAgain}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-md transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Replay Challenge
          </button>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onBackToHub();
            }}
            className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
          >
            Back to Academy
          </button>
        </div>
      </div>
    ) : practiceMode ? (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/25 border border-sky-200 dark:border-sky-800/50 text-xs text-sky-900 dark:text-sky-100"
      >
        <span className="inline-flex items-center gap-1.5">
          <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          <span>
            <strong className="text-sky-950 dark:text-sky-200">Challenge Replay Active:</strong>{' '}
            Replaying scenario. Original best score and completion status remain preserved.
          </span>
        </span>
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            onBackToHub();
          }}
          className="text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 font-semibold whitespace-nowrap"
        >
          Back to Academy
        </button>
      </div>
    ) : currentProgress.bestScorePercent > 0 ? (
      <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
          <span>
            Best Score:{' '}
            <strong className="text-emerald-700 dark:text-emerald-300">
              {currentProgress.bestScorePercent}%
            </strong>
          </span>
        </div>
      </div>
    ) : null;

  return (
    <div className="space-y-5 pb-24" data-workspace-mode="academy">
      {/* 1. Challenge Header */}
      <ChallengeWorkspaceHeader
        title={challenge.title}
        difficulty={challenge.difficulty}
        domain={challenge.topicTitle}
        backLabel="Back to Training Academy"
        onBackToLibrary={() => {
          soundFX.click();
          onBackToHub();
        }}
        secondaryBreadcrumb={
          onBackHome ? (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onBackHome();
                }}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                <span>Back to Home</span>
              </button>
            </>
          ) : undefined
        }
        metaItems={headerMetaItems}
        cloudSyncStatus={user && user.emailVerified ? cloudSyncStatus : 'idle'}
        cloudSyncError={cloudSyncError}
        onRetryCloudSync={onRetryCloudSync}
        localSaveStatusLabel={
          draftSyncState === 'saving'
            ? 'Saving…'
            : draftSyncState === 'failed'
              ? 'Save failed — retry'
              : draftSyncState === 'saved_local_pending_cloud'
                ? 'Saved locally — cloud sync pending'
                : draftSyncState === 'saved' && !isReviewMode
                  ? 'Saved'
                  : null
        }
        favorite={currentProgress.favorite}
        onToggleFavorite={handleToggleFavorite}
        statusBanner={statusBanner}
      />

      {/* 2. Incident Briefing & 3. Investigation Objective */}
      <ChallengeBriefingAndObjective
        briefing={challenge.briefing}
        objective={challenge.objective}
        incidentId={challenge.incidentId}
        environment={challenge.environment}
        severity={challenge.severity}
        estimatedMinutes={challenge.estimatedMinutes}
        learningObjectives={challenge.learningObjectives}
      />

      {/* 4. Evidence / Topology & 5-7. Investigation Tasks / Notes / Submission (Side-by-side on desktop) */}
      <div
        data-workspace-split="evidence-tasks"
        className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6 lg:items-start"
      >
        <div
          ref={leftPaneScrollRef}
          data-testid="workspace-left-scroll-pane"
          className="lg:col-span-7 min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-y-contain"
        >
          <WorkspaceEvidenceTopologySection
            evidence={challenge.evidence}
            topology={challenge.topology}
            activeView={evidenceView}
            onChangeView={setEvidenceView}
            activeArtifactId={activeArtifactId}
            onSelectArtifact={setActiveArtifactId}
            bookmarkedIds={bookmarkedEvidenceIds}
            onToggleBookmark={handleToggleBookmark}
            markedLines={markedLines}
            onToggleMarkLine={handleToggleMarkLine}
            onAskGeminiAboutEvidence={(ev) => {
              if (isGlobalHostActive) {
                assistantActions.openAssistantWithEvidence(ev);
              } else {
                setTutorSelectedEvidence(ev);
                setShowTutor(true);
              }
            }}
            onInspectEvidenceFromTopology={(artifactId) => handleJumpToArtifact({ artifactId })}
            focusTarget={evidenceFocusTarget}
            sectionRef={evidenceSectionRef}
          />
        </div>

        {/* 5. Investigation Tasks, 6. Notes, 7. Submit Answer / Re-submit Answer */}
        <form
          ref={rightPaneScrollRef}
          data-testid="workspace-right-scroll-pane"
          onSubmit={(e) => void handleSubmit(e)}
          className="lg:col-span-5 min-w-0 space-y-5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-y-contain lg:pr-1"
        >
          <InvestigationTasksSection subtitle="Passing score: 80%+ · Deterministic server validation">
            {challenge.investigationFields.map(renderFieldInput)}
          </InvestigationTasksSection>

          <InvestigationNotebookSection
            inputId="academy-notebook-input"
            value={notes}
            onChange={(nextNotes) => {
              hasLocalEditsRef.current = true;
              hasPendingDraftRef.current = true;
              setSaveButtonState('idle');
              setSaveError(null);
              setNotes(nextNotes);
            }}
            syncState={draftSyncState}
            syncError={saveError}
            onRetrySave={!isSolutionUnlocked && !isReviewMode ? handleSaveProgress : undefined}
          />

          <SubmissionControlsSection
            isResubmit={isResubmit}
            canSubmit={!isSolutionUnlocked && !isReviewMode && hasAnyAnswerInput}
            isSubmitting={submitting}
            submittingLabel="Evaluating Answer..."
            submittingDetail="Validating your findings against deterministic scenario criteria."
            submitButtonType="submit"
            error={submitError}
            onRetry={
              !isSolutionUnlocked && !isReviewMode && hasAnyAnswerInput
                ? () => void handleSubmit()
                : undefined
            }
            helperText={
              isSolutionUnlocked || isReviewMode
                ? 'Challenge review complete.'
                : practiceMode
                  ? 'Challenge replay active — original best score remains preserved.'
                  : 'Instant deterministic validation against scenario criteria.'
            }
            showSaveButton={!isSolutionUnlocked && !isReviewMode}
            canSave={!submitting && !revealingSolution}
            saveState={saveButtonState}
            saveError={saveError}
            onSave={handleSaveProgress}
            showViewSolutionButton={!isSolutionUnlocked && !isReviewMode}
            canRevealSolution={!revealingSolution}
            isRevealingSolution={revealingSolution}
            viewSolutionLabel="View Solution"
            viewSolutionConfirmTitle="Reveal Official Solution?"
            viewSolutionConfirmBody={
              practiceMode
                ? 'Revealing the solution ends this replay run and unlocks the full technical walkthrough. Your saved best score and completion record remain unchanged.'
                : 'Reviewing the solution unlocks the full technical walkthrough and marks this challenge as Completed with zero penalty. You can replay this challenge anytime.'
            }
            confirmViewSolutionOpen={confirmRevealSolution}
            onRequestViewSolution={() => {
              soundFX.click();
              setConfirmRevealSolution(true);
            }}
            onCancelViewSolution={() => {
              soundFX.click();
              setConfirmRevealSolution(false);
            }}
            onConfirmViewSolution={() => void handleConfirmViewSolution()}
          />
        </form>
      </div>

      {/* 8. Evaluation Feedback */}
      {evaluation && evaluationOutcome && (
        <EvaluationFeedbackSection
          ref={resultsRef}
          outcome={evaluationOutcome}
          headline={evaluationHeadline}
          summary={evaluation.feedbackSummary}
          scorePercent={evaluation.scorePercent}
          strengths={evaluation.whatYouGotRight}
          gaps={evaluation.whatYouMissed}
        />
      )}

      {/* 9. Solution & Analysis (when unlocked) */}
      {unlockedSolution && (
        <div ref={solutionSectionRef}>
          <SolutionAndAnalysisSection
            analysis={buildAcademySolutionAnalysis(challenge, unlockedSolution)}
            variant="standalone"
            canonicalAnswers={canonicalAnswers}
            optionExplanations={optionExplanationGroups}
            onSelectEvidence={(artifactId) => handleJumpToArtifact({ artifactId })}
          />
        </div>
      )}

      {/* Post-Evaluation / Post-Solution Navigation */}
      {(evaluation || unlockedSolution) && (
        <div
          data-testid="academy-post-solution-actions"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80"
        >
          <div>
            {(currentProgress.completed || Boolean(unlockedSolution)) &&
              !practiceMode &&
              !isReviewMode && (
                <button
                  type="button"
                  data-testid="academy-replay-challenge-btn"
                  onClick={handleStartPracticeAgain}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                  Replay Challenge
                </button>
              )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackToHub();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              Back to Training Academy
            </button>
            {nextChallengeSummary && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onOpenChallenge(nextChallengeSummary.challengeId);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Next: {nextChallengeSummary.title}</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Persistent Floating Hint & AI Assistant Controls (Standalone fallback when rendered without global provider) */}
      {!isGlobalHostActive && (
        <>
          <FloatingWorkspaceActions
            hint={{
              hintsRevealed: hintsRevealedCount,
              hintsTotal: challenge.hintsTotal,
              revealedHints: activeRevealedHints,
              revealingHint,
              hintError,
              hintPenaltyNotice: 'Free learning guidance — revealing hints carries no score penalty.',
              onRevealHint: () => void handleRevealNextHint(),
            }}
            askGemini={{
              open: showTutor,
              onClick: () => {
                soundFX.click();
                setShowTutor((prev) => !prev);
              },
              controlsId: 'ai-assistant-drawer',
              label: 'AI Assistant',
            }}
          />

          {(hasOpenedTutor || showTutor) && (
            <Suspense fallback={null}>
              <AskGeminiPanel
                key={`academy-tutor:${challenge.challengeId}:${scopeUid ?? 'guest'}`}
                open={showTutor}
                presentation="drawer"
                challengeType="academy"
                threadKey={buildAcademyTutorThreadKey(challenge.challengeId)}
                challengeTitle={challenge.title}
                domain={challenge.topicTitle}
                difficulty={challenge.difficulty}
                challengeId={challenge.challengeId}
                isCompleted={isSolutionUnlocked}
                solvedProof={academySolvedProof}
                revealedHintsCount={hintsRevealedCount}
                knownArtifactIds={academyKnownArtifactIds}
                selectedEvidence={tutorSelectedEvidence}
                onClearSelectedEvidence={() => setTutorSelectedEvidence(null)}
                onCiteEvidence={handleJumpToArtifact}
                quota={tutorQuota}
                onQuotaUpdate={setTutorQuota}
                onRequestSignIn={onRequestSignIn}
                onClose={() => setShowTutor(false)}
              />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}
