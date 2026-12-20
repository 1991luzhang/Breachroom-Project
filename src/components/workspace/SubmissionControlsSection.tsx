import React from 'react';
import { AlertCircle, BookOpen, Check, CloudOff, Loader2, RefreshCw, Save, Send } from 'lucide-react';
import { SAVE_STATUS_LABELS, type SaveProgressState } from '../../utils/saveStatus';

export interface SubmissionControlsSectionProps {
  isResubmit: boolean;
  canSubmit: boolean;
  isSubmitting: boolean;
  submittingLabel?: string;
  submittingDetail?: string;
  submitButtonType?: 'submit' | 'button';
  onSubmit?: () => void;
  submitDisabledReason?: string | null;
  error?: string | null;
  onRetry?: () => void;
  helperText?: string;
  showSaveButton?: boolean;
  canSave?: boolean;
  isSaving?: boolean;
  saveState?: SaveProgressState;
  saveLabel?: string;
  saveError?: string | null;
  onSave?: () => void;
  showViewSolutionButton?: boolean;
  canRevealSolution?: boolean;
  isRevealingSolution?: boolean;
  viewSolutionLabel?: string;
  viewSolutionConfirmTitle?: string;
  viewSolutionConfirmBody?: string;
  confirmViewSolutionOpen?: boolean;
  onRequestViewSolution?: () => void;
  onConfirmViewSolution?: () => void;
  onCancelViewSolution?: () => void;
  secondaryActions?: React.ReactNode;
}

export const SubmissionControlsSection: React.FC<SubmissionControlsSectionProps> = ({
  isResubmit,
  canSubmit,
  isSubmitting,
  submittingLabel = 'Evaluating Answer...',
  submittingDetail,
  submitButtonType = 'button',
  onSubmit,
  submitDisabledReason,
  error,
  onRetry,
  helperText,
  showSaveButton = false,
  canSave = true,
  isSaving = false,
  saveState = 'idle',
  saveLabel = 'Save Progress',
  saveError,
  onSave,
  showViewSolutionButton = false,
  canRevealSolution = true,
  isRevealingSolution = false,
  viewSolutionLabel = 'View Solution',
  viewSolutionConfirmTitle = 'Reveal Official Solution?',
  viewSolutionConfirmBody = 'Viewing the official solution unlocks the complete root-cause analysis and remediation walkthrough.',
  confirmViewSolutionOpen = false,
  onRequestViewSolution,
  onConfirmViewSolution,
  onCancelViewSolution,
  secondaryActions,
}) => {
  const buttonText = isSubmitting
    ? submittingLabel
    : isResubmit
      ? 'Re-submit Answer'
      : 'Submit Answer';

  const effectiveSaving = isSaving || saveState === 'saving';
  const saveButtonText = effectiveSaving
    ? SAVE_STATUS_LABELS.saving
    : saveState === 'idle'
      ? saveLabel
      : SAVE_STATUS_LABELS[saveState];

  return (
    <section
      data-workspace-section="submission"
      aria-label="Submit investigation answer"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-3"
    >
      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-3 text-sm text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-500/50 bg-white dark:bg-rose-950/60 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/60 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Retry Evaluation
            </button>
          )}
        </div>
      )}

      {(isSubmitting || isRevealingSolution) && submittingDetail && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-lg border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-950/30 px-3.5 py-2.5 text-xs text-sky-800 dark:text-sky-200 flex items-center gap-2"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <span>{submittingDetail}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {showSaveButton && onSave && (
            <button
              type="button"
              data-testid="workspace-save-progress-btn"
              data-save-state={saveState}
              title={saveError || undefined}
              onClick={onSave}
              disabled={!canSave || effectiveSaving || isSubmitting || isRevealingSolution}
              aria-busy={effectiveSaving}
              className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border font-medium text-sm px-4 py-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                saveState === 'saved'
                  ? 'border-emerald-300 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40'
                  : saveState === 'saved_local_pending_cloud'
                    ? 'border-amber-300 dark:border-amber-500/50 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40'
                    : saveState === 'failed'
                      ? 'border-rose-300 dark:border-rose-500/50 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40'
                      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
              }`}
            >
              {effectiveSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : saveState === 'saved' ? (
                <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              ) : saveState === 'saved_local_pending_cloud' ? (
                <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : saveState === 'failed' ? (
                <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" aria-hidden="true" />
              ) : (
                <Save className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{saveButtonText}</span>
            </button>
          )}

          <button
            type={submitButtonType}
            onClick={submitButtonType === 'button' ? onSubmit : undefined}
            disabled={!canSubmit || isSubmitting}
            aria-busy={isSubmitting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 font-semibold text-sm px-5 py-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
          >
            {isSubmitting ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{buttonText}</span>
          </button>

          {showViewSolutionButton && onRequestViewSolution && (
            <button
              type="button"
              onClick={onRequestViewSolution}
              disabled={!canRevealSolution || isRevealingSolution || isSubmitting}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium text-sm px-4 py-2.5 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isRevealingSolution ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <BookOpen className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{viewSolutionLabel}</span>
            </button>
          )}

          {secondaryActions}
        </div>

        {(submitDisabledReason || helperText) && (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {submitDisabledReason || helperText}
          </p>
        )}
      </div>

      {confirmViewSolutionOpen && onConfirmViewSolution && onCancelViewSolution && (
        <div
          role="dialog"
          aria-modal="false"
          aria-labelledby="confirm-view-solution-title"
          className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-3"
        >
          <div className="space-y-1">
            <h4
              id="confirm-view-solution-title"
              className="text-sm font-semibold text-amber-950 dark:text-amber-200"
            >
              {viewSolutionConfirmTitle}
            </h4>
            <p className="text-xs text-amber-800 dark:text-amber-300/90 leading-relaxed">
              {viewSolutionConfirmBody}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onCancelViewSolution}
              disabled={isRevealingSolution}
              className="inline-flex items-center justify-center min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              Keep Investigating
            </button>
            <button
              type="button"
              onClick={onConfirmViewSolution}
              disabled={isRevealingSolution}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] rounded-lg bg-amber-600 hover:bg-amber-500 text-white px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              {isRevealingSolution && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              Confirm &amp; View Solution
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
