import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderArchive,
  Loader2,
  Lock,
  MoreHorizontal,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import {
  isGuestSampleDynamicChallengeId,
  LOCKED_CTA_BUTTON_CLASS,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import { ALL_DYNAMIC_DOMAINS } from '../data/dynamicDomains';
import type {
  CloudSyncStatus,
  Difficulty,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
} from '../types/game';
import { resolveSavedBestScorePercent } from '../utils/dynamicChallenges';
import {
  CloudSyncIndicator,
  EmptyStateCard,
  LoadingStateCard,
  StatusBanner,
} from './workspace';

interface Props {
  authenticated: boolean;
  libraryData: SavedChallengeLibraryResponse | null;
  loading: boolean;
  error: string | null;
  cloudSyncStatus?: CloudSyncStatus;
  cloudSyncError?: string | null;
  onRetrySync?: () => void;
  firebaseIdentity?: {
    projectId: string;
    firestoreDatabaseId: string;
    authDomain: string;
  } | null;
  query: SavedChallengeLibraryQuery;
  onQueryChange: (patch: Partial<SavedChallengeLibraryQuery>) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
  onResume: (challengeId: string) => void;
  onReplay: (challengeId: string) => void;
  onResumeReplay?: (challengeId: string) => void;
  replayDraftIds?: ReadonlySet<string>;
  onReview: (challengeId: string) => void;
  onToggleFavorite: (challengeId: string, favorite: boolean) => void;
  onDelete: (challengeId: string) => void;
  failedDeleteId?: string | null;
  onRetryDelete?: (challengeId: string) => void;
  onGoToGenerator: () => void;
  onRequestSignIn: () => void;
  busyChallengeId: string | null;
  busyAction: 'resume' | 'replay' | 'review' | 'delete' | null;
  hideEmptyState?: boolean;
}

const DIFFICULTY_OPTIONS: Array<Difficulty | 'all'> = [
  'all',
  'Easy',
  'Medium',
  'Hard',
  'Expert',
];

function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

export function DynamicChallengeLibrary({
  authenticated,
  libraryData,
  loading,
  error,
  cloudSyncStatus = 'idle',
  cloudSyncError = null,
  onRetrySync,
  firebaseIdentity = null,
  query,
  onQueryChange,
  onResetFilters,
  onRefresh,
  onResume,
  onReplay,
  onResumeReplay,
  replayDraftIds,
  onReview,
  onToggleFavorite,
  onDelete,
  failedDeleteId,
  onRetryDelete,
  onGoToGenerator,
  onRequestSignIn,
  busyChallengeId,
  busyAction,
  hideEmptyState = false,
}: Props) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setOpenMenuId(null);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [openMenuId]);

  const summary = libraryData?.summary ?? {
    total: 0,
    unfinished: 0,
    completed: 0,
    favorites: 0,
    limit: authenticated ? 100 : 1,
  };
  const items = libraryData?.items ?? [];
  const page = libraryData?.page ?? 1;
  const totalPages = libraryData?.totalPages ?? 1;
  const totalFiltered = libraryData?.totalFiltered ?? 0;

  const activeFilterCount = [
    Boolean(query.domain && query.domain !== 'all'),
    Boolean(query.difficulty && query.difficulty !== 'all'),
    Boolean(query.status && query.status !== 'all'),
    Boolean(query.dateRange && query.dateRange !== 'all'),
    Boolean(query.favoriteOnly),
  ].filter(Boolean).length;

  const hasActiveFilters = Boolean(
    (query.q && query.q.trim().length > 0) || activeFilterCount > 0
  );

  return (
    <section aria-label="Saved Challenges Library" className="space-y-4">
      {/* Compact Toolbar: Search + Filters Drawer Toggle + Summary */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="library-search-input" className="sr-only">
              Search saved challenges
            </label>
            <input
              id="library-search-input"
              type="search"
              value={query.q ?? ''}
              onChange={(e) => onQueryChange({ q: e.target.value, page: 1 })}
              placeholder="Search title, domain, or incident ID..."
              className="w-full pl-9 pr-3 py-2 min-h-[44px] sm:min-h-[40px] bg-white dark:bg-slate-900/80 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
            />
          </div>

          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
            aria-label="Filter and sort saved challenges"
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[40px] text-xs font-medium rounded-lg border transition-colors shrink-0 ${
              showFilters || activeFilterCount > 0
                ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                : 'bg-white dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Filters</span>
            {activeFilterCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-sky-700 dark:text-sky-300">
                ({activeFilterCount})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            aria-label="Refresh saved challenges"
            title="Refresh library"
            className="inline-flex items-center justify-center p-2 min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white bg-white dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 rounded-lg transition-colors disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {/* Subtle Unboxed Status Summary Strip + Cloud Sync Status */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 px-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
            <span className="text-slate-800 dark:text-slate-300">
              {summary.total}/{summary.limit} saved
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-amber-700 dark:text-amber-300/90">{summary.unfinished} unfinished</span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="text-emerald-700 dark:text-emerald-400">{summary.completed} completed</span>
            {summary.favorites > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span>{summary.favorites} starred</span>
              </>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {authenticated && (
              <CloudSyncIndicator
                variant="compact"
                status={cloudSyncStatus}
                error={cloudSyncError}
                title={
                  firebaseIdentity
                    ? `Firebase project ${firebaseIdentity.projectId} (${firebaseIdentity.firestoreDatabaseId})`
                    : undefined
                }
              />
            )}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>

        {/* Expandable Filter & Sort Bar */}
        {showFilters && (
          <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-3.5 space-y-2.5 shadow-xs dark:shadow-none">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
              <div>
                <label htmlFor="library-domain-filter" className="sr-only">
                  Filter by domain
                </label>
                <select
                  id="library-domain-filter"
                  value={query.domain ?? 'all'}
                  onChange={(e) => onQueryChange({ domain: e.target.value, page: 1 })}
                  className="w-full px-2.5 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:border-sky-500"
                >
                  <option value="all">All Domains</option>
                  {ALL_DYNAMIC_DOMAINS.map((dom) => (
                    <option key={dom} value={dom}>
                      {dom}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="library-difficulty-filter" className="sr-only">
                  Filter by difficulty
                </label>
                <select
                  id="library-difficulty-filter"
                  value={query.difficulty ?? 'all'}
                  onChange={(e) =>
                    onQueryChange({ difficulty: e.target.value as Difficulty | 'all', page: 1 })
                  }
                  className="w-full px-2.5 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:border-sky-500"
                >
                  {DIFFICULTY_OPTIONS.map((diff) => (
                    <option key={diff} value={diff}>
                      {diff === 'all' ? 'All Difficulties' : diff}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="library-status-filter" className="sr-only">
                  Filter by completion status
                </label>
                <select
                  id="library-status-filter"
                  value={query.status ?? 'all'}
                  onChange={(e) =>
                    onQueryChange({
                      status: e.target.value as 'all' | 'unfinished' | 'completed',
                      page: 1,
                    })
                  }
                  className="w-full px-2.5 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:border-sky-500"
                >
                  <option value="all">All Statuses</option>
                  <option value="unfinished">Unfinished</option>
                  <option value="completed">Completed</option>
                </select>
              </div>

              <div>
                <label htmlFor="library-date-filter" className="sr-only">
                  Filter by generated date
                </label>
                <select
                  id="library-date-filter"
                  value={query.dateRange ?? 'all'}
                  onChange={(e) =>
                    onQueryChange({
                      dateRange: e.target.value as SavedChallengeLibraryQuery['dateRange'],
                      page: 1,
                    })
                  }
                  className="w-full px-2.5 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:border-sky-500"
                >
                  <option value="all">Any Date</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="90d">Last 90 Days</option>
                </select>
              </div>

              <div>
                <label htmlFor="library-sort-select" className="sr-only">
                  Sort saved challenges
                </label>
                <select
                  id="library-sort-select"
                  value={query.sortBy ?? 'lastPlayedAt'}
                  onChange={(e) =>
                    onQueryChange({
                      sortBy: e.target.value as SavedChallengeLibraryQuery['sortBy'],
                      page: 1,
                    })
                  }
                  className="w-full px-2.5 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 focus:border-sky-500"
                >
                  <option value="lastPlayedAt">Sort: Last Played</option>
                  <option value="generatedAt">Sort: Date Generated</option>
                  <option value="bestScore">Sort: Best Score</option>
                  <option value="title">Sort: Title (A–Z)</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                aria-pressed={Boolean(query.favoriteOnly)}
                onClick={() => onQueryChange({ favoriteOnly: !query.favoriteOnly, page: 1 })}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors ${
                  query.favoriteOnly
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 ${query.favoriteOnly ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`}
                />
                Favorites Only
              </button>

              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Showing {items.length} of {totalFiltered}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Error State & Cloud Sync Retry Banner */}
      {(error || (authenticated && cloudSyncStatus === 'error' && cloudSyncError)) && (
        <StatusBanner
          tone="error"
          actions={
            failedDeleteId && onRetryDelete ? (
              <button
                type="button"
                data-testid="dynamic-retry-delete-btn"
                onClick={() => onRetryDelete(failedDeleteId)}
                disabled={Boolean(busyChallengeId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 disabled:opacity-50 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'delete' ? 'animate-spin' : ''}`} />
                Retry Delete
              </button>
            ) : (
              <button
                type="button"
                onClick={onRetrySync ?? onRefresh}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 disabled:opacity-50 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                {cloudSyncStatus === 'error' && onRetrySync ? 'Retry Sync' : 'Retry'}
              </button>
            )
          }
        >
          {error || cloudSyncError}
        </StatusBanner>
      )}

      {/* Loading State */}
      {loading && items.length === 0 && !hideEmptyState && (
        <LoadingStateCard compact title="Loading saved challenges..." />
      )}

      {/* Empty States */}
      {!loading && items.length === 0 && !error && !hideEmptyState && (
        <EmptyStateCard
          icon={<FolderArchive className="w-7 h-7 text-slate-400 dark:text-slate-500" />}
          title={
            summary.total === 0
              ? 'No Saved Challenges Yet'
              : 'No Challenges Match Your Filters'
          }
          description={
            summary.total === 0
              ? 'Validated Dynamic Challenges are saved here automatically so you can resume or review anytime without using extra quota.'
              : 'Try broadening your search terms or resetting active filters.'
          }
          action={
            summary.total === 0 ? (
              authenticated ? (
                <button
                  type="button"
                  onClick={onGoToGenerator}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Generate New Challenge
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onRequestSignIn}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs font-semibold rounded-lg ${LOCKED_CTA_BUTTON_CLASS}`}
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                  {SIGN_UP_TO_UNLOCK_LABEL}
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors"
              >
                Reset All Filters
              </button>
            )
          }
        />
      )}

      {/* Compact List Rows */}
      {items.length > 0 && (
        <div
          ref={menuContainerRef}
          className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl divide-y divide-slate-200 dark:divide-slate-800/80 shadow-xs dark:shadow-none"
        >
          {items.map((item: SavedChallengeSummary) => {
            const isBusy = busyChallengeId === item.challengeId;
            const isConfirmingDelete = confirmDeleteId === item.challengeId;
            const isMenuOpen = openMenuId === item.challengeId;
            const isCompleted = item.status === 'completed';
            const bestScorePercent = resolveSavedBestScorePercent(item);
            const statusLabel = isCompleted
              ? item.solved
                ? 'Solved'
                : 'Completed'
              : item.hasDraft
                ? 'Draft saved'
                : 'Unfinished';

            return (
              <article
                key={item.challengeId}
                className="px-4 py-3.5 hover:bg-slate-50 dark:hover:bg-slate-900/90 transition-colors"
              >
                <div className="flex items-center justify-between gap-3">
                  {/* Left: Title + Essential Metadata */}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {item.favorite && (
                        <Star
                          aria-label="Favorite challenge"
                          className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 fill-amber-500 dark:fill-amber-400 shrink-0"
                        />
                      )}
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.title}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      <span className="text-slate-700 dark:text-slate-300 truncate max-w-[200px] sm:max-w-none">
                        {item.domain}
                      </span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span className="font-medium text-slate-700 dark:text-slate-300">{item.difficulty}</span>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium ${
                          isCompleted
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {isCompleted ? (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <Clock className="w-3 h-3 shrink-0" />
                        )}
                        <span>
                          {statusLabel} · Best {bestScorePercent}%
                        </span>
                      </span>
                      {item.bestScore > 0 && (
                        <>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden md:inline">·</span>
                          <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300 hidden md:inline">
                            {item.bestScore.toLocaleString()} pts
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden lg:inline">·</span>
                      <span className="font-mono text-[11px] text-slate-500 hidden lg:inline">
                        {formatShortDate(item.lastPlayedAt || item.generatedAt)}
                      </span>
                    </div>
                  </div>

                  {/* Right: Single Primary Action + Compact Overflow Menu */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isCompleted && onResumeReplay && replayDraftIds?.has(item.challengeId) ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onResumeReplay(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'replay' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        Resume
                      </button>
                    ) : isCompleted ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onReview(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'review' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <BookOpen className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        )}
                        Review
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onResume(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[40px] sm:min-h-[36px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'resume' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        Resume
                      </button>
                    )}

                    {/* Overflow Menu (Replay, Favorite, Delete) */}
                    <div className="relative">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setOpenMenuId(isMenuOpen ? null : item.challengeId)}
                        aria-label={`More actions for ${item.title}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        title="More actions"
                        className={`inline-flex items-center justify-center p-2 min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] rounded-lg border transition-colors ${
                          isMenuOpen
                            ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-950 dark:text-white'
                            : 'bg-transparent border-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          aria-label={`Actions for ${item.title}`}
                          className="absolute right-0 mt-1.5 w-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl py-1.5 z-30"
                        >
                          <div className="px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 mb-1 text-[11px] font-mono text-slate-500 dark:text-slate-400 space-y-0.5">
                            <div className="text-sky-700 dark:text-sky-400">{item.incidentId}</div>
                            <div
                              className={
                                isCompleted || bestScorePercent > 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : undefined
                              }
                            >
                              Best Score: {bestScorePercent}%
                            </div>
                          </div>

                          <button
                            type="button"
                            role="menuitem"
                            disabled={isBusy}
                            onClick={() => {
                              setOpenMenuId(null);
                              onReplay(item.challengeId);
                            }}
                            className="w-full text-left px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                            Replay Challenge
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setOpenMenuId(null);
                              onToggleFavorite(item.challengeId, !item.favorite);
                            }}
                            className="w-full text-left px-3.5 py-2 min-h-[38px] text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                item.favorite ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : 'text-slate-400'
                              }`}
                            />
                            {item.favorite ? 'Remove Favorite' : 'Mark Favorite'}
                          </button>

                          {(!(!authenticated && isGuestSampleDynamicChallengeId(item.challengeId))) && (
                            <button
                              type="button"
                              role="menuitem"
                              aria-label={`Delete ${item.title}`}
                              onClick={() => {
                                setOpenMenuId(null);
                                setConfirmDeleteId(item.challengeId);
                              }}
                              className="w-full text-left px-3.5 py-2 min-h-[38px] text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 flex items-center gap-2.5 border-t border-slate-200 dark:border-slate-800 mt-1 pt-2"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inline Delete Confirmation (no window.confirm) */}
                {isConfirmingDelete && (
                  <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                    <p className="text-rose-800 dark:text-rose-200/90">
                      Remove <span className="font-semibold text-slate-950 dark:text-white">{item.title}</span>? Your
                      historical scorecard totals remain unchanged.
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 min-h-[36px] text-xs font-medium bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(item.challengeId);
                        }}
                        className="px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-lg transition-colors"
                      >
                        Confirm Delete
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => onQueryChange({ page: Math.max(1, page - 1) })}
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 border border-slate-300 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Previous
          </button>

          <span className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
            Page {page} of {totalPages}
          </span>

          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => onQueryChange({ page: Math.min(totalPages, page + 1) })}
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 border border-slate-300 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg transition-colors"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
