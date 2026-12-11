import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  FileSearch,
  FileText,
  GraduationCap,
  HelpCircle,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  Network,
  NotebookPen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Timer,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  ALL_DYNAMIC_DOMAINS,
  DIFFICULTY_METADATA,
  DYNAMIC_DOMAIN_CATEGORIES,
  getCategoryForDomain,
  pickRandomDynamicDomain,
} from '../data/dynamicDomains';
import type {
  AccountEntitlement,
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengeStats,
  DynamicSessionDraft,
  EvaluationResultStatus,
  PlayMode,
  RubricCategoryAssessment,
  StructuredReportDraft,
} from '../types/game';
import {
  EMPTY_DYNAMIC_STATS,
  fetchAccountEntitlements,
  fetchDynamicStats,
  generateDynamicChallenge,
  giveUpDynamicChallenge,
  loadLocalDynamicStats,
  recordLocalDynamicStats,
  revealDynamicChallengeHint,
  submitDynamicChallengeAnswer,
} from '../utils/dynamicChallenges';
import { soundFX } from '../utils/sound';
import { EvidenceExplorer } from './EvidenceExplorer';
import {
  composeStructuredReport,
  EMPTY_STRUCTURED_REPORT,
  InvestigationNotebook,
  InvestigationReportForm,
} from './InvestigationReportForm';
import { NetworkTopologyViewer } from './NetworkTopologyViewer';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

type MobileWorkspaceTab = 'evidence' | 'topology' | 'report' | 'notes';

export const INITIAL_DYNAMIC_DRAFT: DynamicSessionDraft = {
  difficulty: 'Easy',
  selectedDomain: 'Any Domain',
  playMode: 'learning',
  challenge: null,
  answer: '',
  answerFormat: 'freeform',
  structuredReport: { ...EMPTY_STRUCTURED_REPORT },
  notes: '',
  bookmarkedEvidenceIds: [],
  markedLines: {},
  evaluation: null,
  elapsedSeconds: 0,
};

interface Props {
  muted: boolean;
  onToggleMute: () => void;
  onBackHome: () => void;
  onSwitchToCampaign?: () => void;
  onRequestSignIn: () => void;
  draft?: DynamicSessionDraft;
  onDraftChange?: React.Dispatch<React.SetStateAction<DynamicSessionDraft>>;
  stats?: DynamicChallengeStats;
  onStatsChange?: (stats: DynamicChallengeStats) => void;
}

function getResultMeta(
  status: EvaluationResultStatus,
  solutionViewed: boolean
): {
  label: string;
  headline: string;
  borderClass: string;
  badgeClass: string;
  iconBoxClass: string;
  textClass: string;
} {
  if (status === 'correct') {
    return {
      label: 'Correct',
      headline: 'Investigation Verified',
      borderClass: 'border-emerald-700/70',
      badgeClass: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300',
      iconBoxClass: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400',
      textClass: 'text-emerald-400',
    };
  }
  if (status === 'partially_correct') {
    return {
      label: 'Partially Correct',
      headline: solutionViewed
        ? 'Partial Credit — Solution Guide Reviewed'
        : 'Partial Assessment — Revision Available',
      borderClass: 'border-amber-700/70',
      badgeClass: 'bg-amber-500/20 border-amber-500/50 text-amber-300',
      iconBoxClass: 'bg-amber-500/20 border-amber-500/50 text-amber-400',
      textClass: 'text-amber-400',
    };
  }
  return {
    label: 'Incorrect',
    headline: solutionViewed
      ? 'Solution Guide Reviewed'
      : 'Needs Further Investigation — Review & Retry',
    borderClass: 'border-rose-700/70',
    badgeClass: 'bg-rose-500/20 border-rose-500/50 text-rose-300',
    iconBoxClass: 'bg-rose-500/20 border-rose-500/50 text-rose-400',
    textClass: 'text-rose-400',
  };
}

function getRubricAssessmentStyles(assessment: RubricCategoryAssessment['assessment']) {
  switch (assessment) {
    case 'strong':
      return {
        label: 'Strong',
        textClass: 'text-emerald-400',
        barClass: 'bg-emerald-500',
      };
    case 'partial':
      return {
        label: 'Partial',
        textClass: 'text-amber-400',
        barClass: 'bg-amber-500',
      };
    case 'incorrect':
      return {
        label: 'Incorrect',
        textClass: 'text-rose-400',
        barClass: 'bg-rose-500',
      };
    case 'missing':
    default:
      return {
        label: 'Missing',
        textClass: 'text-slate-400',
        barClass: 'bg-slate-600',
      };
  }
}

