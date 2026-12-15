import React, { forwardRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  History,
  ShieldAlert,
  Target,
  XCircle,
} from 'lucide-react';

export type EvaluationOutcome = 'correct' | 'partial' | 'incorrect';

export interface EvaluationRubricItem {
  id: string;
  label: string;
  earned: number;
  max: number;
  scoreText?: string;
  note?: string;
}

export interface EvaluationQuestionItem {
  id: string;
  prompt: string;
  earnedPoints: number;
  maxPoints: number;
  isCorrect: boolean;
  userAnswer: string;
  feedback: string;
}

export interface EvaluationAttemptRecord {
  attemptNumber: number;
  scorePercent: number;
  statusLabel: string;
  timestamp?: string;
  submittedAnswer?: string;
}

export interface EvaluationFeedbackSectionProps {
  outcome: EvaluationOutcome;
  headline: string;
  summary: string;
  scorePercent: number;
  scoreLabel?: string;
  pointsEarnedLabel?: string | null;
  attemptSummary?: string;
  strengths?: string[];
  gaps?: string[];
  nextSteps?: string[];
  rubricBreakdown?: EvaluationRubricItem[];
  questionBreakdown?: EvaluationQuestionItem[];
  unsupportedAssumptions?: string[];
  safetyWarnings?: string[];
  attemptHistory?: EvaluationAttemptRecord[];
  footerActions?: React.ReactNode;
}

const OUTCOME_STYLES: Record<
  EvaluationOutcome,
  {
    label: string;
    border: string;
    accentText: string;
    scoreText: string;
    icon: React.ReactNode;
  }
> = {
  correct: {
    label: 'Correct',
    border: 'border-emerald-300 dark:border-emerald-500/40',
    accentText: 'text-emerald-700 dark:text-emerald-400',
    scoreText: 'text-emerald-700 dark:text-emerald-300',
    icon: <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />,
  },
  partial: {
    label: 'Partially Correct',
    border: 'border-amber-300 dark:border-amber-500/40',
    accentText: 'text-amber-700 dark:text-amber-400',
    scoreText: 'text-amber-700 dark:text-amber-300',
    icon: <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />,
  },
  incorrect: {
    label: 'Incorrect',
    border: 'border-rose-300 dark:border-rose-500/40',
    accentText: 'text-rose-700 dark:text-rose-400',
    scoreText: 'text-rose-700 dark:text-rose-300',
    icon: <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />,
  },
};

export const EvaluationFeedbackSection = forwardRef<HTMLElement, EvaluationFeedbackSectionProps>(
  (
    {
      outcome,
      headline,
      summary,
      scorePercent,
      scoreLabel,
      pointsEarnedLabel,
      attemptSummary,
      strengths = [],
      gaps = [],
      nextSteps = [],
      rubricBreakdown = [],
      questionBreakdown = [],
      unsupportedAssumptions = [],
      safetyWarnings = [],
      attemptHistory = [],
      footerActions,
    },
    ref,
  ) => {
    const [rubricOpen, setRubricOpen] = useState(true);
    const [historyOpen, setHistoryOpen] = useState(false);

    const style = OUTCOME_STYLES[outcome];
    const hasWarningsOrAssumptions = unsupportedAssumptions.length > 0 || safetyWarnings.length > 0;

    return (
      <section
        ref={ref}
        tabIndex={-1}
        data-workspace-section="evaluation-feedback"
        aria-labelledby="workspace-evaluation-heading"
        className={`rounded-xl border ${style.border} bg-white dark:bg-slate-900/80 p-4 sm:p-6 space-y-5 focus:outline-none focus:ring-2 focus:ring-sky-500/40`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <ClipboardCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <h3 id="workspace-evaluation-heading">Evaluation Feedback</h3>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <span className={style.accentText}>Result: {style.label}</span>
              {attemptSummary && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                  <span className="normal-case font-medium text-slate-600 dark:text-slate-300">
                    {attemptSummary}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              {style.icon}
              <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100">
                {headline}
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right shrink-0">
            <div className={`text-2xl sm:text-3xl font-bold tabular-nums leading-none ${style.scoreText}`}>
              {Math.round(scorePercent)}%
            </div>
            {scoreLabel && (
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                {scoreLabel}
              </div>
            )}
            {pointsEarnedLabel && (
              <div className="text-xs font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
                {pointsEarnedLabel}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <h4 className="sr-only">Explanation</h4>
          <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line">
            {summary}
          </p>
        </div>

        {(strengths.length > 0 || gaps.length > 0) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {strengths.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                  What You Got Right
                </h4>
                <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                  {strengths.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {gaps.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  What You Missed
                </h4>
                <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200">
                  {gaps.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {nextSteps.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-2">
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
              <Target className="w-3.5 h-3.5" aria-hidden="true" />
              Recommended Next Steps
            </h4>
            <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-200 list-disc pl-5">
              {nextSteps.map((step, idx) => (
                <li key={idx}>{step}</li>
              ))}
            </ul>
          </div>
        )}

        {questionBreakdown.length > 0 && (
          <div className="space-y-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Task Breakdown
            </h4>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
              {questionBreakdown.map((q) => (
                <div
                  key={q.id}
                  className="p-3.5 bg-slate-50/50 dark:bg-slate-950/40 flex flex-col gap-1.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2 min-w-0">
                      {q.isCorrect ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {q.prompt}
                      </span>
                    </div>
                    <span className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                      {q.earnedPoints}/{q.maxPoints} pts
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 pl-6">
                    {q.feedback}
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {rubricBreakdown.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setRubricOpen((prev) => !prev)}
              aria-expanded={rubricOpen}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <span>Rubric Breakdown</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                  ({rubricBreakdown.length})
                </span>
              </span>
              {rubricOpen ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            {rubricOpen && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900/60">
                {rubricBreakdown.map((item) => (
                  <div key={item.id} className="px-3.5 py-3 space-y-1">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {item.label}
                      </span>
                      <span className="text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                        {item.scoreText ?? `${item.earned}/${item.max}`}
                      </span>
                    </div>
                    {item.note && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {item.note}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {hasWarningsOrAssumptions && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-3">
            <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              Safety Warnings &amp; Assumptions
            </h4>
            {unsupportedAssumptions.length > 0 && (
              <div className="space-y-1">
                <h5 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Unsupported Assumptions
                </h5>
                <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900/90 dark:text-amber-200/90">
                  {unsupportedAssumptions.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
            {safetyWarnings.length > 0 && (
              <div className="space-y-1">
                <h5 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Operational &amp; Safety Warnings
                </h5>
                <ul className="list-disc pl-5 space-y-1 text-xs text-amber-900/90 dark:text-amber-200/90">
                  {safetyWarnings.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {attemptHistory.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-expanded={historyOpen}
              className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/60 hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                Recorded Submissions ({attemptHistory.length})
              </span>
              {historyOpen ? (
                <ChevronUp className="w-4 h-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
            {historyOpen && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 bg-white dark:bg-slate-900/60">
                {attemptHistory.map((entry) => (
                  <div
                    key={entry.attemptNumber}
                    className="px-3.5 py-2.5 space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                        <span className="font-semibold tabular-nums">Attempt {entry.attemptNumber}</span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span>{entry.statusLabel}</span>
                      </div>
                      <span className="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                        {Math.round(entry.scorePercent)}%
                      </span>
                    </div>
                    {entry.submittedAnswer && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                        {entry.submittedAnswer}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {footerActions && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
            {footerActions}
          </div>
        )}
      </section>
    );
  },
);

EvaluationFeedbackSection.displayName = 'EvaluationFeedbackSection';
