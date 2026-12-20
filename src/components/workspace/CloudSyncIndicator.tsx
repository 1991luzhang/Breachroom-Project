import { Cloud, CloudOff, Loader2, RefreshCw } from 'lucide-react';
import type { CloudSyncStatus } from '../../types/game';

export interface CloudSyncIndicatorProps {
  status?: CloudSyncStatus;
  error?: string | null;
  title?: string;
  onRetry?: () => void;
  localStatusLabel?: string | null;
  variant?: 'inline' | 'badge' | 'compact';
}

export function CloudSyncIndicator({
  status = 'idle',
  error,
  title,
  onRetry,
  localStatusLabel,
  variant = 'inline',
}: CloudSyncIndicatorProps) {
  if (variant === 'compact') {
    if (status === 'idle') return null;

    return (
      <span
        role="status"
        title={status === 'error' ? error ?? 'Cloud sync failed' : title}
        className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
          status === 'error'
            ? 'text-rose-700 dark:text-rose-300'
            : status === 'syncing'
              ? 'text-sky-700 dark:text-sky-300'
              : 'text-emerald-700 dark:text-emerald-300/90'
        }`}
      >
        {status === 'syncing' ? (
          <>
            <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
            <span>Cloud syncing...</span>
          </>
        ) : status === 'error' ? (
          <>
            <CloudOff className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Cloud sync failed</span>
          </>
        ) : (
          <>
            <Cloud className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span>Cloud synced</span>
          </>
        )}
      </span>
    );
  }

  if (variant === 'badge') {
    if (status === 'idle') return null;

    const badgeStyle =
      status === 'error'
        ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700/60 text-rose-800 dark:text-rose-200'
        : status === 'syncing'
          ? 'bg-sky-50 dark:bg-slate-900 border-sky-200 dark:border-sky-500/40 text-sky-700 dark:text-sky-300'
          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-emerald-700 dark:text-emerald-300/90';

    return (
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          role="status"
          title={status === 'error' ? error ?? 'Cloud sync failed' : title}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border ${badgeStyle}`}
        >
          {status === 'syncing' ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>Cloud Syncing…</span>
            </>
          ) : status === 'error' ? (
            <>
              <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Sync Failed</span>
            </>
          ) : (
            <>
              <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Cloud Synced</span>
            </>
          )}
        </span>
        {status === 'error' && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            title={error ?? 'Retry Sync'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="inline-flex items-center gap-1.5">
        <span
          role="status"
          title={error ?? 'Cloud sync failed'}
          className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-medium"
        >
          <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Sync Failed</span>
        </span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            title={error ?? 'Retry Cloud Sync'}
            className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-xs font-semibold bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-md transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
    );
  }

  if (status === 'syncing') {
    return (
      <span role="status" className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 font-medium">
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
        <span>Syncing…</span>
      </span>
    );
  }

  if (localStatusLabel) {
    const isFailed = /fail/i.test(localStatusLabel);
    const isPending = /pending/i.test(localStatusLabel);
    const isSaving = /^saving/i.test(localStatusLabel);
    return (
      <span
        role={isFailed ? 'alert' : 'status'}
        className={`font-mono text-[11px] ${
          isFailed
            ? 'text-rose-700 dark:text-rose-300 font-semibold'
            : isPending
              ? 'text-amber-700 dark:text-amber-300 font-medium'
              : isSaving
                ? 'text-sky-700 dark:text-sky-300'
                : 'text-emerald-700 dark:text-emerald-400'
        }`}
      >
        {localStatusLabel}
      </span>
    );
  }

  if (status === 'synced') {
    return (
      <span
        role="status"
        title={title}
        className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300/90 font-medium"
      >
        <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Cloud Synced</span>
      </span>
    );
  }

  return null;
}
