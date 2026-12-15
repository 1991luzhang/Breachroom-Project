import {
  AlertTriangle,
  BookOpen,
  Loader2,
  NotebookPen,
  Send,
} from 'lucide-react';
import type { RubricCategoryAssessment, StructuredReportDraft } from '../types/game';
import {
  InvestigationTaskField,
  type InvestigationTaskFieldEval,
} from './workspace/InvestigationTaskField';

export const EMPTY_STRUCTURED_REPORT: StructuredReportDraft = {
  rootCause: '',
  supportingEvidence: '',
  impactAssessment: '',
  containment: '',
  remediation: '',
  verification: '',
};

export interface StructuredReportFieldDefinition {
  key: keyof StructuredReportDraft;
  label: string;
  prompt: string;
  placeholder: string;
  rows: number;
}

export const STRUCTURED_REPORT_FIELDS: ReadonlyArray<StructuredReportFieldDefinition> = [
  {
    key: 'rootCause',
    label: 'Root Cause',
    prompt:
      'Identify the primary vulnerability, misconfiguration, or attack mechanism behind the incident.',
    placeholder: 'State the exact vulnerability, misconfiguration, or attack mechanism...',
    rows: 3,
  },
  {
    key: 'supportingEvidence',
    label: 'Supporting Evidence',
    prompt:
      'Cite specific IPs, timestamps, device configs, hashes, or log entries that prove your findings.',
    placeholder: 'Cite specific IPs, timestamps, configs, hashes, or log entries observed...',
    rows: 2,
  },
  {
    key: 'impactAssessment',
    label: 'Impact & Scope',
    prompt:
      'Describe the affected hosts, network segments, accounts, or traffic flows impacted by the incident.',
    placeholder: 'Identify affected systems, segments, accounts, or traffic flows...',
    rows: 2,
  },
  {
    key: 'containment',
    label: 'Immediate Containment',
    prompt:
      'Specify safe short-term isolation or mitigation steps that avoid disrupting legitimate services.',
    placeholder: 'Specify safe short-term isolation or mitigation steps without breaking core services...',
    rows: 2,
  },
  {
    key: 'remediation',
    label: 'Remediation & Hardening',
    prompt:
      'Provide exact configuration changes, rules, or security controls to permanently fix the issue.',
    placeholder: 'Provide exact configuration changes, rules, or controls to permanently fix the issue...',
    rows: 3,
  },
  {
    key: 'verification',
    label: 'Verification & Operational Checks',
    prompt:
      'Explain how to validate the fix and confirm legitimate production services remain healthy.',
    placeholder: 'Explain how to validate the fix and confirm legitimate services remain healthy...',
    rows: 2,
  },
];

export function hasStructuredReportContent(
  report: StructuredReportDraft | null | undefined
): boolean {
  if (!report) return false;
  return STRUCTURED_REPORT_FIELDS.some((field) => (report[field.key] ?? '').trim().length > 0);
}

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

const SECTION_LABEL_TO_KEY: ReadonlyArray<{
  key: keyof StructuredReportDraft;
  pattern: RegExp;
}> = [
  { key: 'rootCause', pattern: /^Root Cause:\s*$/i },
  { key: 'supportingEvidence', pattern: /^Supporting Evidence:\s*$/i },
  { key: 'impactAssessment', pattern: /^Impact & Scope:\s*$/i },
  { key: 'containment', pattern: /^Immediate Containment:\s*$/i },
  { key: 'remediation', pattern: /^Remediation & Hardening:\s*$/i },
  { key: 'verification', pattern: /^Verification & Operational Checks:\s*$/i },
];

/**
 * Hydrates a StructuredReportDraft from an existing structured draft or legacy
 * free-form answer text so previously saved challenges and drafts load with
 * zero data loss.
 */
