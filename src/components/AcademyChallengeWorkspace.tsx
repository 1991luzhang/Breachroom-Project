import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  FileText,
  History,
  Lightbulb,
  ListChecks,
  Loader2,
  Network,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  RotateCcw,
  Send,
  Star,
  XCircle,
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
  TutorSelectedEvidence,
} from '../types/game';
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
import { AskGeminiButton } from './AskGeminiButton';
import { AskGeminiPanel } from './AskGeminiPanel';
import { EvidenceExplorer } from './EvidenceExplorer';
import { InvestigationNotebook } from './InvestigationReportForm';
import { NetworkTopologyViewer } from './NetworkTopologyViewer';
import {
  buildAcademySolutionAnalysis,
  SolutionAndAnalysisSection,
} from './SolutionAndAnalysisSection';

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
  onOpenChallenge,
  onRequestSignIn,
}: AcademyChallengeWorkspaceProps) {
  const { user } = useAuth();
  const scopeUid = user?.uid ?? null;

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
  const [workspaceTab, setWorkspaceTab] = useState<'evidence' | 'topology' | 'report' | 'notes'>(
    'evidence'
  );
  const [desktopMainView, setDesktopMainView] = useState<'evidence' | 'topology'>('evidence');
  const [desktopSidePanel, setDesktopSidePanel] = useState<'report' | 'notes' | 'hidden'>('report');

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
    setWorkspaceTab('evidence');
    setDesktopMainView('evidence');
    setDesktopSidePanel('report');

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
    setWorkspaceTab('evidence');
    setDesktopMainView('evidence');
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
      <div
        key={field.id}
        className="space-y-2 pb-4 border-b border-slate-200 dark:border-slate-800/75 last:border-b-0 last:pb-0"
      >
        <div className="flex items-start justify-between gap-2">
          <label
            htmlFor={`academy-field-${field.id}`}
            className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug"
          >
            {field.label}
          </label>
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            {fieldEval ? `${fieldEval.scorePercent}%` : `${field.weight} pts`}
          </span>
        </div>

        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{field.prompt}</p>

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

        {field.formatExample && (
          <p className="text-[11px] text-slate-500 font-mono">
            Format example: {field.formatExample}
          </p>
        )}

        {fieldEval &&
          (modifiedAfterEvalIds.includes(field.id) ? (
            <div className="text-[11px] px-2.5 py-1.5 rounded-md border bg-slate-100 dark:bg-slate-900/70 border-slate-300 dark:border-slate-700/80 text-slate-700 dark:text-slate-300">
              Modified since last check — re-submit to verify your updated response.
            </div>
          ) : (
            <div
              className={`text-[11px] px-2.5 py-1.5 rounded-md border ${
                fieldEval.status === 'correct'
                  ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                  : fieldEval.status === 'partial'
                    ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                    : fieldEval.status === 'missing'
                      ? 'bg-amber-50 dark:bg-slate-900/90 border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-200'
                      : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              }`}
            >
              <span className="font-semibold uppercase tracking-wide mr-1.5">
                {fieldEval.status === 'correct'
                  ? 'Verified:'
                  : fieldEval.status === 'partial'
                    ? 'Partial:'
                    : fieldEval.status === 'missing'
                      ? 'Missing:'
                      : 'Incorrect:'}
              </span>
              {fieldEval.feedback}
            </div>
          ))}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="max-w-xl mx-auto my-14 bg-white dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3 shadow-xs dark:shadow-none">
        <Loader2 className="w-6 h-6 text-sky-600 dark:text-sky-400 animate-spin mx-auto" />
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Loading {challengeSummary.title}...
        </p>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Preparing {challengeSummary.artifactCount} forensic investigation artifacts and topology.
        </p>
      </div>
    );
  }

  if (loadError || !challenge) {
    return (
      <div className="max-w-xl mx-auto my-10 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 rounded-xl p-6 space-y-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-rose-900 dark:text-rose-100">
              Unable to Load Academy Challenge
            </h2>
            <p className="text-xs text-rose-800 dark:text-rose-200/90">
              {loadError || 'Challenge not found.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onBackToHub}
          className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Academy
        </button>
      </div>
    );
  }

  const hasTopology = Boolean(challenge.topology && challenge.topology.nodes.length > 0);
  const hintsRevealedCount = currentProgress.revealedHintIndexes.length;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Top Challenge Header */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-slate-200 dark:border-slate-800/80">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackToHub();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Academy Catalog
            </button>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-sky-700 dark:text-sky-400 font-medium">{challenge.topicTitle}</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono text-slate-700 dark:text-slate-300">
              #{challenge.orderInTopic}/10 · {challenge.difficulty} · {challenge.incidentId}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
              {challenge.title}
            </h1>
            {currentProgress.completed ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Completed
              </span>
            ) : currentProgress.status === 'in_progress' ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                In Progress
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400">
                Not Started
              </span>
            )}
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">
            {challenge.environment} · {challenge.severity} Severity · ~{challenge.estimatedMinutes}m · Untimed · Unlimited Retries
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {user && user.emailVerified && cloudSyncStatus !== 'idle' && (
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border ${
                  cloudSyncStatus === 'error'
                    ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-700/60 text-rose-700 dark:text-rose-200'
                    : cloudSyncStatus === 'syncing'
                      ? 'bg-sky-50 dark:bg-slate-900 border-sky-200 dark:border-sky-500/40 text-sky-700 dark:text-sky-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-emerald-700 dark:text-emerald-300/90'
                }`}
              >
                {cloudSyncStatus === 'syncing' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Syncing…</span>
                  </>
                ) : cloudSyncStatus === 'error' ? (
                  <>
                    <CloudOff className="w-3.5 h-3.5" />
                    <span>Sync Failed</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Cloud Synced</span>
                  </>
                )}
              </span>
              {cloudSyncStatus === 'error' && (
                <button
                  type="button"
                  onClick={onRetryCloudSync}
                  title={cloudSyncError ?? 'Retry Cloud Sync'}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleToggleFavorite}
            aria-pressed={currentProgress.favorite}
            title={currentProgress.favorite ? 'Remove favorite' : 'Favorite challenge'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
              currentProgress.favorite
                ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <Star
              className={`w-3.5 h-3.5 ${currentProgress.favorite ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`}
            />
            <span>{currentProgress.favorite ? 'Favorited' : 'Favorite'}</span>
          </button>

          <AskGeminiButton
            active={showTutor}
            onClick={() => {
              soundFX.click();
              setShowTutor((prev) => !prev);
            }}
          />
        </div>
      </header>

      {/* Progress & Attempt History Strip (preserving first & best attempt separately) */}
      {(currentProgress.attemptsCount > 0 || currentProgress.completed) && (
        <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs shadow-xs dark:shadow-none">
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Practice Again
            </button>
          )}
          {practiceMode && (
            <span className="text-xs font-medium text-sky-700 dark:text-sky-300">
              Practice Replay Active — your best &amp; first attempt records remain preserved
            </span>
          )}
        </div>
      )}

      {/* Incident Briefing & Learning Objectives */}
      <section className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-3 shadow-xs dark:shadow-none">
        <div className="space-y-1.5">
          <h2 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-400">
            Incident Briefing
          </h2>
          <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
            {challenge.briefing}
          </p>
        </div>

        <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-1">
          <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
            Investigation Objective
          </h3>
          <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
            {challenge.objective}
          </p>
        </div>

        <details className="pt-2 border-t border-slate-200 dark:border-slate-800/70 group">
          <summary className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer list-none inline-flex items-center gap-1.5 select-none">
            <Award className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>Learning Objectives ({challenge.learningObjectives.length})</span>
            <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5">
            {challenge.learningObjectives.map((obj, idx) => (
              <li key={`obj-${idx}`}>{obj}</li>
            ))}
          </ul>
        </details>
      </section>

      {/* Progressive Free Hints Drawer (No Score/Quota Penalty) */}
      <section className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl p-3.5 sm:p-4 space-y-2.5 shadow-xs dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span className="font-semibold text-slate-900 dark:text-slate-200">
              Progressive Hints ({hintsRevealedCount}/{challenge.hintsTotal})
            </span>
            <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">
              · Free learning guidance (no score penalty)
            </span>
          </div>
          <button
            type="button"
            disabled={revealingHint || hintsRevealedCount >= challenge.hintsTotal}
            onClick={() => void handleRevealNextHint()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-amber-50 dark:bg-amber-500/15 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-45 border border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-200 rounded-lg transition-colors"
          >
            {revealingHint ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Loading Hint...
              </>
            ) : hintsRevealedCount >= challenge.hintsTotal ? (
              'All Hints Revealed'
            ) : (
              `Reveal Hint ${hintsRevealedCount + 1}`
            )}
          </button>
        </div>

        {hintError && <p className="text-xs text-rose-700 dark:text-rose-300">{hintError}</p>}

        {currentProgress.revealedHints.length > 0 && (
          <ol className="space-y-1.5 pt-1">
            {currentProgress.revealedHints.map((hint, idx) => (
              <li
                key={`hint-${idx}`}
                className="text-xs text-amber-950 dark:text-amber-100/90 bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/40 rounded-lg px-3 py-2 leading-relaxed"
              >
                <span className="font-mono font-semibold text-amber-800 dark:text-amber-300 mr-1.5">
                  Hint {idx + 1}:
                </span>
                {hint}
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Mobile Tab Switcher */}
      <div
        role="tablist"
        aria-label="Workspace panels"
        className="flex lg:hidden items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'evidence'}
          onClick={() => {
            soundFX.click();
            setWorkspaceTab('evidence');
          }}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors ${
            workspaceTab === 'evidence'
              ? 'bg-sky-500 text-slate-950'
              : 'text-slate-700 dark:text-slate-300'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          Evidence
        </button>
        {hasTopology && (
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'topology'}
            onClick={() => {
              soundFX.click();
              setWorkspaceTab('topology');
            }}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors ${
              workspaceTab === 'topology'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <Network className="w-3.5 h-3.5" />
            Topology
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'report'}
          onClick={() => {
            soundFX.click();
            setWorkspaceTab('report');
          }}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors ${
            workspaceTab === 'report'
              ? 'bg-sky-500 text-slate-950'
              : 'text-slate-700 dark:text-slate-300'
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          Findings
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'notes'}
          onClick={() => {
            soundFX.click();
            setWorkspaceTab('notes');
          }}
          className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors ${
            workspaceTab === 'notes'
              ? 'bg-sky-500 text-slate-950'
              : 'text-slate-700 dark:text-slate-300'
          }`}
        >
          <NotebookPen className="w-3.5 h-3.5" />
          Notes
        </button>
      </div>

      {/* Desktop View Bar */}
      <div className="hidden lg:flex w-full items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Primary investigation view"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={desktopMainView === 'evidence'}
            onClick={() => {
              soundFX.click();
              setDesktopMainView('evidence');
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors ${
              desktopMainView === 'evidence'
                ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
            }`}
          >
            <FileText className="w-3.5 h-3.5" />
            Evidence ({challenge.evidence.length})
          </button>
          {hasTopology && (
            <button
              type="button"
              role="tab"
              aria-selected={desktopMainView === 'topology'}
              onClick={() => {
                soundFX.click();
                setDesktopMainView('topology');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors ${
                desktopMainView === 'topology'
                  ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Topology
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Side panel controls"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <button
            type="button"
            aria-pressed={desktopSidePanel === 'report'}
            onClick={() => {
              soundFX.click();
              setDesktopSidePanel((cur) => (cur === 'report' ? 'hidden' : 'report'));
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors ${
              desktopSidePanel === 'report'
                ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            Investigation Tasks
          </button>
          <button
            type="button"
            aria-pressed={desktopSidePanel === 'notes'}
            onClick={() => {
              soundFX.click();
              setDesktopSidePanel((cur) => (cur === 'notes' ? 'hidden' : 'notes'));
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors ${
              desktopSidePanel === 'notes'
                ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
            }`}
          >
            <NotebookPen className="w-3.5 h-3.5" />
            Notes
          </button>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setDesktopSidePanel((cur) => (cur === 'hidden' ? 'report' : 'hidden'));
            }}
            aria-label={desktopSidePanel === 'hidden' ? 'Show side panel' : 'Hide side panel'}
            className="p-1.5 min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100 transition-colors"
          >
            {desktopSidePanel === 'hidden' ? (
              <PanelRightOpen className="w-3.5 h-3.5" />
            ) : (
              <PanelRightClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div
          className={`space-y-5 min-w-0 ${
            desktopSidePanel === 'hidden' ? 'lg:col-span-12' : 'lg:col-span-7 xl:col-span-8'
          }`}
        >
          <div
            ref={evidenceSectionRef}
            className={`${workspaceTab === 'evidence' ? 'block' : 'hidden'} ${
              desktopMainView === 'evidence' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <EvidenceExplorer
              evidence={challenge.evidence}
              activeArtifactId={activeArtifactId}
              onSelectArtifact={setActiveArtifactId}
              bookmarkedIds={bookmarkedEvidenceIds}
              onToggleBookmark={handleToggleBookmark}
              markedLines={markedLines}
              onToggleMarkLine={handleToggleMarkLine}
              expanded={desktopSidePanel === 'hidden'}
              onToggleExpanded={() =>
                setDesktopSidePanel((cur) => (cur === 'hidden' ? 'report' : 'hidden'))
              }
              onAskGeminiAboutEvidence={(ev) => {
                setTutorSelectedEvidence(ev);
                setShowTutor(true);
              }}
              focusTarget={evidenceFocusTarget}
            />
          </div>

          {hasTopology && challenge.topology && (
            <div
              className={`${workspaceTab === 'topology' ? 'block' : 'hidden'} ${
                desktopMainView === 'topology' ? 'lg:block' : 'lg:hidden'
              }`}
            >
              <NetworkTopologyViewer
                topology={challenge.topology}
                evidence={challenge.evidence}
                onInspectEvidence={(artifactId) => handleJumpToArtifact({ artifactId })}
              />
            </div>
          )}
        </div>

        {/* Side Panel: Structured Investigation Tasks & Notebook */}
        <div
          className={`space-y-4 min-w-0 ${
            desktopSidePanel === 'hidden' ? 'lg:hidden' : 'lg:col-span-5 xl:col-span-4'
          }`}
        >
          <div
            className={`${workspaceTab === 'report' ? 'block' : 'hidden'} ${
              desktopSidePanel === 'report' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <form
              onSubmit={(e) => void handleSubmit(e)}
              className="bg-white dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs dark:shadow-none"
            >
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800/80">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Investigation Findings
                  </h2>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Passing score: 80%+ · Deterministic server validation
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                {challenge.investigationFields.map(renderFieldInput)}
              </div>

              {submitError && (
                <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 rounded-lg px-3 py-2 text-xs text-rose-800 dark:text-rose-200">
                  {submitError}
                </div>
              )}

              <div className="pt-2 flex flex-col gap-2">
                <button
                  type="submit"
                  disabled={submitting || !hasAnyAnswerInput}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Validating Findings...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      {practiceMode
                        ? 'Submit Practice Attempt'
                        : currentProgress.attemptsCount > 0
                          ? 'Re-submit Findings'
                          : 'Submit Investigation'}
                    </>
                  )}
                </button>

                {!isSolutionUnlocked && (
                  confirmRevealSolution ? (
                    <div className="bg-amber-50 dark:bg-slate-950 border border-amber-300 dark:border-amber-700/50 rounded-lg p-3 space-y-2 text-xs">
                      <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                        Reveal the official solution and analysis? Reviewing the solution marks this challenge as Completed with zero penalty, and you can still practice or submit attempts anytime.
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={revealingSolution}
                          onClick={() => void handleConfirmViewSolution()}
                          className="px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-md transition-colors"
                        >
                          {revealingSolution ? 'Unlocking...' : 'Confirm View Solution'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRevealSolution(false)}
                          className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-md transition-colors"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setConfirmRevealSolution(true);
                      }}
                      className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-lg transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      View Official Solution
                    </button>
                  )
                )}
              </div>
            </form>
          </div>

          <div
            className={`${workspaceTab === 'notes' ? 'block' : 'hidden'} ${
              desktopSidePanel === 'notes' ? 'lg:block' : 'lg:hidden'
            }`}
          >
            <InvestigationNotebook
              inputId="academy-notebook-input"
              notes={notes}
              onChangeNotes={setNotes}
            />
          </div>
        </div>
      </div>

      {/* Deterministic Grading Results & Solution Breakdown */}
      {(evaluation || unlockedSolution) && (
        <section
          ref={resultsRef}
          aria-label="Evaluation and solution analysis"
          className={`rounded-xl border p-4 sm:p-5 space-y-4 ${
            evaluation?.correct
              ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60'
              : evaluation
                ? 'bg-amber-50/70 dark:bg-amber-950/20 border-amber-200 dark:border-amber-800/60'
                : 'bg-white dark:bg-slate-900/75 border-slate-200 dark:border-slate-800'
          }`}
        >
          {evaluation && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {evaluation.correct ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <h3 className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100">
                    {evaluation.correct
                      ? 'Challenge Solved'
                      : evaluation.criticalGateFailed
                        ? 'Critical Criteria Not Met — Retry Anytime'
                        : evaluation.scorePercent === 0
                          ? 'Investigation Needs Revision — Retry Anytime'
                          : 'Partial Investigation — Retry Anytime'}
                  </h3>
                </div>
                <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  Score: {evaluation.scorePercent}%
                </span>
              </div>

              <p className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                {evaluation.feedbackSummary}
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {evaluation.whatYouGotRight.length > 0 && (
                  <div className="bg-white dark:bg-slate-950/60 border border-emerald-200 dark:border-emerald-900/50 rounded-lg p-3 space-y-1.5">
                    <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      Verified Findings
                    </h4>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                      {evaluation.whatYouGotRight.map((item, idx) => (
                        <li key={`right-${idx}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {evaluation.whatYouMissed.length > 0 && (
                  <div className="bg-white dark:bg-slate-950/60 border border-amber-200 dark:border-amber-900/50 rounded-lg p-3 space-y-1.5">
                    <h4 className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                      Needs Review
                    </h4>
                    <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-4">
                      {evaluation.whatYouMissed.map((item, idx) => (
                        <li key={`missed-${idx}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {unlockedSolution && (
            <div className="space-y-3 pt-1">
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-[0.06em] text-sky-700 dark:text-sky-400">
                  Canonical Investigation Answers
                </h4>
                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {challenge.investigationFields.map((f) => {
                    const ans = unlockedSolution.canonicalAnswersByField[f.id];
                    const formatted = Array.isArray(ans) ? ans.join(', ') : ans;
                    return (
                      <div
                        key={`canon-${f.id}`}
                        className="bg-white dark:bg-slate-900/70 border border-slate-200/80 dark:border-transparent rounded px-2.5 py-1.5"
                      >
                        <dt className="text-slate-500 dark:text-slate-400 text-[11px]">{f.label}</dt>
                        <dd className="font-mono text-emerald-700 dark:text-emerald-300 break-words mt-0.5">
                          {formatted}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              </div>

              <SolutionAndAnalysisSection
                analysis={buildAcademySolutionAnalysis(challenge, unlockedSolution)}
                variant="standalone"
                onSelectEvidence={(artifactId) => handleJumpToArtifact({ artifactId })}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
            <button
              type="button"
              onClick={onBackToHub}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors"
            >
              <History className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              Back to Topic Catalog
            </button>
            {nextChallengeSummary && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onOpenChallenge(nextChallengeSummary.challengeId);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors"
              >
                <span>Next: {nextChallengeSummary.title}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </section>
      )}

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
        onRequestSignIn={onRequestSignIn}
        onClose={() => setShowTutor(false)}
      />
    </div>
  );
}
