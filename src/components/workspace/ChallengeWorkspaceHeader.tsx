import { useEffect, useRef, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  Cloud,
  CloudOff,
  Lightbulb,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { CloudSyncStatus } from '../../types/game';
import {
  FavoriteAndHintControls,
  type FavoriteAndHintControlsProps,
} from './FavoriteAndHintControls';

export interface ChallengeHeaderMetaItem {
  id: string;
  label: string;
  tone?: 'default' | 'accent' | 'success' | 'warning' | 'mono';
}

export interface ChallengeWorkspaceHeaderProps extends FavoriteAndHintControlsProps {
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
  hintsRevealed: number;
  hintsTotal: number;
  revealedHints: string[];
  hintError?: string | null;
  hintNote?: string | null;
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
 * domain, Favorite & Hint controls, sync status, and revealed hints identically.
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
  hintsRevealed,
  hintsTotal,
  revealedHints,
  hintError,
  hintNote,
  statusBanner,
}: ChallengeWorkspaceHeaderProps) {
  const hintsDisclosureRef = useRef<HTMLDetailsElement | null>(null);
  const hintErrorRef = useRef<HTMLDivElement | null>(null);
  const prevRevealedCountRef = useRef(revealedHints.length);
  const prevHintErrorRef = useRef<string | null | undefined>(hintError);

  useEffect(() => {
    if (revealedHints.length > prevRevealedCountRef.current) {
      if (hintsDisclosureRef.current) {
        hintsDisclosureRef.current.open = true;
        hintsDisclosureRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      }
    }
    prevRevealedCountRef.current = revealedHints.length;
  }, [revealedHints.length]);

  useEffect(() => {
    if (hintError && hintError !== prevHintErrorRef.current) {
      hintErrorRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }
    prevHintErrorRef.current = hintError;
  }, [hintError]);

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

      {/* Primary Title + Domain/Difficulty Metadata (Left) and Favorite + Hint Controls (Upper-Right) */}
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
          <FavoriteAndHintControls
            favorite={favorite}
            onToggleFavorite={onToggleFavorite}
            favoriteDisabled={favoriteDisabled}
          />
          {overflowMenu}
        </div>
      </div>

      {/* Hint Error Banner */}
      {hintError && (
        <div
          ref={hintErrorRef}
          role="alert"
          className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg border bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 text-xs"
        >
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
          <span>{hintError}</span>
        </div>
      )}

      {/* Unlocked Hints Disclosure (rendered cleanly right beneath header controls) */}
      {revealedHints.length > 0 && (
        <details
          ref={hintsDisclosureRef}
          open
          className="bg-amber-50/80 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/50 rounded-xl group"
        >
          <summary className="px-4 py-2.5 min-h-[40px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs select-none">
            <span className="font-semibold text-amber-900 dark:text-amber-300 inline-flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                Hints Revealed ({hintsRevealed}/{hintsTotal})
              </span>
            </span>
            <span className="inline-flex items-center gap-2 font-mono text-[11px] text-amber-800 dark:text-amber-400/90 tabular-nums">
              {hintNote && <span>{hintNote}</span>}
              <ChevronDown
                className="w-3.5 h-3.5 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </span>
          </summary>
          <ol className="px-4 pb-3 pt-2 border-t border-amber-200/80 dark:border-amber-800/35 space-y-1.5">
            {revealedHints.map((hint, idx) => (
              <li
                key={`revealed-hint-${idx}`}
                className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed"
              >
                <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 mr-2">
                  Hint {idx + 1}:
                </span>
                {hint}
              </li>
            ))}
          </ol>
        </details>
      )}

      {/* Optional Mode-Specific Contextual Banner */}
      {statusBanner}
    </header>
  );
}