export function hydrateStructuredReportFromAnswer(
  legacyAnswer: string | null | undefined,
  existingStructured: StructuredReportDraft | null | undefined
): StructuredReportDraft {
  const base: StructuredReportDraft = {
    ...EMPTY_STRUCTURED_REPORT,
    ...(existingStructured ?? {}),
  };
  if (hasStructuredReportContent(base)) {
    return base;
  }

  const trimmed = (legacyAnswer ?? '').trim();
  if (!trimmed) {
    return base;
  }

  const parsed: StructuredReportDraft = { ...EMPTY_STRUCTURED_REPORT };
  const lines = trimmed.split(/\r?\n/);
  let currentKey: keyof StructuredReportDraft | null = null;
  let matchedAnyHeader = false;
  const buffers: Record<keyof StructuredReportDraft, string[]> = {
    rootCause: [],
    supportingEvidence: [],
    impactAssessment: [],
    containment: [],
    remediation: [],
    verification: [],
  };

  for (const line of lines) {
    const headerMatch = SECTION_LABEL_TO_KEY.find((entry) => entry.pattern.test(line.trim()));
    if (headerMatch) {
      currentKey = headerMatch.key;
      matchedAnyHeader = true;
      continue;
    }
    if (currentKey) {
      buffers[currentKey].push(line);
    }
  }

  if (matchedAnyHeader) {
    for (const field of STRUCTURED_REPORT_FIELDS) {
      parsed[field.key] = buffers[field.key].join('\n').trim();
    }
    if (hasStructuredReportContent(parsed)) {
      return parsed;
    }
  }

  // Legacy unformatted free-form text: preserve safely in Root Cause so nothing is lost.
  return {
    ...EMPTY_STRUCTURED_REPORT,
    rootCause: trimmed,
  };
}

function matchRubricCategoryToFieldKey(
  category: string
): keyof StructuredReportDraft | null {
  const lower = category.toLowerCase();
  if (/root[\s-]*cause|diagnosis|mechanism|vulnerability/.test(lower)) {
    return 'rootCause';
  }
  if (/evidence|artifact|log|telemetry|correlation|interpretation|indicator/.test(lower)) {
    return 'supportingEvidence';
  }
  if (/impact|scope|blast|affected/.test(lower)) {
    return 'impactAssessment';
  }
  if (/contain|isolat|mitigat/.test(lower)) {
    return 'containment';
  }
  if (/remediat|harden|fix|patch|config|corrective/.test(lower)) {
    return 'remediation';
  }
  if (/verif|validat|check|prevent|monitor|operational/.test(lower)) {
    return 'verification';
  }
  return null;
}

export function mapRubricBreakdownToFieldEvaluations(
  rubricBreakdown: RubricCategoryAssessment[] | undefined
): Partial<Record<keyof StructuredReportDraft, InvestigationTaskFieldEval>> {
  if (!Array.isArray(rubricBreakdown) || rubricBreakdown.length === 0) {
    return {};
  }

  const mapped: Partial<Record<keyof StructuredReportDraft, InvestigationTaskFieldEval>> = {};
  for (const item of rubricBreakdown) {
    const fieldKey = matchRubricCategoryToFieldKey(item.category);
    if (!fieldKey || mapped[fieldKey]) continue;

    const status: InvestigationTaskFieldEval['status'] =
      item.assessment === 'strong'
        ? 'correct'
        : item.assessment === 'partial'
          ? 'partial'
          : item.assessment === 'missing'
            ? 'missing'
            : 'incorrect';

    mapped[fieldKey] = {
      status,
      scorePercent: Math.round(item.scorePercent),
      feedback: item.rationale,
    };
  }
  return mapped;
}

interface InvestigationReportFormProps {
  structuredReport: StructuredReportDraft;
  onChangeStructuredField: (key: keyof StructuredReportDraft, value: string) => void;
  recommendedSections?: string[];
  rubricBreakdown?: RubricCategoryAssessment[];
  modifiedAfterEvalKeys?: Array<keyof StructuredReportDraft>;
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
  structuredReport,
  onChangeStructuredField,
  recommendedSections,
  rubricBreakdown,
  modifiedAfterEvalKeys = [],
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
  const composedText = composeStructuredReport(structuredReport);
  const effectiveLength = composedText.length;
  const maxChars = 6000;