export function DynamicChallengeWorkspace({
  muted,
  onToggleMute,
  onBackHome,
  onSwitchToCampaign,
  onRequestSignIn,
  draft,
  onDraftChange,
  stats,
  onStatsChange,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const [uncontrolledDraft, setUncontrolledDraft] = useState<DynamicSessionDraft>(
    INITIAL_DYNAMIC_DRAFT
  );
  const [uncontrolledStats, setUncontrolledStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats()
  );

  const activeDraft = draft ?? uncontrolledDraft;
  const setActiveDraft = onDraftChange ?? setUncontrolledDraft;
  const dynamicStats = stats ?? uncontrolledStats;
  const setDynamicStats = onStatsChange ?? setUncontrolledStats;

  const {
    difficulty,
    selectedDomain,
    challenge,
    answer,
    evaluation,
    elapsedSeconds,
  } = activeDraft;
  const playMode: PlayMode = activeDraft.playMode ?? 'learning';
  const answerFormat = activeDraft.answerFormat ?? 'freeform';
  const structuredReport: StructuredReportDraft =
    activeDraft.structuredReport ?? EMPTY_STRUCTURED_REPORT;
  const notes = activeDraft.notes ?? '';
  const bookmarkedEvidenceIds = activeDraft.bookmarkedEvidenceIds ?? [];
  const markedLines = activeDraft.markedLines ?? {};

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    const matched = getCategoryForDomain(selectedDomain);
    return matched ? matched.id : 'all';
  });
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(
    challenge?.evidence[0]?.id ?? null
  );
  const [evidenceExpanded, setEvidenceExpanded] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>('evidence');

  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [revealingHint, setRevealingHint] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewingSolution, setViewingSolution] = useState(false);
  const [confirmViewSolution, setConfirmViewSolution] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [entitlement, setEntitlement] = useState<AccountEntitlement | null>(null);

  const evaluationRef = useRef<HTMLDivElement | null>(null);

  const isCompleted = Boolean(
    evaluation &&
      (evaluation.completed || evaluation.gaveUp || evaluation.canRetry === false)
  );

  const hasTopology = Boolean(
    challenge?.topology && challenge.topology.nodes.length >= 2
  );

  useEffect(() => {
    if (!challenge) {
      setActiveArtifactId(null);
      return;
    }
    const exists = challenge.evidence.some((ev) => ev.id === activeArtifactId);
    if (!exists) {
      setActiveArtifactId(challenge.evidence[0]?.id ?? null);
    }
  }, [challenge?.sessionId, challenge?.evidence, activeArtifactId]);

  useEffect(() => {
    if (mobileTab === 'topology' && !hasTopology) {
      setMobileTab('evidence');
    }
  }, [mobileTab, hasTopology]);

  const refreshDynamicMetadata = useCallback(async () => {
    try {
      const token = await getFreshToken();
      const [entResult, statsResult] = await Promise.allSettled([
        fetchAccountEntitlements(token),
        fetchDynamicStats(token),
      ]);
      if (entResult.status === 'fulfilled') {
        setEntitlement(entResult.value);
      }
      if (statsResult.status === 'fulfilled') {
        setDynamicStats(statsResult.value);
      } else {
        setDynamicStats(loadLocalDynamicStats());
      }
    } catch {
      // Non-blocking quota & stats fetch
    }
  }, [getFreshToken, setDynamicStats]);

  useEffect(() => {
    void refreshDynamicMetadata();
  }, [refreshDynamicMetadata, user?.uid]);

  useEffect(() => {
    if (!challenge || isCompleted || playMode !== 'timed') return;
    const timer = window.setInterval(() => {
      setActiveDraft((prev) =>
        prev.challenge ? { ...prev, elapsedSeconds: prev.elapsedSeconds + 1 } : prev
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge?.sessionId, isCompleted, playMode, setActiveDraft]);

  const scrollToEvaluation = () => {
    window.setTimeout(() => {
      evaluationRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const isDifficultyAllowed =
    !entitlement || entitlement.allowedDifficulties.includes(difficulty);

  const visibleDomainCategories = useMemo(() => {
    if (selectedCategoryId === 'all') return DYNAMIC_DOMAIN_CATEGORIES;
    return DYNAMIC_DOMAIN_CATEGORIES.filter((cat) => cat.id === selectedCategoryId);
  }, [selectedCategoryId]);

  const handleSelectCategory = (categoryId: string) => {
    soundFX.click();
    setSelectedCategoryId(categoryId);
    if (categoryId !== 'all') {
      const cat = DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === categoryId);
      if (
        cat &&
        selectedDomain !== 'Any Domain' &&
        selectedDomain !== 'Random Domain' &&
        !cat.domains.includes(selectedDomain)
      ) {
        setActiveDraft((prev) => ({ ...prev, selectedDomain: cat.domains[0] }));
      }
    }
  };

  const handleGenerate = async () => {
    soundFX.click();
    setGenerating(true);
    setGenError(null);
    setHintError(null);
    setSubmitError(null);
    setConfirmViewSolution(false);

    try {
      const token = await getFreshToken();
      let domainToRequest = selectedDomain === 'Any Domain' ? undefined : selectedDomain;
      if (selectedDomain === 'Random Domain') {
        domainToRequest = pickRandomDynamicDomain(
          selectedCategoryId === 'all' ? undefined : selectedCategoryId
        );
      } else if (selectedDomain === 'Any Domain' && selectedCategoryId !== 'all') {
        domainToRequest = pickRandomDynamicDomain(selectedCategoryId);
      }

      const next = await generateDynamicChallenge(
        {
          difficulty,
          domain: domainToRequest,
        },
        token
      );
      setActiveDraft((prev) => ({
        ...prev,
        challenge: next,
        answer: '',
        structuredReport: { ...EMPTY_STRUCTURED_REPORT },
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        evaluation: null,
        elapsedSeconds: 0,
      }));
      setActiveArtifactId(next.evidence[0]?.id ?? null);
      setMobileTab('evidence');
      setEvidenceExpanded(false);
      void refreshDynamicMetadata();
    } catch (err) {
      soundFX.error();
      setGenError(
        err instanceof Error ? err.message : 'Unable to generate a dynamic challenge.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleRevealHint = async () => {
    if (
      !challenge ||
      challenge.hintsRevealed >= challenge.hintsTotal ||
      revealingHint ||
      isCompleted
    ) {
      return;
    }
    soundFX.click();
    setRevealingHint(true);
    setHintError(null);
    try {
      const token = await getFreshToken();
      const res = await revealDynamicChallengeHint(challenge.sessionId, token);
      soundFX.hint();
      setActiveDraft((prev) =>
        prev.challenge
          ? {
              ...prev,
              challenge: {
                ...prev.challenge,
                hintsRevealed: res.hintsRevealed,
                revealedHints: res.revealedHints,
              },
            }
          : prev
      );
    } catch (err) {
      soundFX.error();
      setHintError(err instanceof Error ? err.message : 'Unable to reveal hint.');
    } finally {
      setRevealingHint(false);
    }
  };

  const getEffectiveSubmissionAnswer = () =>
    answerFormat === 'structured'
      ? composeStructuredReport(structuredReport)
      : answer.trim();

  const performSubmit = async () => {
    if (!challenge || isCompleted || submitting || viewingSolution) return;
    const trimmed = getEffectiveSubmissionAnswer();
    if (!trimmed) {
      soundFX.error();
      setSubmitError('Write your investigation findings before submitting.');
      return;
    }

    soundFX.click();
    setSubmitting(true);
    setSubmitError(null);
    setConfirmViewSolution(false);

    try {
      const token = await getFreshToken();
      const result = await submitDynamicChallengeAnswer(
        challenge.sessionId,
        { answer: trimmed },
        token
      );
      setActiveDraft((prev) => ({
        ...prev,
        evaluation: result,
        challenge: prev.challenge
          ? {
              ...prev.challenge,
              attemptsUsed: result.attemptsUsed ?? (prev.challenge.attemptsUsed ?? 0) + 1,
              maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
              attemptsRemaining: result.attemptsRemaining ?? 0,
            }
          : prev.challenge,
      }));

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result));
      }

      if (result.correct) {
        soundFX.unlock();
      } else {
        soundFX.hint();
      }
      scrollToEvaluation();
    } catch (err) {
      soundFX.error();
      setSubmitError(
        err instanceof Error
          ? `${err.message} Your answer has been preserved so you can retry.`
          : 'Unable to evaluate your answer right now. Your answer has been preserved so you can retry.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performSubmit();
  };

  const handleConfirmViewSolution = async () => {
    if (!challenge || isCompleted || submitting || viewingSolution) return;
    soundFX.click();
    setConfirmViewSolution(false);
    setViewingSolution(true);
    setSubmitError(null);

    try {
      const token = await getFreshToken();
      const result = await giveUpDynamicChallenge(challenge.sessionId, token);
      setActiveDraft((prev) => ({
        ...prev,
        evaluation: result,
        challenge: prev.challenge
          ? {
              ...prev.challenge,
              attemptsUsed: result.attemptsUsed ?? prev.challenge.attemptsUsed ?? 0,
              maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
              attemptsRemaining: 0,
            }
          : prev.challenge,
      }));

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result));
      }

      soundFX.hint();
      scrollToEvaluation();
    } catch (err) {
      soundFX.error();
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to load the technical solution right now. Please try again.'
      );
    } finally {
      setViewingSolution(false);
    }
  };

  const handleToggleBookmark = (evidenceId: string) => {
    setActiveDraft((prev) => {
      const current = prev.bookmarkedEvidenceIds ?? [];
      const next = current.includes(evidenceId)
        ? current.filter((id) => id !== evidenceId)
        : [...current, evidenceId];
      return { ...prev, bookmarkedEvidenceIds: next };
    });
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
    setActiveDraft((prev) => {
      const map = prev.markedLines ?? {};
      const existing = map[artifactId] ?? [];
      const nextList = existing.includes(lineNumber)
        ? existing.filter((n) => n !== lineNumber)
        : [...existing, lineNumber].sort((a, b) => a - b);
      return {
        ...prev,
        markedLines: {
          ...map,
          [artifactId]: nextList,
        },
      };
    });
  };

  const handleInspectEvidenceFromTopology = (evidenceId: string) => {
    setActiveArtifactId(evidenceId);
    setMobileTab('evidence');
  };

  const maxAttempts = evaluation?.maxAttempts ?? challenge?.maxAttempts ?? 3;
  const attemptsUsed = evaluation?.attemptsUsed ?? challenge?.attemptsUsed ?? 0;
  const attemptsRemaining =
    evaluation?.attemptsRemaining ??
    challenge?.attemptsRemaining ??
    Math.max(0, maxAttempts - attemptsUsed);

  const resolvedStatus: EvaluationResultStatus | null = evaluation
    ? evaluation.resultStatus ??
      (evaluation.correct
        ? 'correct'
        : (evaluation.scorePercent ?? 0) >= 25
        ? 'partially_correct'
        : 'incorrect')
    : null;
  const resultMeta = resolvedStatus
    ? getResultMeta(resolvedStatus, Boolean(evaluation?.gaveUp))
    : null;
  const whatYouGotRight = evaluation
    ? evaluation.whatYouGotRight ?? evaluation.keyPointsCovered ?? []
    : [];
  const whatYouMissed = evaluation
    ? evaluation.whatYouMissed ?? evaluation.keyPointsMissed ?? []
    : [];
  const recommendedNextSteps = evaluation?.recommendedNextSteps ?? [];
  const unsupportedAssumptions = evaluation?.unsupportedAssumptions ?? [];
  const dangerousRecommendations = evaluation?.dangerousRecommendations ?? [];
  const rubricBreakdown = evaluation?.rubricBreakdown ?? [];
  const solutionBreakdown = isCompleted ? evaluation?.solutionBreakdown ?? null : null;

  const safeStats = dynamicStats ?? EMPTY_DYNAMIC_STATS;

  return (
    <div className="space-y-6">
      {/* Top Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>

            {onSwitchToCampaign && (
              <>
                <span className="text-slate-700" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onSwitchToCampaign();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
                >
                  Switch to Campaign Mode
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-sky-400 font-semibold">Dynamic Challenge Mode</span>
            <span aria-hidden="true">·</span>
            <span className="text-slate-300">
              {playMode === 'learning' ? 'Learning Mode (No Timer)' : 'Timed Mode'}
            </span>
            {entitlement && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {entitlement.unlimitedQuota || entitlement.tier === 'developer' ? (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      <span className="text-emerald-300 font-semibold">Unlimited</span>
                    </>
                  ) : (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      {Math.max(0, (entitlement.dailyLimit ?? 0) - entitlement.dailyUsed)} /{' '}
                      {entitlement.dailyLimit ?? 0} available today
                    </>
                  )}
                </span>
              </>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 break-words">
            {challenge ? challenge.title : 'AI-Generated Incident Lab'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {challenge && (
            <>
              {playMode === 'timed' && (
                <div
                  aria-label="Elapsed challenge timer"
                  className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] bg-slate-900 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 tabular-nums"
                >
                  <Clock className="w-3.5 h-3.5 text-sky-400" />
                  <span>{formatDuration(elapsedSeconds)}</span>
                </div>
              )}

              <button
                type="button"
                onClick={handleRevealHint}
                disabled={
                  revealingHint ||
                  challenge.hintsRevealed >= challenge.hintsTotal ||
                  isCompleted
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {revealingHint
                  ? 'Unlocking Hint...'
                  : challenge.hintsRevealed >= challenge.hintsTotal
                  ? 'All Hints Shown'
                  : `Reveal Hint (${challenge.hintsRevealed}/${challenge.hintsTotal})`}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors"
          >
            {muted ? (
              <VolumeX className="w-4 h-4 text-slate-500" />
            ) : (
              <Volume2 className="w-4 h-4 text-sky-400" />
            )}
          </button>
        </div>
      </div>

      {/* Dynamic Challenge Scorecard */}
      <section
        aria-label="Dynamic Challenge Mode Scorecard"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4 bg-slate-900/80 border border-slate-800 rounded-xl p-5"
      >
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Challenges Attempted</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {safeStats.challengesAttempted}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Challenges Solved</p>
          <p className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
            {safeStats.challengesSolved}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Dynamic Challenge Points</p>
          <p className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
            {safeStats.totalPoints.toLocaleString()}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Average Evaluation Score</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {safeStats.averageScorePercent}%
          </p>
        </div>
      </section>

      {/* Scenario Generator Controls: Difficulty, Play Mode, Categorized Domains */}
      <section
        aria-label="Challenge configuration"
        className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            {/* Difficulty selector */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-400">Difficulty</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {DIFFICULTY_METADATA[difficulty].artifactsRange}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                {DIFFICULTIES.map((level) => {
                  const locked =
                    entitlement && !entitlement.allowedDifficulties.includes(level);
                  return (
                    <button
                      key={level}
                      type="button"
                      disabled={generating}
                      onClick={() => {
                        soundFX.click();
                        setActiveDraft((prev) => ({ ...prev, difficulty: level }));
                      }}
                      className={`inline-flex items-center gap-1 px-3 py-2 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        difficulty === level
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : locked
                          ? 'text-slate-500 hover:text-slate-300'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {locked && <Lock className="w-3 h-3" />}
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Play Mode selector */}
            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-slate-400">Session Mode</span>
              <div
                role="group"
                aria-label="Dynamic session play mode"
                className="inline-flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveDraft((prev) => ({ ...prev, playMode: 'learning' }));
                  }}
                  aria-pressed={playMode === 'learning'}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    playMode === 'learning'
                      ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  Learning Mode
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveDraft((prev) => ({ ...prev, playMode: 'timed' }));
                  }}
                  aria-pressed={playMode === 'timed'}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    playMode === 'timed'
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  <Timer className="w-3.5 h-3.5" />
                  Timed Mode
                </button>
              </div>
            </div>
          </div>

          {/* Primary generate action */}
          <div className="flex flex-wrap items-center gap-2.5">
            {!user && !isDifficultyAllowed && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In for {difficulty}
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating || !isDifficultyAllowed}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating Challenge...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Generate Challenge
                </>
              )}
            </button>
          </div>
        </div>

        {/* Categorized Domain Picker */}
        <div className="pt-4 border-t border-slate-800/80 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">
              Domain Category &amp; Specialization ({ALL_DYNAMIC_DOMAINS.length} domains)
            </span>
            <span className="text-xs text-slate-400">
              {DIFFICULTY_METADATA[difficulty].summary}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={generating}
              onClick={() => handleSelectCategory('all')}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedCategoryId === 'all'
                  ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100'
              }`}
            >
              All Categories
            </button>
            {DYNAMIC_DOMAIN_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                disabled={generating}
                onClick={() => handleSelectCategory(category.id)}
                className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  selectedCategoryId === category.id
                    ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100'
                }`}
              >
                {category.shortLabel}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex-1 min-w-0">
              <label htmlFor="dynamic-domain-select" className="sr-only">
                Cybersecurity Domain
              </label>
              <select
                id="dynamic-domain-select"
                value={selectedDomain}
                disabled={generating}
                onChange={(e) => {
                  const nextDomain = e.target.value;
                  setActiveDraft((prev) => ({ ...prev, selectedDomain: nextDomain }));
                }}
                className="w-full px-3 py-2.5 min-h-[42px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
              >
                <option value="Any Domain">
                  {selectedCategoryId === 'all'
                    ? 'Any Domain (All Categories)'
                    : `Any Domain in ${
                        DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === selectedCategoryId)
                          ?.shortLabel ?? 'Category'
                      }`}
                </option>
                <option value="Random Domain">Random Domain (Surprise Scenario)</option>
                {visibleDomainCategories.map((category) => (
                  <optgroup key={category.id} label={category.label}>
                    {category.domains.map((dom) => (
                      <option key={dom} value={dom}>
                        {dom}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={generating}
              onClick={() => {
                soundFX.click();
                const picked = pickRandomDynamicDomain(
                  selectedCategoryId === 'all' ? undefined : selectedCategoryId
                );
                setActiveDraft((prev) => ({ ...prev, selectedDomain: picked }));
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-xs font-medium bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5 text-sky-400" />
              Random Domain
            </button>
          </div>
        </div>
      </section>

      {!user && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <span>
            Guest access includes Easy &amp; Medium dynamic scenarios ({entitlement?.dailyLimit ?? 2}
            /day). Sign in for Hard and Expert challenges with higher daily quotas.
          </span>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="text-sky-400 hover:text-sky-300 font-semibold whitespace-nowrap"
          >
            Sign In Free →
          </button>
        </div>
      )}

      {genError && (
        <div className="bg-rose-950/40 border border-rose-800/80 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-rose-200">
                Challenge Generation Unavailable
              </p>
              <p className="text-xs text-rose-200/90 leading-relaxed">{genError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!user && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Try Again
            </button>
          </div>
        </div>
      )}

      {generating && !challenge && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-100">
            Generating &amp; validating a fresh {difficulty} cybersecurity scenario...
          </p>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Synthesizing multi-artifact telemetry, validating network addressing and technical
            consistency, and preparing the server-side grading rubric.
          </p>
        </div>
      )}

      {!generating && !challenge && !genError && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Sparkles className="w-8 h-8 text-sky-400 mx-auto" />
          <h2 className="text-lg font-semibold text-slate-100">
            Ready for a Fresh Investigation
          </h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Every Dynamic Challenge builds a quality-checked security incident with realistic
            artifacts and evidence-grounded rubric grading. Choose your difficulty, play mode, and
            domain above, then select{' '}
            <span className="text-slate-200 font-medium">Generate Challenge</span> to begin.
          </p>
        </div>
      )}

      {challenge && (
        <div className={`space-y-6 ${generating ? 'opacity-60 pointer-events-none' : ''}`}>
          {/* Investigation Metadata Header */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            {challenge.incidentId && (
              <>
                <span className="font-mono font-semibold text-sky-400">
                  {challenge.incidentId}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-semibold text-slate-200">{challenge.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>{challenge.domain}</span>
            {challenge.severity && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    challenge.severity === 'Critical'
                      ? 'text-rose-400 font-semibold'
                      : challenge.severity === 'High'
                      ? 'text-amber-300 font-semibold'
                      : 'text-slate-300'
                  }
                >
                  Severity: {challenge.severity}
                </span>
              </>
            )}
            {challenge.environment && (
              <>
                <span aria-hidden="true">·</span>
                <span>{challenge.environment}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Max {(challenge.maxScore ?? 1000).toLocaleString()} pts
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-300">
              {isCompleted
                ? `Attempts used: ${attemptsUsed}/${maxAttempts} · Completed`
                : `Attempts remaining: ${attemptsRemaining}/${maxAttempts}`}
            </span>
          </div>

          {/* Incident Briefing & Objective */}
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-1.5">
              <h2 className="text-xs font-semibold text-slate-400">Incident Briefing</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {challenge.briefing}
              </p>
            </div>
            <div className="lg:col-span-5 space-y-1.5 lg:pl-5 lg:border-l border-slate-800">
              <h2 className="text-xs font-semibold text-sky-400">Investigation Objective</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {challenge.objective}
              </p>
            </div>
          </div>

          {hintError && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{hintError}</span>
            </div>
          )}

          {(challenge.revealedHints ?? []).length > 0 && (
            <div className="bg-amber-950/20 border border-amber-800/60 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-300">
                  Investigation Hints ({challenge.hintsRevealed ?? 0} of {challenge.hintsTotal ?? 3}{' '}
                  unlocked)
                </span>
                <span className="font-mono text-amber-400/80 tabular-nums">
                  -{(challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)} pts server
                  deduction
                </span>
              </div>
              <div className="space-y-2">
                {(challenge.revealedHints ?? []).map((hint, i) => (
                  <p
                    key={`${challenge.sessionId}-hint-${i}`}
                    className="text-sm text-slate-200 leading-relaxed"
                  >
                    <span className="font-mono text-xs text-amber-300 mr-2">Hint {i + 1}:</span>
                    {hint}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Mobile Workspace Tab Switcher (visible below lg) */}
          <div
            role="tablist"
            aria-label="Investigation workspace panels"
            className="flex lg:hidden items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'evidence'}
              onClick={() => {
                soundFX.click();
                setMobileTab('evidence');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'evidence'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Evidence ({challenge.evidence.length})
            </button>
            {hasTopology && (
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'topology'}
                onClick={() => {
                  soundFX.click();
                  setMobileTab('topology');
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mobileTab === 'topology'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                Topology
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'report'}
              onClick={() => {
                soundFX.click();
                setMobileTab('report');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'report'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              Report
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'notes'}
              onClick={() => {
                soundFX.click();
                setMobileTab('notes');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'notes'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <NotebookPen className="w-3.5 h-3.5" />
              Notes
            </button>
          </div>

          {/* Primary Investigation Workstation Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Evidence & Topology column */}
            <div
              className={`space-y-6 min-w-0 ${
                evidenceExpanded ? 'lg:col-span-12' : 'lg:col-span-7'
              }`}
            >
              <div className={mobileTab === 'evidence' ? 'block' : 'hidden lg:block'}>
                <EvidenceExplorer
                  evidence={challenge.evidence}
                  activeArtifactId={activeArtifactId}
                  onSelectArtifact={setActiveArtifactId}
                  bookmarkedIds={bookmarkedEvidenceIds}
                  onToggleBookmark={handleToggleBookmark}
                  markedLines={markedLines}
                  onToggleMarkLine={handleToggleMarkLine}
                  expanded={evidenceExpanded}
                  onToggleExpanded={() => setEvidenceExpanded((v) => !v)}
                />
              </div>

              {hasTopology && challenge.topology && (
                <div className={mobileTab === 'topology' ? 'block' : 'hidden lg:block'}>
                  <NetworkTopologyViewer
                    topology={challenge.topology}
                    evidence={challenge.evidence}
                    onInspectEvidence={handleInspectEvidenceFromTopology}
                  />
                </div>
              )}
            </div>

            {/* Report & Notebook column */}
            <div
              className={`space-y-4 min-w-0 ${
                evidenceExpanded ? 'lg:col-span-12' : 'lg:col-span-5'
              }`}
            >
              <div className={mobileTab === 'report' ? 'block' : 'hidden lg:block'}>
                <InvestigationReportForm
                  answerFormat={answerFormat}
                  onChangeAnswerFormat={(nextFormat) =>
                    setActiveDraft((prev) => ({ ...prev, answerFormat: nextFormat }))
                  }
                  answer={answer}
                  onChangeAnswer={(nextValue) => {
                    setActiveDraft((prev) => ({ ...prev, answer: nextValue }));
                    if (submitError) setSubmitError(null);
                  }}
                  structuredReport={structuredReport}
                  onChangeStructuredField={(key, value) => {
                    setActiveDraft((prev) => ({
                      ...prev,
                      structuredReport: {
                        ...(prev.structuredReport ?? EMPTY_STRUCTURED_REPORT),
                        [key]: value,
                      },
                    }));
                    if (submitError) setSubmitError(null);
                  }}
                  recommendedSections={challenge.recommendedReportSections}
                  notes={notes}
                  onChangeNotes={(nextNotes) =>
                    setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                  }
                  showNotebookInline={true}
                  attemptsUsed={attemptsUsed}
                  maxAttempts={maxAttempts}
                  isCompleted={isCompleted}
                  canRetry={Boolean(evaluation?.canRetry)}
                  submitting={submitting}
                  viewingSolution={viewingSolution}
                  confirmViewSolution={confirmViewSolution}
                  onOpenConfirmViewSolution={() => {
                    soundFX.click();
                    setConfirmViewSolution(true);
                  }}
                  onCancelConfirmViewSolution={() => {
                    soundFX.click();
                    setConfirmViewSolution(false);
                  }}
                  onConfirmViewSolution={() => {
                    void handleConfirmViewSolution();
                  }}
                  submitError={submitError}
                  onSubmit={handleSubmit}
                  onRetrySubmit={() => {
                    void performSubmit();
                  }}
                />
              </div>

              {/* Dedicated mobile Notes panel (below lg when Notes tab is active) */}
              <div className={mobileTab === 'notes' ? 'block lg:hidden' : 'hidden'}>
                <InvestigationNotebook
                  notes={notes}
                  onChangeNotes={(nextNotes) =>
                    setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                  }
                />
              </div>
            </div>
          </div>

          {/* Grading Loading State */}
          {(submitting || viewingSolution) && (
            <div
              role="status"
              aria-live="polite"
              className="bg-slate-900/90 border border-sky-700/60 rounded-xl p-6 flex items-center gap-4"
            >
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-100">
                  {viewingSolution
                    ? 'Loading the official solution guide and technical explanation...'
                    : 'Grading your submission against the original scenario rubric...'}
                </p>
                <p className="text-xs text-slate-400">
                  {viewingSolution
                    ? 'Retrieving the verified solution, key forensic evidence, and defensive guidance.'
                    : 'Analyzing technical accuracy, rubric categories, missed evidence, and tailored next steps.'}
                </p>
              </div>
            </div>
          )}

          {/* Evaluation & Technical Debrief Panel */}
          {evaluation && resultMeta && (
            <div
              ref={evaluationRef}
              className={`bg-slate-900 border rounded-xl p-6 space-y-6 ${resultMeta.borderClass}`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
                <div className="flex items-start gap-3.5">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${resultMeta.iconBoxClass}`}
                  >
                    {resolvedStatus === 'correct' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : resolvedStatus === 'partially_correct' ? (
                      <ShieldAlert className="w-5 h-5" />
                    ) : (
                      <XCircle className="w-5 h-5" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold border rounded-md ${resultMeta.badgeClass}`}
                      >
                        Result: {resultMeta.label}
                      </span>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        Attempt {attemptsUsed} of {maxAttempts}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-slate-100">{resultMeta.headline}</h3>
                  </div>
                </div>

                <div className="text-left sm:text-right space-y-0.5">
                  <p className="text-xs text-slate-400">
                    {evaluation.alreadySubmitted
                      ? 'Final Recorded Score'
                      : evaluation.hintPenalty > 0
                      ? `Score (-${evaluation.hintPenalty} hint penalty)`
                      : 'Score'}
                  </p>
                  <div className="flex sm:justify-end items-baseline gap-2.5">
                    <span className="text-2xl font-bold font-mono text-sky-300 tabular-nums">
                      {evaluation.scorePercent ?? 0}%
                    </span>
                    <span className="text-sm font-mono text-slate-300 tabular-nums">
                      ({(evaluation.score ?? 0).toLocaleString()} /{' '}
                      {(evaluation.maxScore ?? challenge.maxScore ?? 1000).toLocaleString()} pts)
                    </span>
                  </div>
                  {!evaluation.alreadySubmitted && evaluation.pointsAwarded > 0 && (
                    <p className="text-xs font-mono text-emerald-400 tabular-nums">
                      +{evaluation.pointsAwarded.toLocaleString()} pts earned
                    </p>
                  )}
                </div>
              </div>

              {evaluation.canRetry && (
                <div className="bg-sky-950/30 border border-sky-800/60 rounded-lg p-3.5 text-xs text-sky-200 leading-relaxed">
                  You have <span className="font-semibold font-mono">{attemptsRemaining}</span>{' '}
                  attempt{attemptsRemaining === 1 ? '' : 's'} remaining. Use the rubric feedback
                  below to refine your investigation, or select{' '}
                  <span className="font-semibold">View Solution</span> to study the complete
                  walkthrough.
                </div>
              )}

              {/* Per-category Rubric Breakdown */}
              {rubricBreakdown.length > 0 && (
                <section aria-label="Rubric Breakdown" className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-300">Rubric Breakdown</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {rubricBreakdown.map((item, idx) => {
                      const style = getRubricAssessmentStyles(item.assessment);
                      return (
                        <div
                          key={`rubric-${idx}-${item.category}`}
                          className="bg-slate-950/70 border border-slate-800 rounded-lg p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-100">{item.category}</span>
                            <span className={`font-mono tabular-nums font-semibold ${style.textClass}`}>
                              {style.label} · {item.scorePercent}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${style.barClass}`}
                              style={{ width: `${Math.max(4, Math.min(100, item.scorePercent))}%` }}
                            />
                          </div>
                          {item.rationale && (
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {item.rationale}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Explanation */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-300">Explanation</h4>
                <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                  {evaluation.feedback}
                </p>
              </div>

              {/* What You Got Right / What You Missed */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold text-emerald-400">What You Got Right</h4>
                  {whatYouGotRight.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
                      {whatYouGotRight.map((pt, idx) => (
                        <li key={`right-${idx}-${pt}`}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">
                      No validated technical concepts were identified in this attempt.
                    </p>
                  )}
                </div>

                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold text-amber-400">What You Missed</h4>
                  {whatYouMissed.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
                      {whatYouMissed.map((pt, idx) => (
                        <li key={`missed-${idx}-${pt}`}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-emerald-400">
                      All critical forensic findings and remediation points were covered.
                    </p>
                  )}
                </div>
              </div>

              {/* Unsupported Assumptions & Dangerous Recommendations Callouts */}
              {(unsupportedAssumptions.length > 0 || dangerousRecommendations.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {unsupportedAssumptions.length > 0 && (
                    <div className="bg-amber-950/25 border border-amber-800/60 rounded-lg p-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <HelpCircle className="w-4 h-4 text-amber-400 shrink-0" />
                        <h4 className="text-xs font-semibold text-amber-300">
                          Unsupported Assumptions
                        </h4>
                      </div>
                      <ul className="space-y-1.5 text-xs text-amber-100/90 list-disc list-inside leading-relaxed">
                        {unsupportedAssumptions.map((item, idx) => (
                          <li key={`assume-${idx}-${item}`}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {dangerousRecommendations.length > 0 && (
                    <div className="bg-rose-950/30 border border-rose-800/70 rounded-lg p-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <AlertOctagon className="w-4 h-4 text-rose-400 shrink-0" />
                        <h4 className="text-xs font-semibold text-rose-300">
                          Operational &amp; Safety Warnings
                        </h4>
                      </div>
                      <ul className="space-y-1.5 text-xs text-rose-100/90 list-disc list-inside leading-relaxed">
                        {dangerousRecommendations.map((item, idx) => (
                          <li key={`danger-${idx}-${item}`}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Recommended Next Steps */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                  <h4 className="text-xs font-semibold text-sky-300">Recommended Next Steps</h4>
                </div>
                {recommendedNextSteps.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
                    {recommendedNextSteps.map((step, idx) => (
                      <li key={`next-${idx}-${step}`}>{step}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400">
                    Compare your findings directly against the forensic artifacts above before
                    finalizing your answer.
                  </p>
                )}
              </div>

              {/* Official Technical Debrief */}
              {solutionBreakdown && (
                <section className="pt-5 border-t border-slate-800 space-y-4">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" />
                    <h4 className="text-base font-bold text-slate-100">
                      Official Solution &amp; Technical Debrief
                    </h4>
                  </div>

                  <div className="bg-emerald-950/20 border border-emerald-800/60 rounded-lg p-4 space-y-1.5">
                    <h5 className="text-xs font-semibold text-emerald-300">Correct Solution</h5>
                    <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {solutionBreakdown.correctSolution}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-sky-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Step-by-Step Technical Explanation
                        </h5>
                      </div>
                      <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                        {solutionBreakdown.stepByStepExplanation.map((step, idx) => (
                          <li key={`step-${idx}-${step}`}>{step}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <FileSearch className="w-4 h-4 text-amber-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Key Evidence Supporting the Solution
                        </h5>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed">
                        {solutionBreakdown.keyEvidence.map((ev, idx) => (
                          <li key={`ev-${idx}-${ev}`}>{ev}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <h5 className="text-xs font-semibold text-slate-200">
                        Relevant Cybersecurity Concepts
                      </h5>
                      <div className="flex flex-wrap gap-2">
                        {solutionBreakdown.cybersecurityConcepts.map((concept, idx) => (
                          <span
                            key={`concept-${idx}-${concept}`}
                            className="inline-flex items-center px-2.5 py-1 text-xs font-medium bg-slate-900 border border-slate-700 text-sky-300 rounded-md"
                          >
                            {concept}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Real-World Defensive Recommendations
                        </h5>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed">
                        {solutionBreakdown.defensiveRecommendations.map((rec, idx) => (
                          <li key={`def-${idx}-${rec}`}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              )}

              <div className="flex justify-end pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleGenerate}
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-4 h-4" />
                  Start Another Challenge
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
