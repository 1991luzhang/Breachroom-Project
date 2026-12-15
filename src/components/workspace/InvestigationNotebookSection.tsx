import React from 'react';
import { CheckCircle2, Loader2, NotebookPen } from 'lucide-react';

export interface InvestigationNotebookSectionProps {
  value: string;
  onChange: (value: string) => void;
  syncState?: 'idle' | 'saving' | 'saved';
  inputId?: string;
  placeholder?: string;
  helperText?: string;
  disabled?: boolean;
}

export const InvestigationNotebookSection: React.FC<InvestigationNotebookSectionProps> = ({
  value,
  onChange,
  syncState = 'idle',
  inputId = 'workspace-investigation-notes',
  placeholder = 'Record suspicious IPs, hostnames, timestamps, log correlations, and working hypotheses...',
  helperText = 'Private scratchpad — not graded. Automatically preserved as you switch between Evidence, Topology, and Tasks.',
  disabled = false,
}) => {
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

        <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400" aria-live="polite">
          {syncState === 'saving' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Saving draft...</span>
            </>
          ) : syncState === 'saved' ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <span className="text-emerald-700 dark:text-emerald-400">Auto-saved</span>
            </>
          ) : (
            <span>Auto-saved locally</span>
          )}
        </div>
      </div>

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
