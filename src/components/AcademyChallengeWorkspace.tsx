import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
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
import { useAiAssistantActionsOptional } from '../contexts/AiAssistantContext';
import { useAuth } from '../contexts/AuthContext';
import type {
  CloudSyncStatus,
  TutorCitationTarget,
  TutorQuotaSummary,
  TutorSelectedEvidence,
} from '../types/game';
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
import { generateIdempotencyKey } from '../utils/fetchWithTimeout';
import { soundFX } from '../utils/sound';
import { buildAcademyTutorThreadKey } from '../utils/tutorStorage';
import { useIsolatedPaneScroll } from '../utils/useIsolatedPaneScroll';
import {
  buildAcademySolutionAnalysis,
  SolutionAndAnalysisSection,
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
  onUpdateProgress: (next: AcademyChallengeProgress) => void;
  onBackToHub: () => void;
  onBackHome?: () => void;
  onOpenChallenge: (challengeId: string) => void;
  onRequestSignIn: () => void;
}

const DRAFT_SYNC_DEBOUNCE_MS = 1200;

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

  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(null);
  const [evidenceView, setEvidenceView] = useState<EvidenceTopologyView>('evidence');
  const [draftSyncState, setDraftSyncState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [saveButtonState, setSaveButtonState] = useState<'idle' | 'saving' | 'saved'>('idle');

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
  const answersRef = useRef<Record<string, string | string[]>>(answers);
  const practiceModeRef = useRef(false);
  practiceModeRef.current = practiceMode;
  const practiceRevealedHintIndexesRef = useRef<number[]>([]);
  practiceRevealedHintIndexesRef.current = practiceRevealedHintIndexes;
  const skipNextDraftDebounceRef = useRef(false);
  const submittingRef = useRef(false);
  const revealingHintRef = useRef(false);
  const revealingSolutionRef = useRef(false);
  const submitOpIdRef = useRef(0);
  const hintOpIdRef = useRef(0);
  const solutionOpIdRef = useRef(0);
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
    setDraftSyncState('idle');
    setSaveButtonState('idle');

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

    const initialAnswers = latestProg.draft.answers ?? {};
    answersRef.current = initialAnswers;
    setAnswers(initialAnswers);
    setNotes(latestProg.draft.notes ?? '');
    setBookmarkedEvidenceIds(latestProg.draft.bookmarkedEvidenceIds ?? []);
    setMarkedLines(latestProg.draft.markedLines ?? {});

    void fetchAcademyChallenge(challengeSummary.challengeId, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setChallenge(data);
        setActiveArtifactId(data.evidence[0]?.id ?? null);
        setLoading(false);

        if (!restoredPracticeMode && (latestProg.completed || latestProg.solutionViewed)) {
          void revealAcademySolution(challengeSummary.challengeId, controller.signal)
            .then((solRes) => {
              if (!controller.signal.aborted && solutionOpIdRef.current === loadSolutionOpId) {
                setUnlockedSolution(solRes.solutionBreakdown);
              }
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load challenge artifacts.');
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [challengeSummary.challengeId]);

  const flushDraftUpdate = useCallback(
    (
      nextAnswers: Record<string, string | string[]>,
      nextNotes: string,
      nextBookmarks: string[],
      nextMarkedLines: Record<string, number[]>,
      explicitPracticeSave = false
    ) => {
      const latestProgress = currentProgressRef.current;
      if (latestProgress.challengeId !== activeChallengeIdRef.current) return;
      const now = new Date().toISOString();
      const baseDraft = {
        answers: nextAnswers,
        notes: nextNotes,
        bookmarkedEvidenceIds: nextBookmarks,
        markedLines: nextMarkedLines,
        updatedAt: now,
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
      onUpdateProgress(updated);
      setDraftSyncState('saved');
    },
    [onUpdateProgress]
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
      true
    );
    setSaveButtonState('saved');
  }, [challenge, cancelPendingDraftFlush, flushDraftUpdate]);

  // Debounced draft persistence
  const draftSnapshotRef = useRef({ answers, notes, bookmarkedEvidenceIds, markedLines });
  draftSnapshotRef.current = { answers, notes, bookmarkedEvidenceIds, markedLines };
  const initialMountRef = useRef(true);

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
    setDraftSyncState('saving');
    draftFlushTimerRef.current = window.setTimeout(() => {
      draftFlushTimerRef.current = null;
      const snap = draftSnapshotRef.current;
      flushDraftUpdate(snap.answers, snap.notes, snap.bookmarkedEvidenceIds, snap.markedLines);
    }, DRAFT_SYNC_DEBOUNCE_MS);

    return () => {
      cancelPendingDraftFlush();
    };
  }, [answers, notes, bookmarkedEvidenceIds, markedLines, challenge?.challengeId, cancelPendingDraftFlush, flushDraftUpdate]);

  useEffect(() => {
    initialMountRef.current = true;
  }, [challengeSummary.challengeId]);

  const markFieldModified = (fieldId: string) => {
    setModifiedAfterEvalIds((prev) => (prev.includes(fieldId) ? prev : [...prev, fieldId]));
  };

  const handleFieldChange = (fieldId: string, value: string | string[]) => {
    const next = { ...answersRef.current, [fieldId]: value };
    answersRef.current = next;
    setAnswers(next);
    setSaveButtonState('idle');
    markFieldModified(fieldId);
    if (submitError) setSubmitError(null);
  };

  const handleToggleMultiSelect = (fieldId: string, optionId: string) => {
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
    soundFX.click();
    setSaveButtonState('idle');
    setBookmarkedEvidenceIds((prev) =>
      prev.includes(artifactId) ? prev.filter((id) => id !== artifactId) : [...prev, artifactId]
    );
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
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
      const res = await revealAcademyHint(targetChallengeId, nextIndex);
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
    soundFX.click();
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await submitAcademyAttempt(targetChallengeId, submittedAnswers, {
        alreadyUnlockedSolution: Boolean(
          unlockedSolution || (!isReplayAtSubmit && currentProgressRef.current.solutionViewed)
        ),
        idempotencyKey: generateIdempotencyKey('acad'),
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

      const updated = applyAcademySubmissionResult(
        {
          ...currentProgressRef.current,
          draft: {
            answers: submittedAnswers,
            notes: snap.notes,
            bookmarkedEvidenceIds: snap.bookmarkedEvidenceIds,
            markedLines: snap.markedLines,
            updatedAt: new Date().toISOString(),
          },
        },
        challenge.challengeId,
        challenge.topicSlug,
        submittedAnswers,
        result,
        { practiceMode: isReplayAtSubmit }
      );
      currentProgressRef.current = updated;
      onUpdateProgress(updated);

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
    const snap = draftSnapshotRef.current;
    const snapshotAnswers = { ...answersRef.current };
    soundFX.click();
    revealingSolutionRef.current = true;
    setRevealingSolution(true);
    setSubmitError(null);
    try {
      const res = await revealAcademySolution(targetChallengeId);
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
          },
        },
        challenge.challengeId,
        challenge.topicSlug
      );
      currentProgressRef.current = updated;
      onUpdateProgress(updated);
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
    const updated: AcademyChallengeProgress = {
      ...currentProgressRef.current,
      draft: {
        answers: {},
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        updatedAt: now,
      },
      lastPlayedAt: now,
      updatedAt: now,
    };
    currentProgressRef.current = updated;
    onUpdateProgress(updated);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleToggleFavorite = () => {
    soundFX.click();
    const now = new Date().toISOString();
    onUpdateProgress({
      ...currentProgress,
      favorite: !currentProgress.favorite,
      updatedAt: now,
    });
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

  const effectiveAnswerDraftSummary = useMemo(() => {
    if (!challenge) return '';
    return challenge.investigationFields
      .map((f) => {
        const val = answers[f.id];
        const formatted = Array.isArray(val) ? val.join(', ') : val;
        return formatted?.trim() ? `${f.label}: ${formatted}` : null;
      })
      .filter(Boolean)
      .join('\n')
      .slice(0, 2000);
  }, [answers, challenge]);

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
      notes,
      answerDraft: effectiveAnswerDraftSummary,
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
    notes,
    effectiveAnswerDraftSummary,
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

    return (
      <InvestigationTaskField
        key={field.id}
        id={field.id}
        inputId={`academy-field-${field.id}`}
        label={field.label}
        prompt={field.prompt}
        metaText={fieldEval ? `${fieldEval.scorePercent}%` : `${field.weight} pts`}
        formatExample={field.formatExample}
        selectionHint={
          field.type === 'single_select'
            ? 'Select one option'
            : field.type === 'multi_select'
              ? 'Select all that apply'
              : undefined
        }
        evaluation={
          fieldEval
            ? {
                status: fieldEval.status,
                feedback: fieldEval.feedback,
              }
            : null
        }
        modifiedSinceEvaluation={modifiedAfterEvalIds.includes(field.id)}
      >
        {field.type === 'single_select' && field.options ? (
          <div className="space-y-1.5" role="radiogroup" aria-label={field.label}>
            {field.options.map((opt) => {
              const selected = stringVal === opt.id;
              return (
                <label
                  key={opt.id}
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
        ) : field.type === 'multi_select' && field.options ? (
          <div className="space-y-1.5" role="group" aria-label={field.label}>
            {field.options.map((opt) => {
              const checked = arrayVal.includes(opt.id);
              return (
                <label
                  key={opt.id}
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
        ) : field.type === 'short_text' || field.type === 'config_command' ? (
          <textarea
            id={`academy-field-${field.id}`}
            rows={field.type === 'short_text' ? 3 : 2}
            disabled={fieldDisabled}
            value={stringVal}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            placeholder={field.placeholder ?? 'Enter your technical finding or command...'}
            className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 disabled:opacity-75 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none resize-y"
          />
        ) : (
          <input
            id={`academy-field-${field.id}`}
            type="text"
            disabled={fieldDisabled}
            value={stringVal}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            placeholder={field.placeholder ?? 'Enter exact value from artifacts...'}
            className="w-full px-3 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 disabled:opacity-75 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
          />
        )}
      </InvestigationTaskField>
    );
  };

  revealNextHintRef.current = () => {
    void handleRevealNextHint();
  };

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
          answer: Array.isArray(ans) ? ans.join(', ') : String(ans ?? ''),
        };
      })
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
              setSaveButtonState('idle');
              setNotes(nextNotes);
            }}
            syncState={draftSyncState}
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
                notes={notes}
                answerDraft={effectiveAnswerDraftSummary}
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
