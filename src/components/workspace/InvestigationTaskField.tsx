import React from 'react';

export type InvestigationTaskFieldEvalStatus = 'correct' | 'partial' | 'missing' | 'incorrect';

export interface InvestigationTaskFieldEval {
  status: InvestigationTaskFieldEvalStatus;
  scorePercent?: number;
  feedback: string;
}

export interface InvestigationTaskFieldProps {
  id: string;
  /** Optional explicit DOM id of the associated form control (defaults to `id`). */
  inputId?: string;
  label: string;
  prompt: string;
  /** Right-aligned status/weight/score indicator (clean unboxed text, zero pills). */
  metaText?: string;
  metaTone?: 'default' | 'accent';
  /** Optional format example shown below the input. */
  formatExample?: string;
  /** Optional selection-mode guidance (e.g., "Select 1 option" vs "Select 2 options"). */
  selectionHint?: string;
  /** Optional right-aligned live selection count (e.g., "1 of 2 selected"). */
  selectionCounter?: string;
  /** Optional custom status badge labels per evaluation state. */
  statusLabels?: Partial<Record<InvestigationTaskFieldEvalStatus, string>>;
  /** Inline per-field evaluation feedback shown after submission. */
  evaluation?: InvestigationTaskFieldEval | null;
  /** True when the user edited this field after the last evaluation check. */
  modifiedSinceEvaluation?: boolean;
  children: React.ReactNode;
}

/**
 * Shared investigation task item frame used identically in Training Academy and
 * Dynamic Challenge Mode so both modes present matching typography, spacing,
 * hairline dividers, and inline per-field evaluation feedback.
 */
export function InvestigationTaskField({
  id,
  inputId,
  label,
  prompt,
  metaText,
  metaTone = 'default',
  formatExample,
  selectionHint,
  selectionCounter,
  statusLabels,
  evaluation,
  modifiedSinceEvaluation = false,
  children,
}: InvestigationTaskFieldProps) {
  const defaultStatusLabel =
    evaluation?.status === 'correct'
      ? 'Verified'
      : evaluation?.status === 'partial'
        ? 'Partial'
        : evaluation?.status === 'missing'
          ? 'Missing'
          : 'Incorrect';
  const resolvedStatusLabel = evaluation
    ? (statusLabels?.[evaluation.status] ?? defaultStatusLabel)
    : '';

  return (
    <div
      data-investigation-task-field={id}
      className="space-y-2 pb-4 border-b border-slate-200 dark:border-slate-800/75 last:border-b-0 last:pb-0"
    >
      <div className="flex items-start justify-between gap-2">
        <label
          htmlFor={inputId ?? id}
          className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug"
        >
          {label}
        </label>
        {metaText && (
          <span
            className={`text-[11px] font-mono tabular-nums shrink-0 ${
              metaTone === 'accent'
                ? 'text-sky-700 dark:text-sky-400 font-medium'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            {metaText}
          </span>
        )}
      </div>

      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{prompt}</p>

      {(selectionHint || selectionCounter) && (
        <div className="flex items-center justify-between gap-2 text-[11px]">
          {selectionHint ? (
            <p className="font-medium text-slate-600 dark:text-slate-300">{selectionHint}</p>
          ) : (
            <span />
          )}
          {selectionCounter && (
            <span className="font-mono tabular-nums text-sky-700 dark:text-sky-400 shrink-0">
              {selectionCounter}
            </span>
          )}
        </div>
      )}

      {children}

      {formatExample && (
        <p className="text-[11px] text-slate-500 font-mono">
          Format example: {formatExample}
        </p>
      )}

      {evaluation &&
        (modifiedSinceEvaluation ? (
          <div className="text-[11px] px-2.5 py-1.5 rounded-md border bg-slate-100 dark:bg-slate-900/70 border-slate-300 dark:border-slate-700/80 text-slate-700 dark:text-slate-300">
            Modified since last check — re-submit to verify your updated response.
          </div>
        ) : (
          <div
            data-field-eval-status={evaluation.status}
            className={`text-[11px] px-2.5 py-1.5 rounded-md border ${
              evaluation.status === 'correct'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-800 dark:text-emerald-200'
                : evaluation.status === 'partial'
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                  : evaluation.status === 'missing'
                    ? 'bg-amber-50 dark:bg-slate-900/90 border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-200'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
            }`}
          >
            <span className="font-semibold uppercase tracking-wide mr-1.5">
              {resolvedStatusLabel}:
            </span>
            {evaluation.feedback}
          </div>
        ))}
    </div>
  );
}
