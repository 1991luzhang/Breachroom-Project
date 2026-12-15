import type { ReactNode } from 'react';
import {
  ArrowLeft,
  Cloud,
  CloudOff,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { CloudSyncStatus } from '../../types/game';
import {
  FavoriteControl,
  type FavoriteControlProps,
} from './FavoriteControl';

export interface ChallengeHeaderMetaItem {
  id: string;
  label: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'mono';
}

export interface ChallengeWorkspaceHeaderProps extends FavoriteControlProps {
  title: string;
  difficulty: string;
  domain: string;
  backLabel?: string;
  onBackToLibrary: () => void;
  secondaryBreadcrumb?: ReactNode;
  metaItems?: ChallengeHeaderMetaItem[];
  cloudSyncStatus?: CloudSyncStatus;
  cloudSyncError?: string | null;
  cloudSyncTitle?: string;
  onRetryCloudSync?: () => void;
  localSaveStatusLabel?: string | null;
  overflowMenu?: ReactNode;
  statusBanner?: ReactNode;
}

function getDifficultyColorClass(difficulty: string): string {
  switch (difficulty.toLowerCase()) {
    case 'easy':
      return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    case 'medium':
      return 'text-sky-700 dark:text-sky-400 font-semibold';
    case 'hard':
      return 'text-amber-700 dark:text-amber-400 font-semibold';
    case 'expert':
      return 'text-rose-700 dark:text-rose-400 font-semibold';
    default:
      return 'text-slate-700 dark:text-slate-300 font-semibold';
  }
}

function getMetaToneClass(tone: ChallengeHeaderMetaItem['tone']): string {
  switch (tone) {
    case 'accent':
      return 'text-sky-700 dark:text-sky-400 font-medium';
    case 'success':
      return 'text-emerald-700 dark:text-emerald-400 font-semibold';
    case 'warning':
      return 'text-amber-700 dark:text-amber-300 font-medium';
    case 'mono':
      return 'font-mono tabular-nums text-slate-700 dark:text-slate-300';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

/**
 * Section 1: Standardized Challenge Header shared between Training Academy
 * and Dynamic Challenge Mode. Places navigation, title, difficulty, security
 * domain, Favorite control, sync status, and status banners identically.
 */
export function ChallengeWorkspaceHeader({
  title,
  difficulty,
  domain,
  backLabel = 'Back to Challenge Library',
  onBackToLibrary,
  secondaryBreadcrumb,
  metaItems = [],
  cloudSyncStatus = 'idle',
  cloudSyncError,
  cloudSyncTitle,
  onRetryCloudSync,
  localSaveStatusLabel,
  overflowMenu,
  favorite,
  onToggleFavorite,
  favoriteDisabled,
  statusBanner,
}: ChallengeWorkspaceHeaderProps) {
  return (
    <header
      data-workspace-section="header"
      className="pb-4 border-b border-slate-200 dark:border-slate-800/90 space-y-3"
    >
      {/* Top Navigation & Sync Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
          <button
            type="button"
            onClick={onBackToLibrary}
            className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
          {secondaryBreadcrumb}
        </div>

        {/* Cloud Sync / Local Save Status */}
        <div className="flex items-center gap-2 text-xs shrink-0">
          {cloudSyncStatus === 'error' ? (
            <div className="inline-flex items-center gap-1.5">
              <span
                title={cloudSyncError ?? 'Cloud sync failed'}
                className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-medium"
              >
                <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>Sync Failed</span>
              </span>
              {onRetryCloudSync && (
                <button
                  type="button"
                  onClick={onRetryCloudSync}
                  title={cloudSyncError ?? 'Retry Cloud Sync'}
                  className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] text-xs font-semibold bg-rose-50 dark:bg-rose-500/20 hover:bg-rose-100 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-md transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Retry
                </button>
              )}
            </div>
          ) : cloudSyncStatus === 'syncing' ? (
            <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>Syncing…</span>
            </span>
          ) : localSaveStatusLabel ? (
            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
              {localSaveStatusLabel}
            </span>
          ) : cloudSyncStatus === 'synced' ? (
            <span
              title={cloudSyncTitle}
              className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300/90 font-medium"
            >
              <Cloud className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Cloud Synced</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Primary Title + Domain/Difficulty Metadata (Left) and Favorite Control (Upper-Right) */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-snug text-balance break-words">
            {title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            <span data-testid="challenge-domain" className="font-medium text-slate-800 dark:text-slate-200">
              {domain}
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
              ·
            </span>
            <span data-testid="challenge-difficulty" className={getDifficultyColorClass(difficulty)}>
              {difficulty}
            </span>
            {metaItems.map((item) => (
              <span key={item.id} className="inline-flex items-center gap-2">
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <span className={getMetaToneClass(item.tone)}>{item.label}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 md:justify-end">
          <FavoriteControl
            favorite={favorite}
            onToggleFavorite={onToggleFavorite}
            favoriteDisabled={favoriteDisabled}
          />
          {overflowMenu}
        </div>
      </div>

      {/* Optional Mode-Specific Contextual Banner */}
      {statusBanner}
    </header>
  );
}
