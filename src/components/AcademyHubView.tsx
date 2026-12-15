import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Cloud,
  CloudOff,
  Filter,
  Loader2,
  RefreshCw,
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
import { soundFX } from '../utils/sound';
import { AcademyChallengeWorkspace } from './AcademyChallengeWorkspace';

interface AcademyHubViewProps {
  muted?: boolean;
  onToggleMute?: () => void;
  onBackHome: () => void;
  onSwitchToDynamic?: () => void;
  onRequestSignIn: () => void;
  onActiveChallengeChange?: (challenge: AcademyChallengeSummary | null) => void;
  resetHubNonce?: number;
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
  const remoteProgressRef = useRef<Record<string, AcademyChallengeProgress>>({});
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const [selectedTopicSlug, setSelectedTopicSlug] = useState<'all' | AcademyTopicSlug>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [statusFilter, setStatusFilter] = useState<'all' | 'not_started' | 'in_progress' | 'completed'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeChallengeId, setActiveChallengeId] = useState<string | null>(null);

  useEffect(() => {
    if (resetHubNonce > 0) {
      setActiveChallengeId(null);
      onActiveChallengeChange?.(null);
    }
  }, [resetHubNonce, onActiveChallengeChange]);

  // Fetch static curriculum catalog from server (works offline without Gemini)
  const loadCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const data = await fetchAcademyCatalog();
      setCatalog(data);
    } catch (err) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to load Training Academy catalog.'
      );
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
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
              (!r && (l.status !== 'not_started' || l.favorite || l.attemptsCount > 0)) ||
              (r &&
                ((l.completed && !r.completed) ||
                  l.attemptsCount > r.attemptsCount ||
                  l.bestScorePercent > r.bestScorePercent ||
                  l.solutionViewed !== r.solutionViewed ||
                  l.favorite !== r.favorite ||
                  (options?.pushLocalUnsynced && l.updatedAt > r.updatedAt)));
            if (localIsAhead) {
              unsyncedToPush.push({ ...combined, uid: targetUid });
            }
          }
        }
        setProgressMap(merged);
        saveLocalAcademyProgressMap(merged, targetUid);

        // Reconcile any locally progressed or unsynced Academy records back to Cloud Firestore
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
            }
          }
          if (syncEpochRef.current !== epoch || scopeUidRef.current !== targetUid) return;
          setProgressMap({ ...merged });
          saveLocalAcademyProgressMap(merged, targetUid);
        }

        setCloudSyncStatus('synced');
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
    (next: AcademyChallengeProgress) => {
      const targetUid = scopeUidRef.current;
      const epochAtCall = syncEpochRef.current;
      const stamped: AcademyChallengeProgress = targetUid
        ? { ...next, uid: targetUid }
        : next;

      setProgressMap((prev) => {
        const updatedMap = { ...prev, [stamped.challengeId]: stamped };
        saveLocalAcademyProgressMap(updatedMap, targetUid);
        return updatedMap;
      });

      if (user && user.emailVerified && targetUid === user.uid) {
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
        const existingRemote = remoteProgressRef.current[stamped.challengeId] ?? null;
        void saveAcademyProgressToFirestore(user, stamped, existingRemote)
          .then((authoritative) => {
            if (syncEpochRef.current !== epochAtCall || scopeUidRef.current !== targetUid) return;
            const resolved = authoritative ?? stamped;
            remoteProgressRef.current[resolved.challengeId] = resolved;
            setProgressMap((prev) => {
              const current = prev[resolved.challengeId];
              const converged = current ? mergeAcademyProgress(current, resolved) : resolved;
              const updatedMap = { ...prev, [resolved.challengeId]: converged };
              saveLocalAcademyProgressMap(updatedMap, targetUid);
              return updatedMap;
            });
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          })
          .catch((err) => {
            if (syncEpochRef.current !== epochAtCall || scopeUidRef.current !== targetUid) return;
            setCloudSyncStatus('error');
            setCloudSyncError(
              err instanceof Error
                ? err.message
                : 'Unable to save Academy progress to Cloud Firestore.'
            );
          });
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

  const nextRecommendedForActive = useMemo(() => {
    if (!activeChallengeSummary || !catalog) return null;
    const sameTopic = catalog.challenges
      .filter((c) => c.topicSlug === activeChallengeSummary.topicSlug)
      .sort((a, b) => a.orderInTopic - b.orderInTopic);
    const nextInTopic = sameTopic.find(
      (c) => c.orderInTopic > activeChallengeSummary.orderInTopic
    );
    if (nextInTopic) return nextInTopic;
    const idx = catalog.challenges.findIndex(
      (c) => c.challengeId === activeChallengeSummary.challengeId
    );
    return idx >= 0 && idx + 1 < catalog.challenges.length ? catalog.challenges[idx + 1] : null;
  }, [activeChallengeSummary, catalog]);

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
    // Prefer an active in-progress challenge first
    const inProgress = all
      .filter((c) => progressMap[c.challengeId]?.status === 'in_progress')
      .sort(
        (a, b) =>
          (progressMap[b.challengeId]?.lastPlayedAt || '').localeCompare(
            progressMap[a.challengeId]?.lastPlayedAt || ''
          )
      );
    if (inProgress.length > 0) return inProgress[0];

    // Next uncompleted challenge ordered by difficulty progression (Easy -> Medium -> Hard -> Expert), then topic order
    const uncompleted = all
      .filter((c) => !progressMap[c.challengeId]?.completed)
      .sort((a, b) => {
        const diffDelta = DIFFICULTY_RANK[a.difficulty] - DIFFICULTY_RANK[b.difficulty];
        if (diffDelta !== 0) return diffDelta;
        if (a.topicOrder !== b.topicOrder) return a.topicOrder - b.topicOrder;
        return a.orderInTopic - b.orderInTopic;
      });
    return uncompleted[0] ?? all[0];
  }, [catalog, progressMap]);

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
        onOpenChallenge={(id) => setActiveChallengeId(id)}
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
            {stats.total} Curated Investigation Labs across 10 Domains · Offline-Resilient · Unlimited Retries · Zero AI Quota Cost
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {user && user.emailVerified && cloudSyncStatus !== 'idle' && (
            <div className="flex items-center gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border ${
                  cloudSyncStatus === 'error'
                    ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-700/60 text-rose-800 dark:text-rose-200'
                    : cloudSyncStatus === 'syncing'
                      ? 'bg-sky-50 dark:bg-slate-900 border-sky-200 dark:border-sky-500/40 text-sky-700 dark:text-sky-300'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-emerald-700 dark:text-emerald-300/90'
                }`}
              >
                {cloudSyncStatus === 'syncing' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Cloud Syncing…</span>
                  </>
                ) : cloudSyncStatus === 'error' ? (
                  <>
                    <CloudOff className="w-3.5 h-3.5" />
                    <span>Sync Failed</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Cloud Synced</span>
                  </>
                )}
              </span>
              {cloudSyncStatus === 'error' && (
                <button
                  type="button"
                  onClick={() =>
                    void syncFromFirestore({ forceRefreshToken: true, pushLocalUnsynced: true })
                  }
                  title={cloudSyncError ?? 'Retry Sync'}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {catalogLoading ? (
        <div className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3 shadow-xs dark:shadow-none">
          <Loader2 className="w-6 h-6 text-sky-600 dark:text-sky-400 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Loading Training Academy Curriculum...</p>
        </div>
      ) : catalogError || !catalog ? (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 rounded-xl p-5 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-rose-900 dark:text-rose-100">Unable to load Academy catalog</p>
              <p className="text-xs text-rose-800 dark:text-rose-200/80">{catalogError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadCatalog()}
            className="px-3.5 py-2 min-h-[38px] text-xs font-semibold bg-rose-100 dark:bg-rose-500/20 hover:bg-rose-200 dark:hover:bg-rose-500/30 border border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg"
          >
            Retry
          </button>
        </div>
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
              <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-2 shadow-xs dark:shadow-none">
                <Sparkles className="w-5 h-5 text-slate-400 dark:text-slate-500 mx-auto" />
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No challenges match your active filters
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {catalog.totalChallenges === 0
                    ? 'Curriculum challenges are currently being populated.'
                    : 'Try clearing a difficulty, status, or search filter.'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {filteredChallenges.map((ch) => {
                  const prog = progressMap[ch.challengeId];
                  const isCompleted = Boolean(prog?.completed || prog?.status === 'completed');
                  const isInProgress = !isCompleted && prog?.status === 'in_progress';
                  return (
                    <div
                      key={ch.challengeId}
                      className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 hover:border-sky-400 dark:hover:border-sky-500/50 rounded-xl p-4 flex flex-col justify-between gap-3 transition-colors shadow-xs dark:shadow-none"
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
                          {isCompleted ? (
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

                        <button
                          type="button"
                          onClick={() => {
                            soundFX.click();
                            setActiveChallengeId(ch.challengeId);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 border border-sky-300 dark:border-sky-500/40 text-sky-800 dark:text-sky-200 rounded-lg transition-colors"
                        >
                          <span>
                            {isCompleted ? 'Review / Practice' : isInProgress ? 'Resume' : 'Investigate'}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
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
