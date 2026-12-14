import {
  AlertTriangle,
  BookOpen,
  FileEdit,
  LayoutList,
  Loader2,
  NotebookPen,
  Send,
} from 'lucide-react';
import type { StructuredReportDraft } from '../types/game';
import { soundFX } from '../utils/sound';

export const EMPTY_STRUCTURED_REPORT: StructuredReportDraft = {
  rootCause: '',
  supportingEvidence: '',
  impactAssessment: '',
  containment: '',
  remediation: '',
  verification: '',
};

export const STRUCTURED_REPORT_FIELDS: ReadonlyArray<{
  key: keyof StructuredReportDraft;
  label: string;
  placeholder: string;
  rows: number;
}> = [
  {
    key: 'rootCause',
    label: 'Root Cause',
    placeholder: 'State the exact vulnerability, misconfiguration, or attack mechanism...',
    rows: 2,
  },
  {
    key: 'supportingEvidence',
    label: 'Supporting Evidence',
    placeholder: 'Cite specific IPs, timestamps, configs, hashes, or log entries observed...',
    rows: 2,
  },
  {
    key: 'impactAssessment',
    label: 'Impact & Scope',
    placeholder: 'Identify affected systems, segments, accounts, or traffic flows...',
    rows: 2,
  },
  {
    key: 'containment',
    label: 'Immediate Containment',
    placeholder: 'Specify safe short-term isolation or mitigation steps without breaking core services...',
    rows: 2,
  },
  {
    key: 'remediation',
    label: 'Remediation & Hardening',
    placeholder: 'Provide exact configuration changes, rules, or controls to permanently fix the issue...',
    rows: 3,
  },
  {
    key: 'verification',
    label: 'Verification & Operational Checks',
    placeholder: 'Explain how to validate the fix and confirm legitimate services remain healthy...',
    rows: 2,
  },
];

export function composeStructuredReport(report: StructuredReportDraft): string {
  const sections: string[] = [];
  for (const field of STRUCTURED_REPORT_FIELDS) {
    const val = (report[field.key] ?? '').trim();
    if (val) {
      sections.push(`${field.label}:\n${val}`);
    }
  }
  return sections.join('\n\n').trim();
}

interface InvestigationReportFormProps {
  answerFormat: 'freeform' | 'structured';
  onChangeAnswerFormat: (format: 'freeform' | 'structured') => void;
  answer: string;
  onChangeAnswer: (value: string) => void;
  structuredReport: StructuredReportDraft;
  onChangeStructuredField: (key: keyof StructuredReportDraft, value: string) => void;
  recommendedSections?: string[];
  notes: string;
  onChangeNotes: (value: string) => void;
  showNotebookInline?: boolean;
  attemptsUsed: number;
  maxAttempts: number;
  isCompleted: boolean;
  canRetry: boolean;
  submitting: boolean;
  viewingSolution: boolean;
  confirmViewSolution: boolean;
  onOpenConfirmViewSolution: () => void;
  onCancelConfirmViewSolution: () => void;
  onConfirmViewSolution: () => void;
  submitError: string | null;
  hideSubmitButton?: boolean;
  onSubmit: (e: React.FormEvent) => void;
  onRetrySubmit: () => void;
}

