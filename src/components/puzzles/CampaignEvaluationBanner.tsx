import { AlertTriangle } from 'lucide-react';

interface CampaignEvaluationBannerProps {
  message: string;
  attemptsRemaining?: number;
  maxAttempts?: number;
  isReplay?: boolean;
}

export function CampaignEvaluationBanner({
  message,
  attemptsRemaining,
  maxAttempts = 3,
  isReplay = false,
}: CampaignEvaluationBannerProps) {
  const hasAttemptsCount = typeof attemptsRemaining === 'number';
  const clampedRemaining = hasAttemptsCount ? Math.max(0, attemptsRemaining) : null;

  const attemptsBadgeText = isReplay
    ? 'Unlimited replay attempts'
    : clampedRemaining !== null
      ? `${clampedRemaining} ${clampedRemaining === 1 ? 'attempt' : 'attempts'} left (${clampedRemaining} of ${maxAttempts})`
      : null;

  return (
    <div
      role="status"
      aria-label="Evaluation Feedback"
      data-testid="puzzle-evaluation-feedback"
      className="flex flex-wrap items-center justify-between gap-2.5 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
        <span>{message}</span>
      </div>
      {attemptsBadgeText && (
        <span
          data-testid="campaign-post-submit-attempts-left"
          className={`inline-flex items-center px-2.5 py-1 rounded-md border text-xs font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
            isReplay
              ? 'bg-white/80 dark:bg-slate-900/80 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
              : clampedRemaining === 0
                ? 'bg-rose-100 dark:bg-rose-900/60 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-100'
                : clampedRemaining === 1
                  ? 'bg-amber-100 dark:bg-amber-950/70 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  : 'bg-white/80 dark:bg-slate-900/80 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {attemptsBadgeText}
        </span>
      )}
    </div>
  );
}
