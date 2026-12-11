import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  FileSearch,
  FileText,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type {
  AccountEntitlement,
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicChallengeStats,
  DynamicSessionDraft,
  EvaluationResultStatus,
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

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

const DOMAIN_OPTIONS = [
  'Any Domain',
  'Random Domain',
  'AAA, TACACS+ and RADIUS',
  'Network Device Hardening',
  'Firewall and ACL Security',
  'VLAN and VRF Segmentation',
  'Routing Security and BGP',
  'Layer 2 Security, ARP and DHCP',
  'DNS and TLS Security',
  'PKI and Certificate Management',
  'Vulnerability and Patch Management',
  'Security Logging, Syslog and SIEM',
  'Configuration Compliance and Drift',
  'Telecom and Broadband Network Security',
  'Cloud Networking and IAM',
  'Zero Trust and Microsegmentation',
  'Kubernetes and Container Network Security',
  'Incident Response and Digital Forensics',
  'Phishing & Email Auth',
  'Firewall & Network ACLs',
  'Password Hashing & Crypto',
  'Packet Forensics',
  'SQL Injection & AppSec',
  'DNS & TLS Trust',
  'Identity & JWT',
  'Ransomware Containment',
  'Cloud SSRF & IAM',
  'Supply Chain Security',
];

export const INITIAL_DYNAMIC_DRAFT: DynamicSessionDraft = {
  difficulty: 'Easy',
  selectedDomain: 'Any Domain',
  challenge: null,
  answer: '',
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

  const { difficulty, selectedDomain, challenge, answer, evaluation, elapsedSeconds } = activeDraft;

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
    if (!challenge || isCompleted) return;
    const timer = window.setInterval(() => {
      setActiveDraft((prev) =>
        prev.challenge ? { ...prev, elapsedSeconds: prev.elapsedSeconds + 1 } : prev
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge?.sessionId, isCompleted, setActiveDraft]);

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
        const actualDomains = DOMAIN_OPTIONS.filter(
          (d) => d !== 'Any Domain' && d !== 'Random Domain'
        );
        domainToRequest = actualDomains[Math.floor(Math.random() * actualDomains.length)];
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
        evaluation: null,
        elapsedSeconds: 0,
      }));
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
    if (!challenge || challenge.hintsRevealed >= challenge.hintsTotal || revealingHint || isCompleted) {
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

  const performSubmit = async () => {
    if (!challenge || isCompleted || submitting || viewingSolution) return;
    const trimmed = answer.trim();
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
  const solutionBreakdown = isCompleted ? evaluation?.solutionBreakdown ?? null : null;

  const safeStats = dynamicStats ?? EMPTY_DYNAMIC_STATS;

  return (
    <div className="space-y-6">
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
            {entitlement && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {entitlement.tier.toUpperCase()} Quota: {Math.max(0, entitlement.dailyLimit - entitlement.dailyUsed)} / {entitlement.dailyLimit} available today
                </span>
              </>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-100">
            {challenge ? challenge.title : 'AI-Generated Incident Lab'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {challenge && (
            <>
              <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-900 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 tabular-nums">
                <Clock className="w-3.5 h-3.5 text-sky-400" />
                <span>{formatDuration(elapsedSeconds)}</span>
              </div>

              <button
                type="button"
                onClick={handleRevealHint}
                disabled={
                  revealingHint ||
                  challenge.hintsRevealed >= challenge.hintsTotal ||
                  isCompleted
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
            className="p-2 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors"
          >
            {muted ? (
              <VolumeX className="w-4 h-4 text-slate-500" />
            ) : (
              <Volume2 className="w-4 h-4 text-sky-400" />
            )}
          </button>
        </div>
      </div>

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

      <section className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Difficulty</span>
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
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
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

          <div className="space-y-1.5 min-w-[220px]">
            <label htmlFor="dynamic-domain-select" className="block text-xs font-medium text-slate-400">
              Cybersecurity Domain
            </label>
            <select
              id="dynamic-domain-select"
              value={selectedDomain}
              disabled={generating}
              onChange={(e) =>
                setActiveDraft((prev) => ({ ...prev, selectedDomain: e.target.value }))
              }
              className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 focus:border-sky-500"
            >
              {DOMAIN_OPTIONS.map((dom) => (
                <option key={dom} value={dom}>
                  {dom}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {!user && !isDifficultyAllowed && (
            <button
              type="button"
              onClick={onRequestSignIn}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In for {difficulty}
            </button>
          )}
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating || !isDifficultyAllowed}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
      </section>

      {!user && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <span>
            Guest access includes Easy &amp; Medium dynamic scenarios ({entitlement?.dailyLimit ?? 2}/day). Sign in for Hard and Expert challenges with higher daily quotas.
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
              <p className="text-sm font-semibold text-rose-200">Challenge Generation Unavailable</p>
              <p className="text-xs text-rose-200/90 leading-relaxed">{genError}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!user && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              className="px-4 py-2 text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
            Generating a fresh {difficulty} cybersecurity scenario...
          </p>
          <p className="text-xs text-slate-400">
            Synthesizing forensic logs, private investigation criteria, and progressive hints on the server.
          </p>
        </div>
      )}

      {!generating && !challenge && !genError && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Sparkles className="w-8 h-8 text-sky-400 mx-auto" />
          <h2 className="text-lg font-semibold text-slate-100">Ready for a Fresh Investigation</h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Every Dynamic Challenge creates a unique security incident with forensic artifacts and server-side evaluation. Select your difficulty and cybersecurity domain above, then click <span className="text-slate-200 font-medium">Generate Challenge</span> to begin.
          </p>
        </div>
      )}

      {challenge && (
        <div className={`space-y-6 ${generating ? 'opacity-60 pointer-events-none' : ''}`}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-semibold text-slate-200">{challenge.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>{challenge.domain}</span>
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

          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-1.5">
              <h2 className="text-xs font-semibold text-slate-400">Incident Briefing</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">{challenge.briefing}</p>
            </div>
            <div className="lg:col-span-5 space-y-1.5 lg:pl-5 lg:border-l border-slate-800">
              <h2 className="text-xs font-semibold text-sky-400">Investigation Objective</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">{challenge.objective}</p>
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
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-amber-300">
                  Beginner Hints ({challenge.hintsRevealed ?? 0} of {challenge.hintsTotal ?? 3} unlocked)
                </span>
                <span className="font-mono text-amber-400/80 tabular-nums">
                  -{(challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)} pts server deduction
                </span>
              </div>
              <div className="space-y-2">
                {(challenge.revealedHints ?? []).map((hint, i) => (
                  <p key={`${challenge.sessionId}-hint-${i}`} className="text-sm text-slate-200 leading-relaxed">
                    <span className="font-mono text-xs text-amber-300 mr-2">Hint {i + 1}:</span>
                    {hint}
                  </p>
                ))}
              </div>
            </div>
          )}

          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-200">Forensic Evidence</h2>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {challenge.evidence.length} artifacts captured
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {challenge.evidence.map((item) => (
                <div
                  key={item.id}
                  className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-2.5 flex flex-col"
                >
                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="w-4 h-4 text-sky-400 shrink-0" />
                      <span className="text-sm font-semibold text-slate-100 truncate">{item.label}</span>
                    </div>
                    <span className="text-xs font-mono text-slate-400 shrink-0">{item.category}</span>
                  </div>
                  <pre className="flex-1 p-3 bg-slate-950 border border-slate-800 rounded-lg text-xs font-mono text-slate-200 whitespace-pre-wrap break-words overflow-x-auto leading-relaxed">
                    {item.content}
                  </pre>
                </div>
              ))}
            </div>
          </section>

          <form onSubmit={handleSubmit} className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="dynamic-answer-input" className="text-sm font-semibold text-slate-100">
                Your Investigation Answer &amp; Remediation Plan
              </label>
              <div className="flex items-center gap-3 text-xs font-mono text-slate-400 tabular-nums">
                <span>
                  Attempt {Math.min(maxAttempts, isCompleted ? attemptsUsed : attemptsUsed + 1)} / {maxAttempts}
                </span>
                <span aria-hidden="true">·</span>
                <span>{answer.length} / 4000 chars</span>
              </div>
            </div>

            <textarea
              id="dynamic-answer-input"
              rows={5}
              maxLength={4000}
              disabled={submitting || viewingSolution || isCompleted}
              value={answer}
              onChange={(e) => {
                const nextValue = e.target.value;
                setActiveDraft((prev) => ({ ...prev, answer: nextValue }));
                if (submitError) setSubmitError(null);
              }}
              placeholder="Explain the root cause, cite specific indicators from the evidence above, and state the exact remediation steps..."
              className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
            />

            {submitError && (
              <div
                role="alert"
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-xs"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{submitError}</span>
                </div>
                {!isCompleted && answer.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      void performSubmit();
                    }}
                    disabled={submitting || viewingSolution}
                    className="px-3 py-1.5 text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-md transition-colors whitespace-nowrap shrink-0 self-end sm:self-center"
                  >
                    Retry Evaluation
                  </button>
                )}
              </div>
            )}

            {confirmViewSolution && !isCompleted && (
              <div
                role="dialog"
                aria-label="Confirm viewing solution"
                className="p-4 rounded-lg border border-amber-700/70 bg-amber-950/25 space-y-3"
              >
                <p className="text-xs text-amber-100 leading-relaxed">
                  Viewing the solution will end this challenge. You can review the full technical explanation and start a new challenge afterward.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setConfirmViewSolution(false);
                    }}
                    disabled={viewingSolution}
                    className="px-3.5 py-1.5 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Keep Investigating
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleConfirmViewSolution();
                    }}
                    disabled={viewingSolution}
                    className="px-3.5 py-1.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Confirm &amp; View Solution
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                {isCompleted
                  ? 'Challenge review complete. Generate a new challenge whenever you are ready to continue practicing.'
                  : 'Answers and hint deductions are evaluated strictly on the server against the original scenario rubric.'}
              </p>

              <div className="flex flex-wrap items-center gap-2.5">
                {!isCompleted && (
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setConfirmViewSolution(true);
                    }}
                    disabled={submitting || viewingSolution || confirmViewSolution}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {viewingSolution ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Loading Solution...
                      </>
                    ) : (
                      <>
                        <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                        View Solution
                      </>
                    )}
                  </button>
                )}

                <button
                  type="submit"
                  disabled={submitting || viewingSolution || isCompleted || answer.trim().length === 0}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Evaluating Answer...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      {evaluation?.canRetry ? 'Revise & Resubmit' : 'Submit Answer'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>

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
                    : 'Analyzing technical accuracy, missed evidence, score breakdown, and tailored next steps.'}
                </p>
              </div>
            </div>
          )}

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
                  You have <span className="font-semibold font-mono">{attemptsRemaining}</span> attempt
                  {attemptsRemaining === 1 ? '' : 's'} remaining. Use the feedback below to refine your answer above, or select <span className="font-semibold">View Solution</span> to study the full technical walkthrough.
                </div>
              )}

              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-300">Explanation</h4>
                <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                  {evaluation.feedback}
                </p>
              </div>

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
                    Compare your findings directly against the forensic artifacts above before finalizing your answer.
                  </p>
                )}
              </div>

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
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
