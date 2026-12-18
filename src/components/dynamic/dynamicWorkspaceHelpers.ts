import { EMPTY_STRUCTURED_REPORT } from '../InvestigationReportForm';
import type {
  Difficulty,
  DynamicInvestigationField,
  DynamicSessionDraft,
  EvaluationResultStatus,
  GenerationProgressEvent,
  RubricCategoryAssessment,
  SavedChallengeLibraryQuery,
} from '../../types/game';
import type { InvestigationTaskFieldEvalStatus } from '../workspace';

export const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

export const INITIAL_LIBRARY_QUERY: SavedChallengeLibraryQuery = {
  q: '',
  domain: 'all',
  difficulty: 'all',
  status: 'all',
  favoriteOnly: false,
  dateRange: 'all',
  sortBy: 'lastPlayedAt',
  sortOrder: 'desc',
  page: 1,
  pageSize: 12,
};

export const INITIAL_DYNAMIC_DRAFT: DynamicSessionDraft = {
  difficulty: 'Easy',
  selectedDomain: 'Any Domain',
  challenge: null,
  answer: '',
  answerFormat: 'selection',
  structuredReport: { ...EMPTY_STRUCTURED_REPORT },
  selectedAnswers: {},
  optionOrderByField: {},
  notes: '',
  bookmarkedEvidenceIds: [],
  markedLines: {},
  evaluation: null,
  isReviewMode: false,
  reviewEntry: null,
  attemptHistory: [],
};

export const DYNAMIC_FIELD_STATUS_LABELS: Partial<
  Record<InvestigationTaskFieldEvalStatus, string>
> = {
  correct: 'Correct',
  partial: 'Partially Correct',
  incorrect: 'Incorrect',
  missing: 'Incorrect',
};

export function hasSelectionAnswerInput(
  answers: Record<string, string | string[]> | null | undefined
): boolean {
  if (!answers || typeof answers !== 'object') return false;
  return Object.values(answers).some((val) =>
    Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
  );
}

export function formatDynamicSelectionLabels(
  field: DynamicInvestigationField,
  value: string | string[] | undefined
): string {
  const ids = Array.isArray(value)
    ? value
    : typeof value === 'string' && value.trim()
      ? [value.trim()]
      : [];
  if (ids.length === 0) return 'No selection';
  const labelMap = new Map(field.options.map((o) => [o.id, o.label]));
  return ids.map((id) => labelMap.get(id) ?? id).join('; ');
}

export function formatDynamicSelectionAnswerSummary(
  fields: DynamicInvestigationField[],
  answers: Record<string, string | string[]> | null | undefined
): string {
  if (!Array.isArray(fields) || fields.length === 0 || !answers) return '';
  const lines: string[] = [];
  for (const field of fields) {
    const val = answers[field.id];
    const hasVal = Array.isArray(val)
      ? val.length > 0
      : typeof val === 'string' && val.trim().length > 0;
    if (!hasVal) continue;
    lines.push(`${field.label}: ${formatDynamicSelectionLabels(field, val)}`);
  }
  return lines.join('\n');
}

export function getResultMeta(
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
      borderClass: 'border-emerald-300 dark:border-emerald-700/70',
      badgeClass:
        'bg-emerald-500/15 dark:bg-emerald-500/20 border-emerald-500/40 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300',
      iconBoxClass:
        'bg-emerald-500/15 dark:bg-emerald-500/20 border-emerald-500/40 dark:border-emerald-500/50 text-emerald-600 dark:text-emerald-400',
      textClass: 'text-emerald-600 dark:text-emerald-400',
    };
  }
  if (status === 'partially_correct') {
    return {
      label: 'Partially Correct',
      headline: solutionViewed
        ? 'Partial Credit — Solution Guide Reviewed'
        : 'Partial Assessment — Revision Available',
      borderClass: 'border-amber-300 dark:border-amber-700/70',
      badgeClass:
        'bg-amber-500/15 dark:bg-amber-500/20 border-amber-500/40 dark:border-amber-500/50 text-amber-800 dark:text-amber-300',
      iconBoxClass:
        'bg-amber-500/15 dark:bg-amber-500/20 border-amber-500/40 dark:border-amber-500/50 text-amber-600 dark:text-amber-400',
      textClass: 'text-amber-700 dark:text-amber-400',
    };
  }
  return {
    label: 'Incorrect',
    headline: solutionViewed
      ? 'Solution Guide Reviewed'
      : 'Needs Further Investigation — Review & Retry',
    borderClass: 'border-rose-300 dark:border-rose-700/70',
    badgeClass:
      'bg-rose-500/15 dark:bg-rose-500/20 border-rose-500/40 dark:border-rose-500/50 text-rose-700 dark:text-rose-300',
    iconBoxClass:
      'bg-rose-500/15 dark:bg-rose-500/20 border-rose-500/40 dark:border-rose-500/50 text-rose-600 dark:text-rose-400',
    textClass: 'text-rose-600 dark:text-rose-400',
  };
}

export function getRubricAssessmentStyles(
  assessment: RubricCategoryAssessment['assessment']
) {
  switch (assessment) {
    case 'strong':
      return {
        label: 'Strong',
        textClass: 'text-emerald-700 dark:text-emerald-400',
        barClass: 'bg-emerald-500',
      };
    case 'partial':
      return {
        label: 'Partial',
        textClass: 'text-amber-700 dark:text-amber-400',
        barClass: 'bg-amber-500',
      };
    case 'incorrect':
      return {
        label: 'Incorrect',
        textClass: 'text-rose-700 dark:text-rose-400',
        barClass: 'bg-rose-500',
      };
    case 'missing':
    default:
      return {
        label: 'Missing',
        textClass: 'text-slate-500 dark:text-slate-400',
        barClass: 'bg-slate-400 dark:bg-slate-600',
      };
  }
}

export function getSimpleLoadingStatus(
  event: GenerationProgressEvent | null,
  selectedDifficulty: Difficulty
): { title: string; detail: string } {
  switch (event?.stage) {
    case 'checking_pool':
      return {
        title: 'Finding a matching challenge...',
        detail: 'Checking for an unseen challenge that fits your selection.',
      };
    case 'designing_incident':
    case 'redesigning_incident':
      return {
        title: 'Generating a new challenge...',
        detail: 'Creating a tailored incident scenario.',
      };
    case 'generating_evidence':
      return {
        title: 'Preparing investigation evidence...',
        detail: 'Building realistic logs and system artifacts.',
      };
    case 'validating_deterministically':
    case 'solving_independently':
    case 'reviewing_accuracy':
    case 'correcting_inconsistencies':
    case 'revalidating_corrections':
      return {
        title: 'Validating challenge...',
        detail: 'Verifying technical accuracy before launch.',
      };
    case 'saving_challenge':
      return {
        title: 'Launching challenge...',
        detail: 'Almost ready.',
      };
    default:
      return {
        title: `Preparing your ${selectedDifficulty} challenge...`,
        detail: 'Finding or creating a validated scenario for your selection.',
      };
  }
}
