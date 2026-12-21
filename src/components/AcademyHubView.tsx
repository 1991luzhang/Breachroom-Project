import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Filter,
  Lock,
  Search,
  Sparkles,
  Star,
  Target,
} from 'lucide-react';
import {
  ACADEMY_TOTAL_CHALLENGES,
  type AcademyCatalogResponse,
  type AcademyChallengeProgress,
  type AcademyChallengeSummary,
  type AcademyTopicMetadata,
  type AcademyTopicSlug,
} from '../../shared/academy';
import {
  canAccessAcademyChallenge,
  isAcademyChallengeGuestLocked,
  LOCKED_CTA_BUTTON_CLASS,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import { useAuth } from '../contexts/AuthContext';
import type { CloudSyncStatus, Difficulty } from '../types/game';
import { fetchAcademyCatalog } from '../utils/academyClient';
import {
  loadLocalAcademyProgressMap,
  mergeAcademyProgress,
  saveLocalAcademyProgressMap,
} from '../utils/academyStorage';
import {
  loadAllAcademyProgressFromFirestore,
  saveAcademyProgressToFirestore,
} from '../utils/academySync';
import { type PersistenceSaveResult } from '../utils/saveStatus';
import { scrollToPageTopImmediate } from '../utils/scrollNavigation';
import { soundFX } from '../utils/sound';
import { AcademyChallengeWorkspace } from './AcademyChallengeWorkspace';
import {
  CloudSyncIndicator,
  EmptyStateCard,
  LoadingStateCard,
  StatusBanner,
} from './workspace';

export interface AcademyHubFilters {
  selectedTopicSlug: 'all' | AcademyTopicSlug;
  difficultyFilter: 'All' | Difficulty;
  statusFilter: 'all' | 'not_started' | 'in_progress' | 'completed';
  favoritesOnly: boolean;
  searchQuery: string;
}

export const INITIAL_ACADEMY_HUB_FILTERS: AcademyHubFilters = {
  selectedTopicSlug: 'all',
  difficultyFilter: 'All',
  statusFilter: 'all',
  favoritesOnly: false,
  searchQuery: '',
};

interface AcademyHubViewProps {
  muted?: boolean;
  onToggleMute?: () => void;
  onBackHome: () => void;
  onSwitchToDynamic?: () => void;
  onRequestSignIn: () => void;
  onActiveChallengeChange?: (challenge: AcademyChallengeSummary | null) => void;
  resetHubNonce?: number;
  scrollResetNonce?: number;
  filters?: AcademyHubFilters;
  onFiltersChange?: React.Dispatch<React.SetStateAction<AcademyHubFilters>>;
}

const DIFFICULTIES: Array<'All' | Difficulty> = ['All', 'Easy', 'Medium', 'Hard', 'Expert'];
const STATUS_FILTERS: Array<{ id: 'all' | 'not_started' | 'in_progress' | 'completed'; label: string }> = [
  { id: 'all', label: 'All Status' },
  { id: 'not_started', label: 'Not Started' },
  { id: 'in_progress', label: 'In Progress' },
  { id: 'completed', label: 'Completed' },
];

const DIFFICULTY_RANK: Record<Difficulty, number> = {
  Easy: 1,
  Medium: 2,
  Hard: 3,
  Expert: 4,
};

export function AcademyHubView({
  muted = false,
  onBackHome,
  onRequestSignIn,
  onActiveChallengeChange,
  resetHubNonce = 0,
  scrollResetNonce = 0,
  filters: controlledFilters,
  onFiltersChange,
}: AcademyHubViewProps) {
  const { authReady, user, getFreshToken } = useAuth();
  const scopeUid = user?.uid ?? null;
  const scopeUidRef = useRef<string | null>(scopeUid);
  scopeUidRef.current = scopeUid;
  const syncEpochRef = useRef(0);

  const [catalog, setCatalog] = useState<AcademyCatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [progressMap, setProgressMap] = useState<Record<string, AcademyChallengeProgress>>(() =>
    loadLocalAcademyProgressMap(scopeUid)
  );
  const progressMapRef = useRef<Record<string, AcademyChallengeProgress>>(progressMap);
  progressMapRef.current = progressMap;
  const remoteProgressRef = useRef<Record<string, AcademyChallengeProgress>>({});
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const [uncontrolledFilters, setUncontrolledFilters] = useState<AcademyHubFilters>(
    INITIAL_ACADEMY_HUB_FILTERS
  );
  const activeFilters = controlledFilters ?? uncontrolledFilters;
  const setActiveFilters = onFiltersChange ?? setUncontrolledFilters;
  const {
    selectedTopicSlug,
    difficultyFilter,
    statusFilter,
    favoritesOnly,
    searchQuery,
  } = activeFilters;
  const setSelectedTopicSlug = useCallback(
    (next: 'all' | AcademyTopicSlug) =>
      setActiveFilters((prev) => ({ ...prev, selectedTopicSlug: next })),
    [setActiveFilters]
  );
  const setDifficultyFilter = useCallback(
    (next: 'All' | Difficulty) =>
      setActiveFilters((prev) => ({ ...prev, difficultyFilter: next })),
    [setActiveFilters]
  );
  const setStatusFilter = useCallback(
    (next: 'all' | 'not_started' | 'in_progress' | 'completed') =>
      setActiveFilters((prev) => ({ ...prev, statusFilter: next })),
    [setActiveFilters]
  );
  const setFavoritesOnly = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) =>
      setActiveFilters((prev) => ({
        ...prev,
        favoritesOnly: typeof next === 'function' ? next(prev.favoritesOnly) : next,
      })),
    [setActiveFilters]
  );
  const setSearchQuery = useCallback(
    (next: string) =>
      setActiveFilters((prev) => ({ ...prev, searchQuery: next })),
    [setActiveFilters]
  );
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);
  const lastHandledResetNonceRef = useRef(resetHubNonce);
  const lastHandledScrollNonceRef = useRef(scrollResetNonce);
  const pendingScrollResetRef = useRef(scrollResetNonce > 0);

  useLayoutEffect(() => {
    if (scrollResetNonce > 0 && lastHandledScrollNonceRef.current !== scrollResetNonce) {
      lastHandledScrollNonceRef.current = scrollResetNonce;
      pendingScrollResetRef.current = true;
    }
  }, [scrollResetNonce]);

  useLayoutEffect(() => {
    if (resetHubNonce > 0 && lastHandledResetNonceRef.current !== resetHubNonce) {
      lastHandledResetNonceRef.current = resetHubNonce;
      pendingScrollResetRef.current = true;
      setActiveChallengeId(null);
      onActiveChallengeChange?.(null);
    }
  }, [resetHubNonce, onActiveChallengeChange]);

  const catalogEpochRef = useRef(0);
  const catalogAbortRef = useRef<AbortController | null>(null);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;

  // Fetch static curriculum catalog from server (works offline without Gemini)
  const loadCatalog = useCallback(async () => {
    if (!authReady) return;
    catalogAbortRef.current?.abort();
    const controller = new AbortController();
    catalogAbortRef.current = controller;
    const epoch = ++catalogEpochRef.current;

    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const token = user ? await getFreshTokenRef.current().catch(() => null) : null;
      if (controller.signal.aborted || catalogEpochRef.current !== epoch) return;
      const data = await fetchAcademyCatalog(controller.signal, token);
      if (controller.signal.aborted || catalogEpochRef.current !== epoch) return;
      setCatalog(data);
    } catch (err) {
      if (controller.signal.aborted || catalogEpochRef.current !== epoch) return;
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load Training Academy catalog.'
      );
    } finally {
      if (!controller.signal.aborted && catalogEpochRef.current === epoch) {
        setCatalogLoading(false);
      }
    }
  }, [authReady, user]);

  useEffect(() => {
    void loadCatalog();
    return () => {
      catalogAbortRef.current?.abort();
    };
  }, [loadCatalog]);

  // Synchronize UID-scoped progress cleanly (guest localStorage vs authenticated Firestore)
  const syncFromFirestore = useCallback(
    async (options?: { forceRefreshToken?: boolean; pushLocalUnsynced?: boolean }) => {
      if (!authReady) return;
      const targetUid = user?.uid ?? null;
      const epoch = ++syncEpochRef.current;

      if (!targetUid || !user || !user.emailVerified) {
        remoteProgressRef.current = {};
        setCloudSyncStatus('idle');
        setCloudSyncError(null);
        setProgressMap(loadLocalAcademyProgressMap(targetUid));
        return;
      }

      const localSnapshot = loadLocalAcademyProgressMap(targetUid);
      setProgressMap(localSnapshot);
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);

      try {
        if (options?.forceRefreshToken) {
          await getFreshToken(true).catch(() => null);
          if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
        }
        const remoteMap = await loadAllAcademyProgressFromFirestore(user);
        if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
        if (!remoteMap) {
          setCloudSyncStatus('idle');
          return;
        }
        remoteProgressRef.current = remoteMap;
        const merged: Record<string, AcademyChallengeProgress> = {};
        const unsyncedToPush: AcademyChallengeProgress[] = [];
        const allIds = new Set([...Object.keys(localSnapshot), ...Object.keys(remoteMap)]);
        for (const id of allIds) {
          const l = localSnapshot[id];
          const r = remoteMap[id];
          const combined = l && r ? mergeAcademyProgress(l, r) : (r ?? l)!;
          merged[id] = combined;

          if (l) {
            const localIsAhead =
              (!r && (l.status !== 'not_started' || l.favorite || l.bestScorePercent > 0)) ||
              (r &&
                ((l.completed && !r.completed) ||
                  l.bestScorePercent > r.bestScorePercent ||
                  l.solutionViewed !== r.solutionViewed ||
                  l.favorite !== r.favorite ||
                  (l.draft?.updatedAt || '') > (r.draft?.updatedAt || '') ||
                  (options?.pushLocalUnsynced && l.updatedAt > r.updatedAt)));
            if (localIsAhead) {
              unsyncedToPush.push({ ...combined, uid: targetUid });
            }
          }
        }
        progressMapRef.current = merged;
        setProgressMap(merged);
        saveLocalAcademyProgressMap(merged, targetUid);

        // Reconcile any locally progressed or unsynced Academy records back to Cloud Firestore
        let pushFailed = false;
        let lastPushError: string | null = null;
        if (unsyncedToPush.length > 0) {
          for (const rec of unsyncedToPush.slice(0, 25)) {
            if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
            const saved = await saveAcademyProgressToFirestore(
              user,
              rec,
              remoteProgressRef.current[rec.challengeId] ?? null
            );
            if (saved) {
              remoteProgressRef.current[saved.challengeId] = saved;
              merged[saved.challengeId] = mergeAcademyProgress(merged[saved.challengeId] ?? saved, saved);
            } else {
              pushFailed = true;
              lastPushError = 'Unable to confirm Cloud Firestore save for one or more Academy challenges.';
            }
          }
          if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
          progressMapRef.current = { ...merged };
          setProgressMap({ ...merged });
          saveLocalAcademyProgressMap(merged, targetUid);
        }

        if (pushFailed) {
          setCloudSyncStatus('error');
          setCloudSyncError(lastPushError);
        } else {
          setCloudSyncStatus('synced');
          setCloudSyncError(null);
        }
      } catch (err) {
        if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
        setCloudSyncStatus('error');
        setCloudSyncError(
          err instanceof Error ? err.message : 'Cloud Firestore sync failed.'
        );
      }
    },
    [authReady, user, getFreshToken]
  );

  useEffect(() => {
    setActiveChallengeId(null);
    void syncFromFirestore();
  }, [syncFromFirestore]);

  const handleUpdateProgress = useCallback(
    async (next: AcademyChallengeProgress): Promise<PersistenceSaveResult> => {
      const targetUid = scopeUidRef.current;
      const epochAtCall = syncEpochRef.current;
      const stamped: AcademyChallengeProgress = targetUid
        ? { ...next, uid: targetUid }
        : next;

      const updatedMap = { ...progressMapRef.current, [stamped.challengeId]: stamped };
      progressMapRef.current = updatedMap;
      setProgressMap(updatedMap);
      const localOk = saveLocalAcademyProgressMap(updatedMap, targetUid);

      if (!targetUid || !user) {
        return {
          localOk,
          cloudOk: false,
          error: localOk ? null : 'Unable to save progress in browser storage.',
        };
      }

      if (!user.emailVerified || targetUid !== user.uid) {
        return {
          localOk,
          cloudOk: false,
          error: 'Verify your email address to enable cloud sync.',
        };
      }

      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      const existingRemote = remoteProgressRef.current[stamped.challengeId] ?? null;
      try {
        const authoritative = await saveAcademyProgressToFirestore(user, stamped, existingRemote);
        if (syncEpochRef.current !== epochAtCall || scopeUidRef.current !== targetUid) {
          return { localOk, cloudOk: false, stale: true };
        }
        if (!authoritative) {
          const msg = 'Cloud Firestore save did not confirm.';
          setCloudSyncStatus('error');
          setCloudSyncError(msg);
          return { localOk, cloudOk: false, error: msg };
        }
        remoteProgressRef.current[authoritative.challengeId] = authoritative;
        const current = progressMapRef.current[authoritative.challengeId];
        const converged = current ? mergeAcademyProgress(current, authoritative) : authoritative;
        const nextMap = { ...progressMapRef.current, [authoritative.challengeId]: converged };
        progressMapRef.current = nextMap;
        setProgressMap(nextMap);
        const finalLocalOk = saveLocalAcademyProgressMap(nextMap, targetUid);
        setCloudSyncStatus('synced');
        setCloudSyncError(null);
        return {
          localOk: finalLocalOk || localOk,
          cloudOk: true,
          error: null,
        };
      } catch (err) {
        if (syncEpochRef.current !== epochAtCall || scopeUidRef.current !== targetUid) {
          return { localOk, cloudOk: false, stale: true };
        }
        const msg =
          err instanceof Error
            ? err.message
            : 'Unable to save Academy progress to Cloud Firestore.';
        setCloudSyncStatus('error');
        setCloudSyncError(msg);
        return {
          localOk,
          cloudOk: false,
          error: msg,
        };
      }
    },
    [user]
  );

  const activeChallengeSummary = useMemo(() => {
    if (!activeChallengeId || !catalog) return null;
    return catalog.challenges.find((c) => c.challengeId === activeChallengeId) ?? null;
  }, [activeChallengeId, catalog]);

  useEffect(() => {
    onActiveChallengeChange?.(activeChallengeSummary);
  }, [activeChallengeSummary, onActiveChallengeChange]);

  useLayoutEffect(() => {
    if (pendingScrollResetRef.current && !activeChallengeSummary) {
      pendingScrollResetRef.current = false;
      scrollToPageTopImmediate();
    }
  }, [activeChallengeSummary, scrollResetNonce, resetHubNonce]);

  const isAuthenticated = Boolean(user);

  const handleOpenAcademyChallenge = useCallback(
    (challengeId: string) => {
      const target = catalog?.challenges.find((c) => c.challengeId === challengeId);
      if (target && isAcademyChallengeGuestLocked(Boolean(user), target.orderInTopic)) {
        onRequestSignIn();
        return;
      }
      setActiveChallengeId(challengeId);
    },
    [catalog, user, onRequestSignIn]
  );

  useEffect(() => {
    if (
      !user &&
      activeChallengeSummary &&
      isAcademyChallengeGuestLocked(false, activeChallengeSummary.orderInTopic)
    ) {
      setActiveChallengeId(null);
      onActiveChallengeChange?.(null);
    }
  }, [user, activeChallengeSummary, onActiveChallengeChange]);

  const nextRecommendedForActive = useMemo(() => {
    if (!activeChallengeSummary || !catalog) return null;
    const accessibleChallenges = catalog.challenges.filter((c) =>
      canAccessAcademyChallenge({ isAuthenticated, orderInTopic: c.orderInTopic })
    );
    const sameTopic = accessibleChallenges
      .filter((c) => c.topicSlug === activeChallengeSummary.topicSlug)
      .sort((a, b) => a.orderInTopic - b.orderInTopic);
    const nextInTopic = sameTopic.find(
      (c) => c.orderInTopic > activeChallengeSummary.orderInTopic
    );
    if (nextInTopic) return nextInTopic;
    const idx = accessibleChallenges.findIndex(
      (c) => c.challengeId === activeChallengeSummary.challengeId
    );
    if (idx >= 0 && idx + 1 < accessibleChallenges.length) {
      return accessibleChallenges[idx + 1];
    }
    const afterInTopicOrder = accessibleChallenges.find(
      (c) =>
        c.topicOrder > activeChallengeSummary.topicOrder ||
        (c.topicOrder === activeChallengeSummary.topicOrder &&
          c.orderInTopic > activeChallengeSummary.orderInTopic)
    );
    return afterInTopicOrder ?? null;
  }, [activeChallengeSummary, catalog, isAuthenticated]);

  // Overall mastery analytics
  const stats = useMemo(() => {
    const allChallenges = catalog?.challenges ?? [];
    let completedTotal = 0;
    let inProgressTotal = 0;
    let favoritesTotal = 0;
    const byDifficulty: Record<Difficulty, { total: number; completed: number }> = {
      Easy: { total: 0, completed: 0 },
      Medium: { total: 0, completed: 0 },
      Hard: { total: 0, completed: 0 },
      Expert: { total: 0, completed: 0 },
    };

    for (const ch of allChallenges) {
      byDifficulty[ch.difficulty].total++;
      const prog = progressMap[ch.challengeId];
      if (!prog) continue;
      if (prog.favorite) favoritesTotal++;
      if (prog.completed || prog.status === 'completed') {
        completedTotal++;
        byDifficulty[ch.difficulty].completed++;
      } else if (prog.status === 'in_progress') {
        inProgressTotal++;
      }
    }

    const total = allChallenges.length || ACADEMY_TOTAL_CHALLENGES;
    const notStartedTotal = Math.max(0, total - completedTotal - inProgressTotal);
    const completionPercent = total > 0 ? Math.round((completedTotal / total) * 100) : 0;

    return {
      total,
      completedTotal,
      inProgressTotal,
      notStartedTotal,
      completionPercent,
      favoritesTotal,
      byDifficulty,
    };
  }, [catalog, progressMap]);

  // Smart "Recommended Next Challenge" picker
  const recommendedNext = useMemo(() => {
    const all = catalog?.challenges ?? [];
    if (all.length === 0) return null;
    const accessible = all.filter((c) =>
      canAccessAcademyChallenge({ isAuthenticated, orderInTopic: c.orderInTopic })
    );
    const pool = accessible.length > 0 ? accessible : all;
    // Prefer an active in-progress challenge first
    const inProgress = pool
      .filter((c) => progressMap[c.challengeId]?.status === 'in_progress')
      .sort(
        (a, b) =>
          (progressMap[b.challengeId]?.lastPlayedAt || '').localeCompare(
            progressMap[a.challengeId]?.lastPlayedAt || ''
          )
      );
    if (inProgress.length > 0) return inProgress[0];

    // Next uncompleted challenge ordered by difficulty progression (Easy -> Medium -> Hard -> Expert), then topic order
    const uncompleted = pool
      .filter((c) => !progressMap[c.challengeId]?.completed)
      .sort((a, b) => {
        const diffDelta = DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty];
        if (diffDelta !== 0) return diffDelta;
        if (a.topicOrder !== b.topicOrder) return a.topicOrder - b.topicOrder;
        return a.orderInTopic - b.orderInTopic;
      });
    return uncompleted[0] ?? pool[0];
  }, [catalog, progressMap, isAuthenticated]);

  const filteredChallenges = useMemo(() => {
    const all = catalog?.challenges ?? [];
    const q = searchQuery.trim().toLowerCase();
    return all.filter((ch) => {
      if (selectedTopicSlug !== 'all' && ch.topicSlug !== selectedTopicSlug) return false;
      if (difficultyFilter !== 'All' && ch.difficulty !== difficultyFilter) return false;
      const prog = progressMap[ch.challengeId];
      const status = prog?.completed
        ? 'completed'
        : prog?.status === 'in_progress'
          ? 'in_progress'
          : 'not_started';
      if (statusFilter !== 'all' && status !== statusFilter) return false;
      if (favoritesOnly && !prog?.favorite) return false;
      if (q) {
        const hay = `${ch.title} ${ch.topicTitle} ${ch.incidentId} ${ch.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, selectedTopicSlug, difficultyFilter, statusFilter, favoritesOnly, searchQuery, progressMap]);

  if (activeChallengeSummary) {
    return (
      <AcademyChallengeWorkspace
        challengeSummary={activeChallengeSummary}
        progress={progressMap[activeChallengeSummary.challengeId]}
        nextChallengeSummary={nextRecommendedForActive}
        muted={muted}
        cloudSyncStatus={cloudSyncStatus}
        cloudSyncError={cloudSyncError}
        onRetryCloudSync={() =>
          void syncFromFirestore({ forceRefreshToken: true, pushLocalUnsynced: true })
        }
        onUpdateProgress={handleUpdateProgress}
        onBackToHub={() => setActiveChallengeId(null)}
        onBackHome={onBackHome}
        onOpenChallenge={handleOpenAcademyChallenge}
        onRequestSignIn={onRequestSignIn}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800/80">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Training Academy · Learn &amp; Master
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {stats.total} Curated Investigation Labs across 10 Domains · Offline-Resilient · Untimed · Zero AI Quota Cost
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {user && user.emailVerified && (
            <CloudSyncIndicator
              variant="badge"
              status={cloudSyncStatus}
              error={cloudSyncError}
              onRetry={() =>
                void syncFromFirestore({ forceRefreshToken: true, pushLocalUnsynced: true })
              }
            />
          )}
        </div>
      </header>

      {catalogLoading ? (
        <LoadingStateCard title="Loading Training Academy Curriculum..." />
      ) : catalogError || !catalog ? (
        <StatusBanner
          tone="error"
          title="Unable to load Academy catalog"
          actions={
            <button
              type="button"
              onClick={() => void loadCatalog()}
              className="px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors"
            >
              Retry
            </button>
          }
        >
          {catalogError}
        </StatusBanner>
      ) : (
        <>
          {/* Mastery Overview + Recommended Next Challenge */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 space-y-4 flex flex-col justify-between shadow-xs dark:shadow-none">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-sky-700 dark:text-sky-400">Overall Mastery Progress</p>
                  <p className="text-2xl sm:text-3xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                    {stats.completedTotal}{' '}
                    <span className="text-slate-500 text-lg">/ {stats.total}</span>{' '}
                    <span className="text-sky-700 dark:text-sky-400 text-base font-semibold">
                      ({stats.completionPercent}%)
                    </span>
                  </p>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                  <span className="text-emerald-700 dark:text-emerald-300">
                    Completed: {stats.completedTotal}
                  </span>
                  <span className="text-amber-700 dark:text-amber-300">
                    In Progress: {stats.inProgressTotal}
                  </span>
                  <span className="text-slate-600 dark:text-slate-400">
                    Not Started: {stats.notStartedTotal}
                  </span>
                </div>
              </div>

              <div className="w-full h-2.5 bg-slate-200 dark:bg-slate-950 rounded-full overflow-hidden border border-slate-300 dark:border-slate-800">
                <div
                  className="h-full bg-sky-500 transition-all duration-300"
                  style={{
                    width: `${stats.completionPercent}%`,
                  }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-xs font-mono tabular-nums">
                {(['Easy', 'Medium', 'Hard', 'Expert'] as Difficulty[]).map((diff) => (
                  <div
                    key={diff}
                    className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800/80 rounded-lg px-3 py-2 flex items-center justify-between"
                  >
                    <span className="text-slate-600 dark:text-slate-400">{diff}</span>
                    <span className="text-slate-900 dark:text-slate-100 font-semibold">
                      {stats.byDifficulty[diff].completed}/{stats.byDifficulty[diff].total}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {recommendedNext && (
              <div className="lg:col-span-5 bg-white dark:bg-slate-900/70 border border-sky-300 dark:border-sky-500/35 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-xs dark:shadow-none">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-400">
                    <Target className="w-4 h-4" />
                    <span>
                      {progressMap[recommendedNext.challengeId]?.status === 'in_progress'
                        ? 'Resume Active Investigation'
                        : 'Recommended Next Challenge'}
                    </span>
                  </div>
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100">
                    {recommendedNext.title}
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {recommendedNext.topicTitle} · {recommendedNext.difficulty} ·{' '}
                    {recommendedNext.artifactCount} artifacts · ~{recommendedNext.estimatedMinutes}m
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveChallengeId(recommendedNext.challengeId);
                  }}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors"
                >
                  <span>
                    {progressMap[recommendedNext.challengeId]?.status === 'in_progress'
                      ? 'Continue Investigation'
                      : 'Launch Challenge'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </section>

          {/* 10 Topic Modules Grid */}
          <section aria-label="Training Academy Topics" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>Curriculum Topics ({catalog.topics.length})</span>
              </h2>
              {selectedTopicSlug !== 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setSelectedTopicSlug('all');
                  }}
                  className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300"
                >
                  Show All Topics
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
              {catalog.topics.map((topic: AcademyTopicMetadata) => {
                const topicChallenges = catalog.challenges.filter(
                  (c) => c.topicSlug === topic.slug
                );
                const topicCompleted = topicChallenges.filter(
                  (c) => progressMap[c.challengeId]?.completed
                ).length;
                const topicTotal = topicChallenges.length;
                const isSelected = selectedTopicSlug === topic.slug;

                return (
                  <button
                    key={topic.slug}
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setSelectedTopicSlug(isSelected ? 'all' : topic.slug);
                    }}
                    className={`text-left rounded-xl p-3.5 border transition-colors flex flex-col justify-between gap-2.5 shadow-xs dark:shadow-none ${
                      isSelected
                        ? 'bg-sky-50 dark:bg-sky-950/35 border-sky-400 dark:border-sky-500/70'
                        : 'bg-white dark:bg-slate-900/65 border-slate-200 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        <span>Module {String(topic.order).padStart(2, '0')}</span>
                        <span className={topicCompleted === topicTotal && topicTotal > 0 ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                          {topicCompleted}/{topicTotal}
                        </span>
                      </div>
                      <h3 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {topic.title}
                      </h3>
                    </div>

                    <div className="space-y-1.5">
                      <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-950 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            topicCompleted === topicTotal && topicTotal > 0
                              ? 'bg-emerald-500 dark:bg-emerald-400'
                              : 'bg-sky-500'
                          }`}
                          style={{
                            width: `${topicTotal > 0 ? Math.round((topicCompleted / topicTotal) * 100) : 0}%`,
                          }}
                        />
                      </div>
                      <p className="text-[11px] font-mono text-slate-500">3E · 3M · 3H · 1X</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Search & Filter Controls */}
          <section
            aria-label="Challenge filters"
            className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl p-3.5 sm:p-4 space-y-3 shadow-xs dark:shadow-none"
          >
            <div className="flex flex-col md:flex-row md:items-center gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search Training Academy challenges"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search challenges by title, topic, incident ID, or technology..."
                  className="w-full pl-9 pr-3 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 focus:border-sky-500 rounded-lg text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Filter by topic"
                  value={selectedTopicSlug}
                  onChange={(e) =>
                    setSelectedTopicSlug(e.target.value as 'all' | AcademyTopicSlug)
                  }
                  className="px-3 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:border-sky-500"
                >
                  <option value="all">All 10 Topics</option>
                  {catalog.topics.map((t) => (
                    <option key={t.slug} value={t.slug}>
                      {t.order}. {t.title}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by difficulty"
                  value={difficultyFilter}
                  onChange={(e) => setDifficultyFilter(e.target.value as 'All' | Difficulty)}
                  className="px-3 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:border-sky-500"
                >
                  {DIFFICULTIES.map((d) => (
                    <option key={d} value={d}>
                      {d === 'All' ? 'All Difficulties' : d}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by completion status"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(
                      e.target.value as 'all' | 'not_started' | 'in_progress' | 'completed'
                    )
                  }
                  className="px-3 py-2 min-h-[40px] bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200 focus:border-sky-500"
                >
                  {STATUS_FILTERS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  aria-pressed={favoritesOnly}
                  onClick={() => {
                    soundFX.click();
                    setFavoritesOnly((prev) => !prev);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-medium rounded-lg border transition-colors ${
                    favoritesOnly
                      ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${favoritesOnly ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''}`} />
                  <span>Favorites ({stats.favoritesTotal})</span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Filter className="w-3.5 h-3.5" />
                Showing {filteredChallenges.length} of {catalog.totalChallenges} challenges
              </span>
              {(selectedTopicSlug !== 'all' ||
                difficultyFilter !== 'All' ||
                statusFilter !== 'all' ||
                favoritesOnly ||
                searchQuery.trim() !== '') && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTopicSlug('all');
                    setDifficultyFilter('All');
                    setStatusFilter('all');
                    setFavoritesOnly(false);
                    setSearchQuery('');
                  }}
                  className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </section>

          {/* Filtered Challenge List */}
          <section aria-label="Academy challenges list" className="space-y-2.5">
            {filteredChallenges.length === 0 ? (
              <EmptyStateCard
                icon={<Sparkles className="w-5 h-5 text-slate-400 dark:text-slate-500" />}
                title="No challenges match your active filters"
                description={
                  catalog.totalChallenges === 0
                    ? 'Curriculum challenges are currently being populated.'
                    : 'Try clearing a difficulty, status, or search filter.'
                }
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredChallenges.map((ch) => {
                  const isGuestLocked = isAcademyChallengeGuestLocked(
                    isAuthenticated,
                    ch.orderInTopic
                  );
                  const prog = isGuestLocked ? undefined : progressMap[ch.challengeId];
                  const isCompleted = Boolean(prog?.completed || prog?.status === 'completed');
                  const isInProgress = !isCompleted && prog?.status === 'in_progress';
                  return (
                    <div
                      key={ch.challengeId}
                      className={`rounded-xl p-4 flex flex-col justify-between gap-3 border transition-colors shadow-xs dark:shadow-none ${
                        isGuestLocked
                          ? 'bg-slate-100/70 dark:bg-slate-900/35 border-slate-200/80 dark:border-slate-800/60 opacity-85'
                          : 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800/90 hover:border-sky-400 dark:hover:border-sky-500/50'
                      }`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          <span className="truncate">
                            {ch.topicTitle} · #{ch.orderInTopic}/10
                          </span>
                          <div className="flex items-center gap-2 shrink-0">
                            {prog?.favorite && (
                              <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400" />
                            )}
                            <span
                              className={
                                ch.difficulty === 'Expert'
                                  ? 'text-rose-700 dark:text-rose-300 font-medium'
                                  : ch.difficulty === 'Hard'
                                    ? 'text-amber-700 dark:text-amber-300 font-medium'
                                    : ch.difficulty === 'Medium'
                                      ? 'text-sky-700 dark:text-sky-300 font-medium'
                                      : 'text-emerald-700 dark:text-emerald-300 font-medium'
                              }
                            >
                              {ch.difficulty}
                            </span>
                          </div>
                        </div>

                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 leading-snug">
                          {ch.title}
                        </h3>

                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {ch.environment} · {ch.artifactCount} artifacts · ~{ch.estimatedMinutes}m
                        </p>
                      </div>

                      <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/70 flex items-center justify-between gap-2">
                        <div className="text-xs flex items-center gap-1.5">
                          {isGuestLocked ? (
                            <span className="inline-flex items-center gap-1 text-slate-500">
                              <Lock className="w-3.5 h-3.5" aria-hidden="true" /> Locked
                            </span>
                          ) : isCompleted ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                Completed
                                {prog?.bestScorePercent
                                  ? ` · Best ${prog.bestScorePercent}%`
                                  : ''}
                              </span>
                            </span>
                          ) : isInProgress ? (
                            <span className="text-amber-700 dark:text-amber-300 font-medium">
                              In Progress
                              {prog?.bestScorePercent
                                ? ` · Best ${prog.bestScorePercent}%`
                                : ''}
                            </span>
                          ) : (
                            <span className="text-slate-500">Not Started</span>
                          )}
                        </div>

                        {isGuestLocked ? (
                          <button
                            type="button"
                            onClick={() => {
                              soundFX.click();
                              onRequestSignIn();
                            }}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${LOCKED_CTA_BUTTON_CLASS}`}
                          >
                            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span>{SIGN_UP_TO_UNLOCK_LABEL}</span>
                          </button>
                        ) : (
                          (() => {
                            const actionLabel = isCompleted
                              ? prog?.draft?.practiceMode
                                ? 'Resume'
                                : 'Review'
                              : isInProgress
                                ? 'Resume'
                                : 'Investigate';
                            const isReviewAction = actionLabel === 'Review';
                            return (
                              <button
                                type="button"
                                onClick={() => {
                                  soundFX.click();
                                  handleOpenAcademyChallenge(ch.challengeId);
                                }}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                                  isReviewAction
                                    ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100'
                                    : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                                }`}
                              >
                                <span>{actionLabel}</span>
                                {!isReviewAction && <ArrowRight className="w-3.5 h-3.5" />}
                              </button>
                            );
                          })()
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
