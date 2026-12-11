import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FolderArchive,
  Loader2,
  LogIn,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react';
import { ALL_DYNAMIC_DOMAINS } from '../data/dynamicDomains';
import type {
  Difficulty,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
} from '../types/game';

interface Props {
  authenticated: boolean;
  libraryData: SavedChallengeLibraryResponse | null;
  loading: boolean;
  error: string | null;
  query: SavedChallengeLibraryQuery;
  onQueryChange: (patch: Partial<SavedChallengeLibraryQuery>) => void;
  onResetFilters: () => void;
  onRefresh: () => void;
  onResume: (challengeId: string) => void;
  onReplay: (challengeId: string) => void;
  onReview: (challengeId: string) => void;
  onToggleFavorite: (challengeId: string, favorite: boolean) => void;
  onDelete: (challengeId: string) => void;
  onGoToGenerator: () => void;
  onRequestSignIn: () => void;
  busyChallengeId: string | null;
  busyAction: 'resume' | 'replay' | 'review' | 'delete' | null;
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
    year: 'numeric',
  });
}

function getSeverityTextClass(severity: SavedChallengeSummary['severity']): string {
  if (severity === 'Critical') return 'text-rose-400 font-semibold';
  if (severity === 'High') return 'text-amber-300 font-semibold';
  if (severity === 'Medium') return 'text-sky-300';
  return 'text-slate-300';
}

