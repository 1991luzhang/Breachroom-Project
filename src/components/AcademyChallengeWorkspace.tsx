import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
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
  const { user, getFreshToken } = useAuth();
  const scopeUid = user?.uid ?? null;
  const [tutorQuota, setTutorQuota] = useState<TutorQuotaSummary | null>(null);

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
  const draftFlushTimerRef = useRef<number | null>(null);

  // Synchronous refs eliminate stale closure reads, draft-flush overwrites, and cross-challenge async races
  const activeChallengeIdRef = useRef<string>(challengeSummary.challengeId);
  activeChallengeIdRef.current = challengeSummary.challengeId;
  const currentProgressRef = useRef<AcademyChallengeProgress>(currentProgress);
  currentProgressRef.current = currentProgress;
  const answersRef = useRef<Record<string, string | string[]>>(answers);
  const submittingRef = useRef(false);
  const revealingHintRef = useRef(false);
  const revealingSolutionRef = useRef(false);
  const submitOpIdRef = useRef(0);
  const hintOpIdRef = useRef(0);
  const solutionOpIdRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    if (!showTutor) return;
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
    setPracticeMode(false);
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
    setEvidenceView('evidence');
    setDraftSyncState('idle');

    const latestProg =
      progress ??
      createEmptyAcademyProgress(challengeSummary.challengeId, challengeSummary.topicSlug);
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

        if (latestProg.completed || latestProg.solutionViewed) {
          void revealAcademySolution(challengeSummary.challengeId, controller.signal)
            .then((solRes) => {
              if (!controller.signal.aborted) {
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
      nextMarkedLines: Record<string, number[]>
    ) => {
      const latestProgress = currentProgressRef.current;
      if (latestProgress.challengeId !== activeChallengeIdRef.current) return;
      const now = new Date().toISOString();
      const nextDraft = {
        answers: nextAnswers,
        notes: nextNotes,
        bookmarkedEvidenceIds: nextBookmarks,
        markedLines: nextMarkedLines,
        updatedAt: now,
      };
      const hasDraft = hasMeaningfulDraftContent(nextDraft);
      const nextStatus = latestProgress.completed
        ? 'completed'
        : hasDraft || latestProgress.attemptsCount > 0 || latestProgress.revealedHintIndexes.length > 0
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

  // Debounced draft persistence
  const draftSnapshotRef = useRef({ answers, notes, bookmarkedEvidenceIds, markedLines });
  draftSnapshotRef.current = { answers, notes, bookmarkedEvidenceIds, markedLines };
  const initialMountRef = useRef(true);

  useEffect(() => {
    if (initialMountRef.current) {
      initialMountRef.current = false;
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
    markFieldModified(fieldId);
    if (submitError) setSubmitError(null);
  };

  const handleToggleBookmark = (artifactId: string) => {
    soundFX.click();
    setBookmarkedEvidenceIds((prev) =>
      prev.includes(artifactId) ? prev.filter((id) => id !== artifactId) : [...prev, artifactId]
    );
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
    soundFX.click();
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
    const latestProgress = currentProgressRef.current;
    const nextIndex = [0, 1, 2].find(
      (idx) => !latestProgress.revealedHintIndexes.includes(idx)
    );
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
        alreadyUnlockedSolution: Boolean(unlockedSolution || currentProgressRef.current.solutionViewed),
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
        { practiceMode }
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
      setSubmitError(`${msg} Your answers were preserved and no attempt was recorded.`);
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

    soundFX.click();
    revealingSolutionRef.current = true;
    setRevealingSolution(true);
    setSubmitError(null);
    try {
      const res = await revealAcademySolution(targetChallengeId);
      if (!isCurrentSolutionOp()) return;
      setUnlockedSolution(res.solutionBreakdown);
      setConfirmRevealSolution(false);
      const updated = applyAcademySolutionReveal(
        currentProgressRef.current,
        challenge.challengeId,
        challenge.topicSlug
      );
      currentProgressRef.current = updated;
      onUpdateProgress(updated);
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
    soundFX.click();
    setPracticeMode(true);
    setEvaluation(null);
    setModifiedAfterEvalIds([]);
    answersRef.current = {};
    setAnswers({});
    setSubmitError(null);
    const now = new Date().toISOString();
    const updated: AcademyChallengeProgress = {
      ...currentProgressRef.current,
      draft: {
        answers: {},
        notes: draftSnapshotRef.current.notes,
        bookmarkedEvidenceIds: draftSnapshotRef.current.bookmarkedEvidenceIds,
        markedLines: draftSnapshotRef.current.markedLines,
        updatedAt: now,
      },
      lastPlayedAt: now,
      updatedAt: now,
    };
    currentProgressRef.current = updated;
    onUpdateProgress(updated);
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
    unlockedSolution || currentProgress.completed || currentProgress.solutionViewed
  );

  const renderFieldInput = (field: AcademyInvestigationField) => {
    const val = answers[field.id];
    const stringVal = typeof val === 'string' ? val : '';
    const arrayVal = Array.isArray(val) ? val : [];
    const fieldEval = evaluation?.fieldResults.find((r) => r.fieldId === field.id);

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
                  className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                    selected
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name={`academy-radio-${field.id}`}
                    value={opt.id}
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
                  className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                    checked
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                      : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <input
                    type="checkbox"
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
            value={stringVal}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            placeholder={field.placeholder ?? 'Enter your technical finding or command...'}
            className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none resize-y"
          />
        ) : (
          <input
            id={`academy-field-${field.id}`}
            type="text"
            value={stringVal}
            onChange={(e) => handleFieldChange(field.id, e.target.value)}
            placeholder={field.placeholder ?? 'Enter exact value from artifacts...'}
            className="w-full px-3 py-2 min-h-[38px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none"
          />
        )}
      </InvestigationTaskField>
    );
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

  const hintsRevealedCount = currentProgress.revealedHintIndexes.length;
  const isResubmit = Boolean(
    (evaluation && !evaluation.correct) ||
      (!evaluation && currentProgress.attemptsCount > 0 && !currentProgress.completed && !practiceMode)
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
      id: 'retries',
      label: 'Untimed · Unlimited Retries',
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
    currentProgress.attemptsCount > 0 || currentProgress.completed ? (
      <div className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
          <span>
            Attempts:{' '}
            <strong className="text-slate-900 dark:text-slate-100">
              {currentProgress.attemptsCount}
            </strong>
          </span>
          {currentProgress.firstAttempt && (
            <span>
              First Attempt:{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {currentProgress.firstAttempt.scorePercent}%
              </strong>
            </span>
          )}
          <span>
            Best Score:{' '}
            <strong className="text-emerald-700 dark:text-emerald-300">
              {currentProgress.bestScorePercent}%
            </strong>
          </span>
        </div>

        {currentProgress.completed && !practiceMode && (
          <button
            type="button"
            onClick={handleStartPracticeAgain}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            Replay Challenge
          </button>
        )}
        {practiceMode && (
          <span className="text-xs font-medium text-sky-700 dark:text-sky-300">
            Challenge Replay Active — your best &amp; first attempt records remain preserved
          </span>
        )}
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
        <div className="lg:col-span-7 min-w-0 lg:sticky lg:top-20">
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
              setTutorSelectedEvidence(ev);
              setShowTutor(true);
            }}
            onInspectEvidenceFromTopology={(artifactId) => handleJumpToArtifact({ artifactId })}
            focusTarget={evidenceFocusTarget}
            sectionRef={evidenceSectionRef}
          />
        </div>

        {/* 5. Investigation Tasks, 6. Notes, 7. Submit Answer / Re-submit Answer */}
        <form onSubmit={(e) => void handleSubmit(e)} className="lg:col-span-5 min-w-0 space-y-5">
          <InvestigationTasksSection subtitle="Passing score: 80%+ · Deterministic server validation">
            {challenge.investigationFields.map(renderFieldInput)}
          </InvestigationTasksSection>

          <InvestigationNotebookSection
            inputId="academy-notebook-input"
            value={notes}
            onChange={setNotes}
            syncState={draftSyncState}
          />

          <SubmissionControlsSection
            isResubmit={isResubmit}
            canSubmit={hasAnyAnswerInput}
            isSubmitting={submitting}
            submittingLabel="Evaluating Answer..."
            submittingDetail="Validating your findings against deterministic scenario criteria."
            submitButtonType="submit"
            error={submitError}
            onRetry={hasAnyAnswerInput ? () => void handleSubmit() : undefined}
            helperText={
              practiceMode
                ? 'Challenge replay active — best score and first attempt remain preserved.'
                : 'Unlimited attempts with instant deterministic validation.'
            }
            showViewSolutionButton={!isSolutionUnlocked}
            canRevealSolution={!revealingSolution}
            isRevealingSolution={revealingSolution}
            viewSolutionLabel="View Solution"
            viewSolutionConfirmTitle="Reveal Official Solution?"
            viewSolutionConfirmBody="Reviewing the solution unlocks the full technical walkthrough and marks this challenge as Completed with zero penalty. You can still practice or submit attempts anytime."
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
          attemptSummary={`Attempt ${currentProgress.attemptsCount} · Unlimited retries`}
          strengths={evaluation.whatYouGotRight}
          gaps={evaluation.whatYouMissed}
        />
      )}

      {/* 9. Solution & Analysis (when unlocked) */}
      {unlockedSolution && (
        <SolutionAndAnalysisSection
          analysis={buildAcademySolutionAnalysis(challenge, unlockedSolution)}
          variant="standalone"
          canonicalAnswers={canonicalAnswers}
          onSelectEvidence={(artifactId) => handleJumpToArtifact({ artifactId })}
        />
      )}

      {/* Post-Evaluation / Post-Solution Navigation */}
      {(evaluation || unlockedSolution) && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onBackToHub();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors"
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
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors"
            >
              <span>Next: {nextChallengeSummary.title}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {/* Persistent Floating Hint & Ask Gemini Controls */}
      <FloatingWorkspaceActions
        hint={{
          hintsRevealed: hintsRevealedCount,
          hintsTotal: challenge.hintsTotal,
          revealedHints: currentProgress.revealedHints,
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
            solvedProof={{ academyCompleted: isSolutionUnlocked }}
            revealedHintsCount={hintsRevealedCount}
            attemptsUsed={currentProgress.attemptsCount}
            notes={notes}
            answerDraft={effectiveAnswerDraftSummary}
            knownArtifactIds={challenge.evidence.map((ev) => ev.id)}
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
    </div>
  );
}