export function InvestigationReportForm({
  answerFormat,
  onChangeAnswerFormat,
  answer,
  onChangeAnswer,
  structuredReport,
  onChangeStructuredField,
  recommendedSections,
  notes,
  onChangeNotes,
  showNotebookInline = true,
  attemptsUsed,
  maxAttempts,
  isCompleted,
  canRetry,
  submitting,
  viewingSolution,
  confirmViewSolution,
  onOpenConfirmViewSolution,
  onCancelConfirmViewSolution,
  onConfirmViewSolution,
  submitError,
  hideSubmitButton = false,
  onSubmit,
  onRetrySubmit,
}: InvestigationReportFormProps) {
  const composedText =
    answerFormat === 'structured' ? composeStructuredReport(structuredReport) : answer;
  const effectiveLength = composedText.length;
  const maxChars = 6000;
  const recommendedSet = new Set(recommendedSections ?? []);

  return (
    <div className="space-y-4">
      <form
        onSubmit={onSubmit}
        className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs dark:shadow-none"
      >
        {/* Mode Switch & Counter */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="space-y-1">
            <label
              htmlFor={answerFormat === 'freeform' ? 'dynamic-answer-input' : 'structured-rootCause'}
              className="text-sm font-semibold text-slate-900 dark:text-slate-100 block"
            >
              Your Investigation Answer &amp; Remediation Plan
            </label>
            <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              <span>
                Attempt {Math.min(maxAttempts, isCompleted ? attemptsUsed : attemptsUsed + 1)} /{' '}
                {maxAttempts}
              </span>
              <span aria-hidden="true">·</span>
              <span className={effectiveLength > maxChars ? 'text-rose-600 dark:text-rose-400' : ''}>
                {effectiveLength.toLocaleString()} / {maxChars.toLocaleString()} chars
              </span>
            </div>
          </div>

          <div
            role="group"
            aria-label="Answer format"
            className="inline-flex items-center p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
          >
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onChangeAnswerFormat('freeform');
              }}
              aria-pressed={answerFormat === 'freeform'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                answerFormat === 'freeform'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
              }`}
            >
              <FileEdit className="w-3.5 h-3.5" />
              Free-Form
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onChangeAnswerFormat('structured');
              }}
              aria-pressed={answerFormat === 'structured'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                answerFormat === 'structured'
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              Structured Report
            </button>
          </div>
        </div>

        {/* Input surface */}
        {answerFormat === 'freeform' ? (
          <textarea
            id="dynamic-answer-input"
            rows={7}
            maxLength={maxChars}
            disabled={submitting || viewingSolution || isCompleted}
            value={answer}
            onChange={(e) => onChangeAnswer(e.target.value)}
            placeholder="Explain the root cause, cite specific indicators from the evidence above, state safe containment and remediation steps, and include how you would verify the fix..."
            className="w-full p-3.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60 leading-relaxed"
          />
        ) : (
          <div className="space-y-3.5">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Complete the sections relevant to this incident. Sections marked{' '}
              <span className="text-sky-700 dark:text-sky-400 font-medium">Recommended</span> align
              with the grading rubric for this difficulty tier.
            </p>
            <div className="grid grid-cols-1 gap-3">
              {STRUCTURED_REPORT_FIELDS.map((field) => {
                const isRecommended = recommendedSet.has(field.key);
                return (
                  <div key={field.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor={`structured-${field.key}`}
                        className="text-xs font-semibold text-slate-800 dark:text-slate-200"
                      >
                        {field.label}
                      </label>
                      {isRecommended && (
                        <span className="text-[11px] font-medium text-sky-700 dark:text-sky-400">
                          Recommended
                        </span>
                      )}
                    </div>
                    <textarea
                      id={`structured-${field.key}`}
                      rows={field.rows}
                      disabled={submitting || viewingSolution || isCompleted}
                      value={structuredReport[field.key] ?? ''}
                      onChange={(e) => onChangeStructuredField(field.key, e.target.value)}
                      placeholder={field.placeholder}
                      className="w-full p-2.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500 disabled:opacity-60 leading-relaxed"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{submitError}</span>
            </div>
            {!isCompleted && composedText.trim().length > 0 && (
              <button
                type="button"
                onClick={onRetrySubmit}
                disabled={submitting || viewingSolution}
                className="px-3 py-2 min-h-[38px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-900 dark:text-rose-100 rounded-md transition-colors whitespace-nowrap shrink-0 self-end sm:self-center"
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
            className="p-4 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/25 space-y-3"
          >
            <p className="text-xs text-amber-950 dark:text-amber-100 leading-relaxed">
              Viewing the solution will end this challenge. You can review the full technical
              explanation and start a new challenge afterward.
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onCancelConfirmViewSolution}
                disabled={viewingSolution}
                className="px-3.5 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-transparent text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                Keep Investigating
              </button>
              <button
                type="button"
                onClick={onConfirmViewSolution}
                disabled={viewingSolution}
                className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                Confirm &amp; View Solution
              </button>
            </div>
          </div>
        )}

        {(!hideSubmitButton || !isCompleted) && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {isCompleted
                ? 'Challenge review complete.'
                : 'Graded against the scenario rubric; vendor-equivalent solutions earn full credit.'}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              {!isCompleted && (
                <button
                  type="button"
                  onClick={onOpenConfirmViewSolution}
                  disabled={submitting || viewingSolution || confirmViewSolution}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-medium bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-300 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {viewingSolution ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading Solution...
                    </>
                  ) : (
                    <>
                      <BookOpen className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      View Solution
                    </>
                  )}
                </button>
              )}

              {!hideSubmitButton && (
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    viewingSolution ||
                    isCompleted ||
                    composedText.trim().length === 0 ||
                    effectiveLength > maxChars
                  }
                  className="inline-flex items-center gap-2 px-5 py-2 min-h-[42px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Evaluating Answer...
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      {canRetry ? 'Revise & Resubmit' : 'Submit Answer'}
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        )}
      </form>

      {showNotebookInline && (
        <InvestigationNotebook notes={notes} onChangeNotes={onChangeNotes} />
      )}
    </div>
  );
}

export function InvestigationNotebook({
  notes,
  onChangeNotes,
  inputId = 'investigation-notebook-input',
}: {
  notes: string;
  onChangeNotes: (value: string) => void;
  inputId?: string;
}) {
  return (
    <section
      aria-label="Investigation Notebook"
      className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2 shadow-xs dark:shadow-none"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200"
        >
          <NotebookPen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          Investigation Notebook
        </label>
        <span className="text-[11px] text-slate-500">
          Private scratchpad — not submitted for grading
        </span>
      </div>
      <textarea
        id={inputId}
        rows={4}
        value={notes}
        onChange={(e) => onChangeNotes(e.target.value)}
        placeholder="Track hypotheses, timelines, correlated IPs, ASN paths, or commands to double-check..."
        className="w-full p-3 bg-slate-50 dark:bg-slate-950/90 border border-slate-300 dark:border-slate-800 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:border-sky-500 leading-relaxed"
      />
    </section>
  );
}