export function DynamicChallengeLibrary({
  authenticated,
  libraryData,
  loading,
  error,
  query,
  onQueryChange,
  onResetFilters,
  onRefresh,
  onResume,
  onReplay,
  onReview,
  onToggleFavorite,
  onDelete,
  onGoToGenerator,
  onRequestSignIn,
  busyChallengeId,
  busyAction,
}: Props) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const summary = libraryData?.summary ?? {
    total: 0,
    unfinished: 0,
    completed: 0,
    favorites: 0,
    limit: authenticated ? 100 : 10,
  };
  const items = libraryData?.items ?? [];
  const page = libraryData?.page ?? 1;
  const totalPages = libraryData?.totalPages ?? 1;
  const totalFiltered = libraryData?.totalFiltered ?? 0;

  const hasActiveFilters = Boolean(
    (query.q && query.q.trim().length > 0) ||
      (query.domain && query.domain !== 'all') ||
      (query.difficulty && query.difficulty !== 'all') ||
      (query.status && query.status !== 'all') ||
      (query.dateRange && query.dateRange !== 'all') ||
      query.favoriteOnly
  );

  return (
    <section
      aria-label="Saved Challenges Library"
      className="space-y-4"
    >
      {/* Guest Temporary Local Storage Notice */}
      {!authenticated && (
        <div className="bg-amber-950/25 border border-amber-800/60 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-amber-200">
              Temporary Browser Storage (Guest Mode)
            </p>
            <p className="text-amber-100/85 leading-relaxed">
              Challenges generated as a guest are stored temporarily in this browser only. Sign in
              to save your Challenge Library permanently across devices with full Resume and
              Replay support.
            </p>
          </div>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In for Durable Library
          </button>
        </div>
      )}

      {/* Library Summary & Filter Controls */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
              <FolderArchive className="w-4 h-4 text-sky-400" />
              Saved Challenges
            </span>
            <span className="font-mono tabular-nums text-slate-300">
              {summary.total} / {summary.limit} stored
            </span>
            <span className="text-slate-600" aria-hidden="true">|</span>
            <span className="font-mono tabular-nums text-amber-300">
              {summary.unfinished} Unfinished
            </span>
            <span className="font-mono tabular-nums text-emerald-400">
              {summary.completed} Completed
            </span>
            <span className="font-mono tabular-nums text-sky-300">
              {summary.favorites} Favorites
            </span>
          </div>

          <div className="flex items-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={onResetFilters}
                className="px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-300 hover:text-white bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh saved challenges"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium text-slate-300 hover:text-white bg-slate-950 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Search + Filter Row */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative sm:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <label htmlFor="library-search-input" className="sr-only">
              Search saved challenges
            </label>
            <input
              id="library-search-input"
              type="search"
              value={query.q ?? ''}
              onChange={(e) => onQueryChange({ q: e.target.value, page: 1 })}
              placeholder="Search title, domain, or incident ID..."
              className="w-full pl-9 pr-3 py-2 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
            />
          </div>

          <div>
            <label htmlFor="library-domain-filter" className="sr-only">
              Filter by domain
            </label>
            <select
              id="library-domain-filter"
              value={query.domain ?? 'all'}
              onChange={(e) => onQueryChange({ domain: e.target.value, page: 1 })}
              className="w-full px-2.5 py-2 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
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
              className="w-full px-2.5 py-2 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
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
              className="w-full px-2.5 py-2 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
            >
              <option value="all">All Statuses</option>
              <option value="unfinished">Unfinished</option>
              <option value="completed">Completed</option>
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
              className="w-full px-2.5 py-2 min-h-[40px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
            >
              <option value="lastPlayedAt">Sort: Last Played</option>
              <option value="generatedAt">Sort: Date Generated</option>
              <option value="bestScore">Sort: Best Score</option>
              <option value="title">Sort: Title (A–Z)</option>
            </select>
          </div>
        </div>

        {/* Secondary Date & Favorites Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-2">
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
              className="px-2.5 py-1.5 min-h-[34px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-200 focus:border-sky-500"
            >
              <option value="all">Any Date</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="90d">Last 90 Days</option>
            </select>

            <button
              type="button"
              aria-pressed={Boolean(query.favoriteOnly)}
              onClick={() => onQueryChange({ favoriteOnly: !query.favoriteOnly, page: 1 })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg border transition-colors ${
                query.favoriteOnly
                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                  : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
              }`}
            >
              <Star
                className={`w-3.5 h-3.5 ${query.favoriteOnly ? 'fill-amber-400 text-amber-400' : ''}`}
              />
              Favorites Only
            </button>
          </div>

          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            Showing {items.length} of {totalFiltered} matching challenge
            {totalFiltered === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-rose-950/40 border border-rose-800/80 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-lg transition-colors self-start sm:self-center"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loading State */}
      {loading && items.length === 0 && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-2.5">
          <Loader2 className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
          <p className="text-xs text-slate-400">Loading your saved challenges...</p>
        </div>
      )}

      {/* Empty States */}
      {!loading && items.length === 0 && !error && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-8 text-center space-y-3">
          <FolderArchive className="w-8 h-8 text-slate-500 mx-auto" />
          <h2 className="text-base font-semibold text-slate-100">
            {summary.total === 0
              ? 'No Saved Challenges Yet'
              : 'No Challenges Match Your Filters'}
          </h2>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            {summary.total === 0
              ? 'Every validated Dynamic Challenge you generate is automatically saved here so you can resume unfinished work, review feedback, or replay scenarios without using extra AI quota.'
              : 'Try broadening your search terms or clearing active domain, difficulty, or date filters.'}
          </p>
          <div className="pt-1">
            {summary.total === 0 ? (
              <button
                type="button"
                onClick={onGoToGenerator}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Generate New Challenge
              </button>
            ) : (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg transition-colors"
              >
                Reset All Filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* Challenge List */}
      {items.length > 0 && (
        <div className="space-y-3">
          {items.map((item) => {
            const isBusy = busyChallengeId === item.challengeId;
            const isConfirmingDelete = confirmDeleteId === item.challengeId;
            const statusText =
              item.status === 'completed'
                ? item.solved
                  ? 'Completed · Solved'
                  : 'Completed · Reviewed'
                : item.hasDraft
                ? 'Unfinished · Draft Saved'
                : 'Unfinished';

            return (
              <article
                key={item.challengeId}
                className="bg-slate-900/90 border border-slate-800 hover:border-slate-700 rounded-xl p-4 transition-colors space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  {/* Left metadata block */}
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(item.challengeId, !item.favorite)}
                        aria-label={
                          item.favorite
                            ? `Remove ${item.title} from favorites`
                            : `Bookmark ${item.title} as favorite`
                        }
                        aria-pressed={item.favorite}
                        className="p-1 -ml-1 text-slate-400 hover:text-amber-300 transition-colors shrink-0 mt-0.5"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            item.favorite ? 'fill-amber-400 text-amber-400' : ''
                          }`}
                        />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <h3 className="text-sm sm:text-base font-semibold text-slate-100 break-words">
                            {item.title}
                          </h3>
                          <span className="font-mono text-[11px] text-sky-400">
                            {item.incidentId}
                          </span>
                          {item.source === 'offline_practice' && (
                            <span className="text-[11px] font-medium text-amber-300">
                              Offline Practice
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-xs text-slate-400">
                          <span className="text-slate-200 font-medium">{item.domain}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-semibold text-slate-200">{item.difficulty}</span>
                          <span aria-hidden="true">·</span>
                          <span className={getSeverityTextClass(item.severity)}>
                            {item.severity} Severity
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              item.status === 'completed'
                                ? item.solved
                                  ? 'text-emerald-400'
                                  : 'text-sky-300'
                                : 'text-amber-300'
                            }`}
                          >
                            {item.status === 'completed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            {statusText}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Compact Metrics Row */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pl-6 text-[11px] font-mono text-slate-400 tabular-nums">
                      <span>
                        Best:{' '}
                        <strong className="text-slate-200">
                          {item.bestScore.toLocaleString()} / {item.maxScore.toLocaleString()}
                        </strong>{' '}
                        ({item.bestScorePercent}%)
                      </span>
                      <span>
                        Attempts:{' '}
                        <strong className="text-slate-200">
                          {item.attemptsCount}/{item.maxAttempts}
                        </strong>
                        {item.replayCount > 0 ? ` · ${item.replayCount} replay${item.replayCount === 1 ? '' : 's'}` : ''}
                      </span>
                      <span>Generated: {formatShortDate(item.generatedAt)}</span>
                      <span>Last Played: {formatShortDate(item.lastPlayedAt)}</span>
                    </div>
                  </div>

                  {/* Right Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pl-6 lg:pl-0 shrink-0">
                    {item.status === 'unfinished' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onResume(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'resume' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onReview(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-50 border border-emerald-500/50 text-emerald-200 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'review' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <BookOpen className="w-3.5 h-3.5" />
                        )}
                        Review
                      </button>
                    )}

                    {authenticated && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onReplay(item.challengeId)}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-950 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {isBusy && busyAction === 'replay' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5 text-sky-400" />
                        )}
                        Replay
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        setConfirmDeleteId(isConfirmingDelete ? null : item.challengeId)
                      }
                      aria-label={`Delete ${item.title}`}
                      className="inline-flex items-center justify-center gap-1 px-2.5 py-2 min-h-[38px] text-xs font-medium bg-slate-950 hover:bg-rose-950/50 disabled:opacity-50 border border-slate-800 hover:border-rose-800/70 text-slate-400 hover:text-rose-300 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="sr-only sm:not-sr-only">Delete</span>
                    </button>
                  </div>
                </div>

                {/* Inline Delete Confirmation (no window.confirm) */}
                {isConfirmingDelete && (
                  <div className="pt-3 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                    <p className="text-rose-200/90">
                      Remove <span className="font-semibold text-white">{item.title}</span> from
                      your library? Your historical scorecard totals remain unchanged.
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 rounded-lg transition-colors"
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
                        className="px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-lg transition-colors"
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
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-slate-200 rounded-lg transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Previous
          </button>

          <span className="text-xs font-mono text-slate-400 tabular-nums">
            Page {page} of {totalPages}
          </span>

          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => onQueryChange({ page: Math.min(totalPages, page + 1) })}
            className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-800 text-slate-200 rounded-lg transition-colors"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </section>
  );
}
