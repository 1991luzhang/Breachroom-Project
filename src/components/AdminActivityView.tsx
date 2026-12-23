import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { subscribeAccountSignOut } from '../utils/accountSessionCleanup';
import { isAdminUser } from '../utils/admin';
import {
  ADMIN_PRIVACY_NOTICE,
  type ActivityMode,
  type AdminActivitySnapshot,
  type AdminUserDetail,
  type AdminUserSummary,
  fetchAdminActivitySnapshot,
  fetchAdminUserDetail,
  formatActivityTimestamp,
  formatRelativeTime,
} from '../utils/adminActivity';
import { reportAdminAuditEvent } from '../utils/adminAuditClient';
import { isFirestorePermissionError } from '../utils/firebase';
import { soundFX } from '../utils/sound';
import { StatusBanner } from './workspace';

type DashboardTab = 'activity' | 'users';
type ModeFilter = 'all' | ActivityMode;
type UserSortKey = 'lastActive' | 'campaignScore' | 'academyCompleted' | 'dynamicCompleted' | 'tutor';
type DetailTab = 'campaign' | 'academy' | 'dynamic' | 'tutor';

interface AdminActivityViewProps {
  onBackHome: () => void;
  onRequestSignIn: () => void;
}

const MODE_LABELS: Record<ActivityMode, string> = {
  campaign: 'Campaign',
  academy: 'Academy',
  dynamic: 'Dynamic',
  tutor: 'AI Tutor',
};

const MODE_TEXT_CLASS: Record<ActivityMode, string> = {
  campaign: 'text-sky-700 dark:text-sky-400',
  academy: 'text-emerald-700 dark:text-emerald-400',
  dynamic: 'text-amber-700 dark:text-amber-400',
  tutor: 'text-slate-700 dark:text-slate-300',
};

