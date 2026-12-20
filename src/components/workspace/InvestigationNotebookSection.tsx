import React from 'react';
import { AlertCircle, CheckCircle2, CloudOff, Loader2, NotebookPen, RefreshCw } from 'lucide-react';
import { NOTEBOOK_SYNC_LABELS, type SaveProgressState } from '../../utils/saveStatus';

export interface DraftConflictBannerInfo {
  message: string;
  latestRevision: number;
  hasCloudDraft: boolean;
}

export interface InvestigationNotebookSectionProps {
  value: string;
  onChange: (value: string) => void;
  syncState?: SaveProgressState;
  syncError?: string | null;
  onRetrySave?: () => void;
  conflict?: DraftConflictBannerInfo | null;
  onResolveConflictKeepLocal?: () => void;
  onResolveConflictLoadCloud?: () => void;
  inputId?: string;
  placeholder?: string;
  helperText?: string;
  disabled?: boolean;
}

export const InvestigationNotebookSection: React.FC<InvestigationNotebookSectionProps> = ({
  value,
  onChange,
  syncState = 'idle',
  syncError,
  onRetrySave,
  conflict = null,
  onResolveConflictKeepLocal,
  onResolveConflictLoadCloud,
  inputId = 'workspace-investigation-notes',
  placeholder = 'Record suspicious IPs, hostnames, timestamps, log correlations, and working hypotheses...',
  helperText = 'Private scratchpad — not graded. Automatically preserved as you switch between Evidence, Topology, and Tasks.',
  disabled = false,
}) => {
  const canRetry = Boolean(
    onRetrySave && !conflict && (syncState === 'failed' || syncState === 'saved_local_pending_cloud')
  );

  return (
    <section
      data-workspace-section="notes"
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          id={`${inputId}-label`}
          htmlFor={inputId}
          className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100"
        >
          <NotebookPen className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <span>Notes</span>
          <span className="sr-only"> (Investigation Notebook)</span>
        </label>

        <div
          data-testid="notebook-sync-status"
          data-sync-state={syncState}
          title={syncError || undefined}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400"
          aria-live="polite"
          role={syncState === 'failed' ? 'alert' : 'status'}
        >
          {syncState === 'saving' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              <span className="text-sky-700 dark:text-sky-300">{NOTEBOOK_SYNC_LABELS.saving}</span>
            </>
          ) : syncState === 'saved' ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="text-emerald-700 dark:text-emerald-400">{NOTEBOOK_SYNC_LABELS.saved}</span>
            </>
          ) : syncState === 'saved_local_pending_cloud' ? (
            <>
              <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span className="text-amber-700 dark:text-amber-300">{NOTEBOOK_SYNC_LABELS.saved_local_pending_cloud}</span>
            </>
          ) : syncState === 'failed' ? (
            <>
              <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
              <span className="text-rose-700 dark:text-rose-300 font-medium">{NOTEBOOK_SYNC_LABELS.failed}</span>
            </>
          ) : (
            <span>{NOTEBOOK_SYNC_LABELS.idle}</span>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={onRetrySave}
              disabled={disabled}
              className="inline-flex items-center gap-1 ml-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className="w-3 h-3" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      </div>

      {conflict && (
        <div
          data-testid="draft-conflict-banner"
          role="alert"
          className="rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2.5 text-xs text-amber-950 dark:text-amber-100 space-y-2"
        >
          <p className="font-medium leading-relaxed">{conflict.message}</p>
          <div className="flex flex-wrap items-center gap-2">
            {onResolveConflictKeepLocal && (
              <button
                type="button"
                data-testid="resolve-conflict-keep-local"
                onClick={onResolveConflictKeepLocal}
                disabled={disabled}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-amber-500/70 dark:border-amber-600 bg-amber-600 hover:bg-amber-700 text-white font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                Keep My Edits &amp; Save
              </button>
            )}
            {onResolveConflictLoadCloud && (
              <button
                type="button"
                data-testid="resolve-conflict-load-cloud"
                onClick={onResolveConflictLoadCloud}
                disabled={disabled}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 font-semibold transition-colors cursor-pointer disabled:opacity-50"
              >
                Load Latest Cloud Draft
              </button>
            )}
          </div>
        </div>
      )}

      <p className="text-xs text-slate-500 dark:text-slate-400">{helperText}</p>

      <textarea
        id={inputId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        rows={4}
        placeholder={placeholder}
        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500/40 focus:border-sky-500 disabled:opacity-60 resize-y min-h-[104px]"
      />
    </section>
  );
};