  return (
    <div className="space-y-4">
      <form
        onSubmit={onSubmit}
        className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs dark:shadow-none"
      >
        <DynamicInvestigationTaskInputs
          structuredReport={structuredReport}
          onChangeStructuredField={onChangeStructuredField}
          recommendedSections={recommendedSections}
          rubricBreakdown={rubricBreakdown}
          modifiedAfterEvalKeys={modifiedAfterEvalKeys}
          attemptsUsed={attemptsUsed}
          maxAttempts={maxAttempts}
          isCompleted={isCompleted}
          disabled={submitting || viewingSolution}
        />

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
                      {canRetry ? 'Re-submit Answer' : 'Submit Answer'}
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

export interface DynamicInvestigationTaskInputsProps {
  structuredReport: StructuredReportDraft;
  onChangeStructuredField: (key: keyof StructuredReportDraft, value: string) => void;
  recommendedSections?: string[];
  rubricBreakdown?: RubricCategoryAssessment[];
  modifiedAfterEvalKeys?: Array<keyof StructuredReportDraft>;
  attemptsUsed: number;
  maxAttempts: number;
  isCompleted: boolean;
  disabled: boolean;
}

/**
 * Structured investigation tasks for Dynamic Challenge Mode, rendered with the
 * exact same InvestigationTaskField layout, typography, spacing, monospace
 * inputs, and inline per-field feedback as Training Academy.
 */
export function DynamicInvestigationTaskInputs({
  structuredReport,
  onChangeStructuredField,
  recommendedSections,
  rubricBreakdown,
  modifiedAfterEvalKeys = [],
  attemptsUsed,
  maxAttempts,
  isCompleted,
  disabled,
}: DynamicInvestigationTaskInputsProps) {
  const composedText = composeStructuredReport(structuredReport);
  const effectiveLength = composedText.length;
  const maxChars = 6000;
  const recommendedSet = new Set(recommendedSections ?? []);
  const fieldEvaluations = mapRubricBreakdownToFieldEvaluations(rubricBreakdown);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <span>
          Complete the investigation tasks below. Fields marked{' '}
          <span className="text-sky-700 dark:text-sky-400 font-medium">Recommended</span> align
          directly with the scenario rubric.
        </span>
        <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
          <span>
            Attempt {Math.min(maxAttempts, isCompleted ? attemptsUsed : attemptsUsed + 1)} /{' '}
            {maxAttempts}
          </span>
          <span aria-hidden="true">·</span>
          <span className={effectiveLength > maxChars ? 'text-rose-600 dark:text-rose-400 font-semibold' : ''}>
            {effectiveLength.toLocaleString()} / {maxChars.toLocaleString()} chars
          </span>
        </div>
      </div>

      <div className="space-y-4">
        {STRUCTURED_REPORT_FIELDS.map((field) => {
          const isRecommended = recommendedSet.has(field.key);
          const fieldEval = fieldEvaluations[field.key] ?? null;
          const metaText = fieldEval && typeof fieldEval.scorePercent === 'number'
            ? `${fieldEval.scorePercent}%`
            : isRecommended
              ? 'Recommended'
              : 'Optional';

          return (
            <InvestigationTaskField
              key={field.key}
              id={`structured-${field.key}`}
              label={field.label}
              prompt={field.prompt}
              metaText={metaText}
              metaTone={!fieldEval && isRecommended ? 'accent' : 'default'}
              evaluation={fieldEval}
              modifiedSinceEvaluation={modifiedAfterEvalKeys.includes(field.key)}
            >
              <textarea
                id={`structured-${field.key}`}
                rows={field.rows}
                disabled={disabled || isCompleted}
                value={structuredReport[field.key] ?? ''}
                onChange={(e) => onChangeStructuredField(field.key, e.target.value)}
                placeholder={field.placeholder}
                className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:outline-none resize-y disabled:opacity-60"
              />
            </InvestigationTaskField>
          );
        })}
      </div>
    </div>
  );
}