function statusToneClass(status: string): string {
  const lower = status.toLowerCase();
  if (lower.includes('solved') || lower === 'completed') {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (lower.includes('solution') || lower.includes('unsuccessful')) {
    return 'text-amber-700 dark:text-amber-400';
  }
  return 'text-slate-600 dark:text-slate-400';
}

export function AdminActivityView({ onBackHome, onRequestSignIn }: AdminActivityViewProps) {
  const { user, authReady, getFreshToken } = useAuth();
  const isAdmin = isAdminUser(user);

  const [snapshot, setSnapshot] = useState<AdminActivitySnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<DashboardTab>('activity');
  const [modeFilter, setModeFilter] = useState<ModeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [userSortKey, setUserSortKey] = useState<UserSortKey>('lastActive');

  const [selectedUser, setSelectedUser] = useState<AdminUserSummary | null>(null);
  const [detail, setDetail] = useState<AdminUserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('campaign');

  const activeRequestRef = useRef(0);
  const activeDetailRef = useRef(0);

  const resolveAuditTokenRef = useRef<() => Promise<string | null>>(async () => null);
  resolveAuditTokenRef.current = async () => {
    if (typeof getFreshToken === 'function') {
      return getFreshToken(false);
    }
    if (user && typeof user.getIdToken === 'function') {
      return user.getIdToken(false);
    }
    return null;
  };

  const loadSnapshot = useCallback(async (trigger: 'initial' | 'refresh' = 'refresh') => {
    if (!isAdmin) return;
    const reqId = ++activeRequestRef.current;
    const startedAt = Date.now();
    const auditEventType =
      trigger === 'initial' ? 'admin_dashboard_viewed' : 'admin_dashboard_refreshed';
    setLoading(true);
    setError(null);
    try {
      const next = await fetchAdminActivitySnapshot();
      if (activeRequestRef.current !== reqId) return;
      setSnapshot(next);
      void reportAdminAuditEvent(
        {
          eventType: auditEventType,
          status: 'success',
          sourceMode: next.sourceMode,
          durationMs: Date.now() - startedAt,
        },
        () => resolveAuditTokenRef.current()
      );
    } catch (err) {
      if (activeRequestRef.current !== reqId) return;
      const isDenied = isFirestorePermissionError(err);
      void reportAdminAuditEvent(
        {
          eventType: auditEventType,
          status: isDenied ? 'access_denied' : 'failure',
          durationMs: Date.now() - startedAt,
        },
        () => resolveAuditTokenRef.current()
      );
      if (isDenied) {
        setError(
          'Access denied by Firestore security rules. Make sure updated rules are deployed and you are signed in with the verified admin account.'
        );
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load user activity right now.');
      }
    } finally {
      if (activeRequestRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [isAdmin]);

  useEffect(() => {
    return subscribeAccountSignOut(() => {
      activeRequestRef.current += 1;
      activeDetailRef.current += 1;
      setSnapshot(null);
      setLoading(false);
      setError(null);
      setSelectedUser(null);
      setDetail(null);
      setDetailLoading(false);
      setDetailError(null);
    });
  }, []);

  useEffect(() => {
    if (!authReady || !isAdmin) return;
    void loadSnapshot('initial');
  }, [authReady, isAdmin, loadSnapshot]);

  const openUserDetail = useCallback(async (summary: AdminUserSummary) => {
    soundFX.click();
    const reqId = ++activeDetailRef.current;
    const startedAt = Date.now();
    setSelectedUser(summary);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    setDetailTab('campaign');

    try {
      const loaded = await fetchAdminUserDetail(summary.uid);
      if (activeDetailRef.current !== reqId) return;
      setDetail(loaded);
      void reportAdminAuditEvent(
        {
          eventType: 'admin_user_detail_viewed',
          status: 'success',
          targetUid: summary.uid,
          durationMs: Date.now() - startedAt,
        },
        () => resolveAuditTokenRef.current()
      );
    } catch (err) {
      if (activeDetailRef.current !== reqId) return;
      const isDenied = isFirestorePermissionError(err);
      void reportAdminAuditEvent(
        {
          eventType: 'admin_user_detail_viewed',
          status: isDenied ? 'access_denied' : 'failure',
          targetUid: summary.uid,
          durationMs: Date.now() - startedAt,
        },
        () => resolveAuditTokenRef.current()
      );
      setDetailError(
        isDenied
          ? 'Permission denied while loading this user record.'
          : err instanceof Error
          ? err.message
          : 'Unable to load user details.'
      );
    } finally {
      if (activeDetailRef.current === reqId) {
        setDetailLoading(false);
      }
    }
  }, []);

  const closeUserDetail = useCallback(() => {
    activeDetailRef.current += 1;
    setSelectedUser(null);
    setDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  }, []);

  useEffect(() => {
    if (!selectedUser) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeUserDetail();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedUser, closeUserDetail]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredEvents = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.events.filter((ev) => {
      if (modeFilter !== 'all' && ev.mode !== modeFilter) return false;
      if (!normalizedQuery) return true;
      return (
        ev.userLabel.toLowerCase().includes(normalizedQuery) ||
        (ev.userEmail ?? '').toLowerCase().includes(normalizedQuery) ||
        ev.title.toLowerCase().includes(normalizedQuery) ||
        ev.detail.toLowerCase().includes(normalizedQuery) ||
        ev.status.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [snapshot, modeFilter, normalizedQuery]);

  const filteredUsers = useMemo(() => {
    if (!snapshot) return [];
    const list = snapshot.users.filter((u) => {
      if (!normalizedQuery) return true;
      return (
        (u.displayName ?? '').toLowerCase().includes(normalizedQuery) ||
        u.callsign.toLowerCase().includes(normalizedQuery) ||
        (u.email ?? '').toLowerCase().includes(normalizedQuery) ||
        u.uid.toLowerCase().includes(normalizedQuery)
      );
    });
    return [...list].sort((a, b) => {
      if (userSortKey === 'campaignScore') {
        return (b.campaignScore ?? -1) - (a.campaignScore ?? -1);
      }
      if (userSortKey === 'academyCompleted') {
        if (b.hasAcademyMetadata !== a.hasAcademyMetadata) {
          return b.hasAcademyMetadata ? 1 : -1;
        }
        return b.academyCompleted - a.academyCompleted;
      }
      if (userSortKey === 'dynamicCompleted') {
        if (b.hasDynamicMetadata !== a.hasDynamicMetadata) {
          return b.hasDynamicMetadata ? 1 : -1;
        }
        return b.dynamicCompleted - a.dynamicCompleted;
      }
      if (userSortKey === 'tutor') {
        return b.tutorMessagesCount - a.tutorMessagesCount;
      }
      return (b.lastActivityAtMs ?? 0) - (a.lastActivityAtMs ?? 0);
    });
  }, [snapshot, normalizedQuery, userSortKey]);

  const userSummaryByUid = useMemo(() => {
    const map = new Map<string, AdminUserSummary>();
    if (snapshot) {
      for (const u of snapshot.users) {
        map.set(u.uid, u);
      }
    }
    return map;
  }, [snapshot]);

  if (!authReady) {
    return (
      <div className="max-w-3xl mx-auto py-16 text-center text-sm text-slate-600 dark:text-slate-400">
        Checking account permissions...
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <section
        aria-label="Admin access required"
        className="max-w-xl mx-auto my-12 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-4"
      >
        <div className="w-11 h-11 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center mx-auto">
          <Lock className="w-5 h-5 text-slate-600 dark:text-slate-300" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold font-display text-slate-900 dark:text-slate-100">
            Admin access required
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            User activity records are restricted to the verified administrator account.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {!user && (
            <button
              type="button"
              onClick={onRequestSignIn}
              className="min-h-[40px] px-4 py-2 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              Sign In
            </button>
          )}
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[40px] px-4 py-2 text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
          >
            Back to Home
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="space-y-1 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100">
            Admin Activity
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Read-only overview of signed-in learners across Campaign, Academy, Dynamic Challenge, and AI Tutor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {snapshot && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums mr-1">
              Updated {formatActivityTimestamp(snapshot.loadedAtMs)}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              void loadSnapshot('refresh');
            }}
            disabled={loading}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onBackHome();
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Home</span>
          </button>
        </div>
      </div>

      {/* Warnings & Errors */}
      {error && (
        <StatusBanner
          tone="error"
          actions={
            <button
              type="button"
              onClick={() => void loadSnapshot('refresh')}
              className="text-rose-800 dark:text-rose-200 font-semibold hover:underline shrink-0"
            >
              Retry
            </button>
          }
        >
          {error}
        </StatusBanner>
      )}

      {snapshot && snapshot.warnings.length > 0 && (
        <StatusBanner tone="warning">
          {snapshot.warnings.join(' ')}
        </StatusBanner>
      )}

      {/* Summary KPI Strip (single flat bordered container with hairline dividers) */}
      <section
        aria-label="Activity summary metrics"
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 divide-x-0 sm:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4 sm:p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Registered users
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading && !snapshot ? '—' : snapshot?.metrics.totalUsers ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {loading && !snapshot
              ? 'Loading...'
              : `${snapshot?.metrics.activeLast7Days ?? 0} active in last 7 days`}
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Campaign completions
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading && !snapshot ? '—' : snapshot?.metrics.campaignCompletions ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Finalized room records
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Academy progress
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading && !snapshot ? '—' : snapshot?.metrics.academyCompletions ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {loading && !snapshot
              ? 'Loading...'
              : `${snapshot?.metrics.academyAttempts ?? 0} metadata-indexed attempts`}
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-1">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Dynamic &amp; AI Tutor
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading && !snapshot ? '—' : snapshot?.metrics.dynamicChallenges ?? 0}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {loading && !snapshot
              ? 'Loading...'
              : `${snapshot?.metrics.dynamicCompletions ?? 0} completed · ${snapshot?.metrics.tutorThreads ?? 0} tutor threads`}
          </div>
        </div>
      </section>

      <div
        data-testid="admin-privacy-notice"
        className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300"
      >
        <ShieldCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
        <span>{ADMIN_PRIVACY_NOTICE}</span>
      </div>

      {/* Toolbar: Primary Tabs + Filters + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="tablist"
            aria-label="Admin view tabs"
            className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'activity'}
              onClick={() => {
                soundFX.click();
                setActiveTab('activity');
              }}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'activity'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Recent Activity
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'users'}
              onClick={() => {
                soundFX.click();
                setActiveTab('users');
              }}
              className={`min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'users'
                  ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Users ({snapshot?.users.length ?? 0})
            </button>
          </div>

          {activeTab === 'activity' && (
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {(['all', 'campaign', 'academy', 'dynamic', 'tutor'] as ModeFilter[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setModeFilter(mode)}
                  className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    modeFilter === mode
                      ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {mode === 'all' ? 'All' : MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          )}

          {activeTab === 'users' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
              <span>Sort by</span>
              <select
                value={userSortKey}
                onChange={(e) => setUserSortKey(e.target.value as UserSortKey)}
                className="min-h-[36px] px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              >
                <option value="lastActive">Last active</option>
                <option value="campaignScore">Campaign score</option>
                <option value="academyCompleted">Academy completed</option>
                <option value="dynamicCompleted">Dynamic completed</option>
                <option value="tutor">AI Tutor messages</option>
              </select>
            </label>
          )}
        </div>

        <div className="relative w-full lg:w-72">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              activeTab === 'activity'
                ? 'Filter by user, email, or challenge'
                : 'Search users, callsign, or email'
            }
            aria-label={activeTab === 'activity' ? 'Filter activity' : 'Search users'}
            className="w-full min-h-[40px] pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>
      </div>

      {/* Main Content Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading && !snapshot ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div key={idx} className="px-4 py-3.5 flex items-center justify-between gap-4 animate-pulse">
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 w-48 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="h-3 w-72 rounded bg-slate-100 dark:bg-slate-800/60" />
                </div>
                <div className="h-3 w-20 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : activeTab === 'activity' ? (
          filteredEvents.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                {snapshot && snapshot.events.length > 0
                  ? 'No activity matches your current filter.'
                  : 'No signed-in user activity recorded yet.'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {snapshot && snapshot.events.length > 0
                  ? 'Try clearing the search box or switching mode filter.'
                  : 'Completed Campaign rooms, Academy attempts, Dynamic challenges, and AI Tutor threads will appear here automatically.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Mode</th>
                    <th className="py-3 px-4">Activity</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Score</th>
                    <th className="py-3 px-4 text-right">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {filteredEvents.map((ev) => {
                    const summary = userSummaryByUid.get(ev.uid);
                    return (
                      <tr
                        key={ev.id}
                        onClick={() => {
                          if (summary) void openUserDetail(summary);
                        }}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {ev.userLabel}
                          </div>
                          {ev.userEmail && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {ev.userEmail}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <span className={`font-medium ${MODE_TEXT_CLASS[ev.mode]}`}>
                            {MODE_LABELS[ev.mode]}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top min-w-[220px]">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {ev.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {ev.detail}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top whitespace-nowrap">
                          <span className={`font-medium ${statusToneClass(ev.status)}`}>
                            {ev.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 align-top text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {ev.scoreLabel ?? '—'}
                        </td>
                        <td
                          className="py-3 px-4 align-top text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                          title={formatActivityTimestamp(ev.timestampMs)}
                        >
                          {formatRelativeTime(ev.timestampMs)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : filteredUsers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {snapshot && snapshot.users.length > 0
                ? 'No users match your search.'
                : 'No registered users found yet.'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Users appear once they sign in and sync their profile to Firestore.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Callsign</th>
                  <th className="py-3 px-4 text-right">Campaign</th>
                  <th className="py-3 px-4 text-right">Academy</th>
                  <th className="py-3 px-4 text-right">Dynamic</th>
                  <th className="py-3 px-4 text-right">AI Tutor</th>
                  <th className="py-3 px-4 text-right">Last Active</th>
                  <th className="py-3 px-4 w-8" aria-label="Details" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {filteredUsers.map((u) => (
                  <tr
                    key={u.uid}
                    onClick={() => void openUserDetail(u)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-900 dark:text-slate-100">
                        {u.displayName || u.callsign || u.uid.slice(0, 8)}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {u.email || u.uid.slice(0, 12)}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {u.callsign || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-900 dark:text-slate-100">
                        {u.campaignRoomsCleared} / 10
                      </div>
                      {u.campaignScore !== null && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {u.campaignScore} pts{u.campaignRank ? ` · #${u.campaignRank}` : ''}
                        </div>
                      )}
                    </td>
                    <td
                      className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap"
                      title={
                        u.hasAcademyMetadata
                          ? undefined
                          : 'No metadata-indexed Academy summary recorded (pre-hardening historical records are not backfilled)'
                      }
                    >
                      {u.hasAcademyMetadata ? (
                        <>
                          <div className="text-slate-900 dark:text-slate-100">
                            {u.academyCompleted} done
                          </div>
                          {u.academyInProgress > 0 && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {u.academyInProgress} in progress
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="text-slate-500 dark:text-slate-400">—</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            No metadata
                          </div>
                        </>
                      )}
                    </td>
                    <td
                      className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap"
                      title={
                        u.hasDynamicMetadata
                          ? undefined
                          : 'No metadata-indexed Dynamic Challenge summary recorded (pre-hardening historical records are not backfilled)'
                      }
                    >
                      {u.hasDynamicMetadata ? (
                        <>
                          <div className="text-slate-900 dark:text-slate-100">
                            {u.dynamicCompleted} done
                          </div>
                          {u.dynamicUnfinished > 0 && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {u.dynamicUnfinished} open
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="text-slate-500 dark:text-slate-400">—</div>
                          <div className="text-[11px] text-slate-400 dark:text-slate-500">
                            No metadata
                          </div>
                        </>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <div className="text-slate-900 dark:text-slate-100">
                        {u.tutorThreadsCount} threads
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {u.tutorMessagesCount} msgs
                      </div>
                    </td>
                    <td
                      className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                      title={formatActivityTimestamp(u.lastActivityAtMs)}
                    >
                      {formatRelativeTime(u.lastActivityAtMs)}
                    </td>
                    <td className="py-3 px-4 text-right text-slate-400">
                      <ChevronRight className="w-4 h-4 inline" aria-hidden="true" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        Showing up to 100 signed-in users and 100 recent metadata summaries per mode. Academy and Dynamic Challenge counts reflect metadata-only operational summaries recorded after administrator privacy hardening; earlier private records are not backfilled, and missing metadata is shown as unindexed (—). Guest activity stays in each visitor’s browser storage until they sign in and migrate.
      </p>

      {/* User Detail Slide-Over Drawer */}
      {selectedUser && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-[1px]"
          onClick={closeUserDetail}
          role="dialog"
          aria-modal="true"
          aria-label="User activity details"
        >
          <div
            className="w-full max-w-2xl h-full bg-white dark:bg-slate-950 border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="min-w-0 space-y-0.5">
                <h2 className="text-lg font-bold font-display text-slate-900 dark:text-slate-100 truncate">
                  {detail?.displayName || selectedUser.displayName || selectedUser.callsign || selectedUser.uid.slice(0, 8)}
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>{detail?.email || selectedUser.email || 'No email synced'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{detail?.callsign || selectedUser.callsign || 'No callsign'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedUser.uid.slice(0, 12)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={closeUserDetail}
                aria-label="Close user details"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {detail && (
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-900/50">
                <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      ['campaign', `Campaign (${detail.rooms.length})`],
                      ['academy', `Academy (${detail.academy.length})`],
                      ['dynamic', `Dynamic (${detail.dynamic.length})`],
                      ['tutor', `AI Tutor (${detail.tutorThreads.length})`],
                    ] as Array<[DetailTab, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDetailTab(key)}
                      className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        detailTab === key
                          ? 'bg-white dark:bg-slate-800 text-slate-950 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {detail.readIntelCount} intel · {detail.achievements.length} achievements
                </span>
              </div>
            )}

            <div
              data-testid="admin-drawer-privacy-notice"
              className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{ADMIN_PRIVACY_NOTICE}</span>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {detailLoading ? (
                <div className="py-12 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Loading user activity...</span>
                </div>
              ) : detailError ? (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-3 text-xs text-rose-800 dark:text-rose-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{detailError}</span>
                </div>
              ) : detail ? (
                detailTab === 'campaign' ? (
                  detail.rooms.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                      No finalized Campaign rooms for this user yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {detail.rooms.map((room) => (
                        <div key={room.roomId} className="py-3 flex items-start justify-between gap-4 text-xs">
                          <div className="space-y-0.5">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              Room {room.roomId}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400">
                              <span className={statusToneClass(room.forfeited ? 'View Solution' : room.outcome)}>
                                {room.forfeited ? 'View Solution' : room.outcome === 'unsuccessful' ? 'Unsuccessful' : 'Solved'}
                              </span>
                              {' · '}
                              {room.attempts} attempts · {room.hintsUsed} hints · {room.bestTimeSeconds}s
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {room.bestScore} pts
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatActivityTimestamp(room.completedAtMs)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : detailTab === 'academy' ? (
                  detail.academy.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center leading-relaxed">
                      No metadata-indexed Academy activity recorded for this user. Activity prior to administrator privacy hardening is not backfilled.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {detail.academy.map((item) => (
                        <div key={item.challengeId} className="py-3 flex items-start justify-between gap-4 text-xs">
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.challengeId}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400">
                              <span className={statusToneClass(item.completed ? (item.solutionViewed ? 'Completed (solution)' : 'Completed') : item.status)}>
                                {item.completed ? (item.solutionViewed ? 'Completed (solution)' : 'Completed') : item.status.replace('_', ' ')}
                              </span>
                              {' · '}
                              {item.topicSlug} · {item.attemptsCount} attempts
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {item.bestScorePercent}%
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatActivityTimestamp(item.lastPlayedAtMs)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : detailTab === 'dynamic' ? (
                  detail.dynamic.length === 0 ? (
                    <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center leading-relaxed">
                      No metadata-indexed Dynamic Challenge activity recorded for this user. Activity prior to administrator privacy hardening is not backfilled.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {detail.dynamic.map((item) => (
                        <div key={item.challengeId} className="py-3 flex items-start justify-between gap-4 text-xs">
                          <div className="space-y-0.5 min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {item.title}
                            </div>
                            <div className="text-slate-500 dark:text-slate-400">
                              <span
                                className={statusToneClass(
                                  item.status === 'completed'
                                    ? item.gaveUp
                                      ? 'View Solution'
                                      : 'Solved'
                                    : 'In progress'
                                )}
                              >
                                {item.status === 'completed'
                                  ? item.gaveUp
                                    ? 'View Solution'
                                    : item.solved
                                    ? 'Solved'
                                    : 'Completed'
                                  : 'In progress'}
                              </span>
                              {' · '}
                              {item.difficulty} · {item.domain} · {item.attemptsCount} attempts
                              {item.replayCount > 0 ? ` · ${item.replayCount} replays` : ''}
                            </div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="font-semibold text-slate-900 dark:text-slate-100">
                              {item.bestScorePercent !== null ? `${item.bestScorePercent}%` : `${item.bestScore} pts`}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {formatActivityTimestamp(item.lastPlayedAtMs)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : detail.tutorThreads.length === 0 ? (
                  <p className="text-sm text-slate-500 dark:text-slate-400 py-8 text-center">
                    No AI Tutor thread metadata recorded yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200 dark:divide-slate-800">
                    {detail.tutorThreads.map((thread) => (
                      <div
                        key={thread.threadId}
                        className="py-3 flex items-start justify-between gap-4 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {thread.challengeTitle}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            <span>
                              {thread.lastMode === 'post_completion' ? 'Review Q&A' : 'Active Q&A'}
                            </span>
                            {' · '}
                            {thread.challengeType} · {thread.domain || 'General'} · {thread.messageCount}{' '}
                            {thread.messageCount === 1 ? 'message' : 'messages'}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          {formatRelativeTime(thread.updatedAtMs)}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
