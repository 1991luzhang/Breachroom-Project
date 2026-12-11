import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  FileText,
  Lightbulb,
  Loader2,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
} from '../types/game';
import {
  generateDynamicChallenge,
  submitDynamicChallengeAnswer,
} from '../utils/dynamicChallenges';
import { soundFX } from '../utils/sound';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

const DOMAIN_OPTIONS = [
  'Any Domain',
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

interface Props {
  muted: boolean;
  onToggleMute: () => void;
  onBackHome: () => void;
}

export function DynamicChallengeWorkspace({
  muted,
  onToggleMute,
  onBackHome,
}: Props) {
  const [difficulty, setDifficulty] = useState<Difficulty>('Easy');
  const [selectedDomain, setSelectedDomain] = useState<string>('Any Domain');
  const [challenge, setChallenge] = useState<DynamicChallengePublic | null>(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [hintsRevealed, setHintsRevealed] = useState(0);
  const [answer, setAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [evaluation, setEvaluation] = useState<DynamicChallengeEvaluation | null>(null);
  const [sessionPointsTotal, setSessionPointsTotal] = useState(0);
  const [challengesCompleted, setChallengesCompleted] = useState(0);

  useEffect(() => {
    if (!challenge || evaluation) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [challenge, evaluation]);

  const formatDuration = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  const handleGenerate = async () => {
    soundFX.click();
    setGenerating(true);
    setGenError(null);
    setSubmitError(null);
    setEvaluation(null);
    setAnswer('');
    setHintsRevealed(0);
    setElapsedSeconds(0);

    try {
      const next = await generateDynamicChallenge({
        difficulty,
        domain: selectedDomain === 'Any Domain' ? undefined : selectedDomain,
      });
      setChallenge(next);
    } catch (err) {
      soundFX.error();
      setGenError(
        err instanceof Error ? err.message : 'Unable to generate a dynamic challenge.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleRevealHint = () => {
    if (!challenge || hintsRevealed >= 3) return;
    soundFX.hint();
    setHintsRevealed((h) => h + 1);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    const trimmed = answer.trim();
    if (!trimmed) {
      soundFX.error();
      setSubmitError('Write your investigation findings before submitting.');
      return;
    }

    soundFX.click();
    setSubmitting(true);
    setSubmitError(null);

    try {
      const result = await submitDynamicChallengeAnswer(challenge.sessionId, {
        answer: trimmed,
        hintsUsed: hintsRevealed,
      });
      setEvaluation(result);
      if (!result.alreadySubmitted && result.pointsAwarded > 0) {
        setSessionPointsTotal((prev) => prev + result.pointsAwarded);
        setChallengesCompleted((prev) => prev + 1);
      }
      if (result.correct) {
        soundFX.unlock();
      } else {
        soundFX.hint();
      }
    } catch (err) {
      soundFX.error();
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to evaluate your answer.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onBackHome();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Mode Selection
          </button>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-sky-400 font-semibold">Dynamic Challenge Mode</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {challengesCompleted} solved · {sessionPointsTotal.toLocaleString()} session pts
            </span>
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
                disabled={hintsRevealed >= 3 || Boolean(evaluation)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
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

      <section className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-400">Difficulty</span>
            <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
              {DIFFICULTIES.map((level) => (
                <button
                  key={level}
                  type="button"
                  disabled={generating}
                  onClick={() => {
                    soundFX.click();
                    setDifficulty(level);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    difficulty === level
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 min-w-[220px]">
            <label htmlFor="dynamic-domain-select" className="block text-xs font-medium text-slate-400">
              Focus Domain
            </label>
            <select
              id="dynamic-domain-select"
              value={selectedDomain}
              disabled={generating}
              onChange={(e) => setSelectedDomain(e.target.value)}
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

        <button
          type="button"
          onClick={handleGenerate}
          disabled={generating}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          {generating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Generating Scenario...
            </>
          ) : (
            <>
              <RefreshCw className="w-4 h-4" />
              {challenge ? 'Start Another Challenge' : 'Generate Scenario'}
            </>
          )}
        </button>
      </section>

      {genError && (
        <div className="bg-rose-950/40 border border-rose-800/80 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-rose-200">Challenge Generation Unavailable</p>
              <p className="text-xs text-rose-200/90 leading-relaxed">{genError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleGenerate}
            disabled={generating}
            className="px-4 py-2 text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Try Again
          </button>
        </div>
      )}

      {generating && !challenge && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-100">
            Generating a fresh {difficulty} cybersecurity scenario...
          </p>
          <p className="text-xs text-slate-400">
            Synthesizing forensic logs, investigation criteria, and progressive hints on the server.
          </p>
        </div>
      )}

      {!generating && !challenge && !genError && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Sparkles className="w-8 h-8 text-sky-400 mx-auto" />
          <h2 className="text-lg font-semibold text-slate-100">Ready for a Fresh Investigation</h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Every Dynamic Challenge creates a unique security incident with forensic artifacts and server-side evaluation. Select your difficulty above and click <span className="text-slate-200 font-medium">Generate Scenario</span> to begin.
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
            <span className="font-mono tabular-nums">Max {challenge.maxScore.toLocaleString()} pts</span>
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

          {hintsRevealed > 0 && (
            <div className="bg-amber-950/20 border border-amber-800/60 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-amber-300">
                  Beginner Hints ({hintsRevealed} of 3 unlocked)
                </span>
                <span className="font-mono text-amber-400/80 tabular-nums">
                  -{hintsRevealed * 75} pts deduction
                </span>
              </div>
              <div className="space-y-2">
                {challenge.hints.slice(0, hintsRevealed).map((hint, i) => (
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
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="dynamic-answer-input" className="text-sm font-semibold text-slate-100">
                Your Investigation Answer &amp; Remediation Plan
              </label>
              <span className="text-xs font-mono text-slate-400 tabular-nums">
                {answer.length} / 4000 chars
              </span>
            </div>

            <textarea
              id="dynamic-answer-input"
              rows={5}
              maxLength={4000}
              disabled={submitting || Boolean(evaluation)}
              value={answer}
              onChange={(e) => {
                setAnswer(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              placeholder="Explain the root cause, cite specific indicators from the evidence above, and state the exact remediation steps..."
              className="w-full p-3.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60"
            />

            {submitError && (
              <div className="flex items-center gap-2.5 p-3 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{submitError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                Answers are graded server-side against private incident criteria. One scored submission per challenge session.
              </p>
              <button
                type="submit"
                disabled={submitting || Boolean(evaluation) || answer.trim().length === 0}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Evaluating...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Submit Answer
                  </>
                )}
              </button>
            </div>
          </form>

          {evaluation && (
            <div
              className={`bg-slate-900 border rounded-xl p-6 space-y-5 ${
                evaluation.correct ? 'border-emerald-700/70' : 'border-amber-700/70'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
                <div className="flex items-start gap-3.5">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                      evaluation.correct
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400'
                        : 'bg-amber-500/20 border-amber-500/50 text-amber-400'
                    }`}
                  >
                    {evaluation.correct ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : (
                      <ShieldAlert className="w-5 h-5" />
                    )}
                  </div>
                  <div>
                    <p
                      className={`text-xs font-semibold ${
                        evaluation.correct ? 'text-emerald-400' : 'text-amber-400'
                      }`}
                    >
                      {evaluation.correct ? 'Challenge Solved' : 'Partial / Incomplete Assessment'}
                    </p>
                    <h3 className="text-lg font-bold text-slate-100">Evaluation Feedback</h3>
                  </div>
                </div>

                <div className="text-left sm:text-right">
                  <p className="text-xs text-slate-400">
                    {evaluation.alreadySubmitted ? 'Already Scored (Repeat Blocked)' : 'Score Awarded'}
                  </p>
                  <p className="text-2xl font-bold font-mono text-sky-300 tabular-nums">
                    {evaluation.pointsAwarded.toLocaleString()} / {evaluation.maxScore.toLocaleString()}
                  </p>
                </div>
              </div>

              <p className="text-sm text-slate-200 leading-relaxed">{evaluation.feedback}</p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2">
                  <p className="text-xs font-semibold text-emerald-400">Key Points Covered</p>
                  {evaluation.keyPointsCovered.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
                      {evaluation.keyPointsCovered.map((pt) => (
                        <li key={pt}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-500">None identified in this submission.</p>
                  )}
                </div>

                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2">
                  <p className="text-xs font-semibold text-amber-400">Key Points Missed</p>
                  {evaluation.keyPointsMissed.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside">
                      {evaluation.keyPointsMissed.map((pt) => (
                        <li key={pt}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-emerald-400">All major criteria addressed.</p>
                  )}
                </div>
              </div>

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
