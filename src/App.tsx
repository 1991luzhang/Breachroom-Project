import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  Shield,
  Sparkles,
  Sun,
  Upload,
  UserCheck,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AcademyChallengeSummary } from '../shared/academy';
import type { FeedbackKind } from '../shared/feedback';
import { AcademyHubView } from './components/AcademyHubView';
import { AccountProfileModal } from './components/AccountProfileModal';
import { AuthModal } from './components/AuthModal';
import { CampaignModeView, type CampaignSubView } from './components/CampaignModeView';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from './components/DynamicChallengeWorkspace';
import { FeedbackModal } from './components/FeedbackModal';
import { GlobalFooter } from './components/GlobalFooter';
import {
  type RoomCompletionCallbackPayload,
  RoomWorkspace,
} from './components/RoomWorkspace';
import { useAuth } from './contexts/AuthContext';
import { useUiSettings } from './contexts/UiSettingsContext';
import type { FeedbackContextInfo } from './utils/feedback';
import { ROOMS } from './data/levels';
import type {
  Difficulty,
  DynamicChallengeStats,
  DynamicSessionDraft,
  PlayerProgress,
  RoomCompletionRecord,
} from './types/game';
import {
  achievementIdsToTitles,
  reconcilePlayerAchievements,
} from './utils/achievements';
import { resolveAccountNavDisplayName } from './utils/accountProfile';
import {
  EMPTY_DYNAMIC_STATS,
  fetchDynamicStats,
  loadLocalDynamicStats,
} from './utils/dynamicChallenges';
import {
  syncCampaignSummaryToFirestore,
  syncRoomCompletionToFirestore,
  syncUserProfileToFirestore,
} from './utils/firestoreSync';
import { soundFX } from './utils/sound';
import {
  CampaignApiError,
  createEmptyProgress,
  fetchAccountProgress,
  getPendingGuestMigrationCandidate,
  getStorageScope,
  type GuestMigrationCandidate,
  loadProgress,
  markGuestSnapshotClaimed,
  markGuestSnapshotDismissed,
  markServerIntelRead,
  migrateLocalProgressToServer,
  saveProgress,
  type ServerProgressDTO,
} from './utils/storage';

type AppView = 'home' | 'academy' | 'campaign' | 'dynamic';

interface ScopedProgressState {
  scope: string;
  data: PlayerProgress;
}

function buildAuthoritativeProgress(
  serverProgress: ServerProgressDTO,
  preservedMuted: boolean
): PlayerProgress {
  return reconcilePlayerAchievements({
    playerId: createEmptyProgress(serverProgress.uid).playerId,
    callsign: serverProgress.callsign || '',
    completedRooms: { ...serverProgress.completedRooms },
    unlockedAchievements: [...serverProgress.unlockedAchievements],
    readIntelIds: [...serverProgress.readIntelIds],
    leaderboardHidden: serverProgress.leaderboardHidden === true,
    muted: preservedMuted,
  }).updated;
}

export default function App() {
  const {
    authReady,
    user,
    accountDisplayName,
    displayNameSource,
    providerDisplayName,
    getFreshToken,
    signOutUser,
    updateAccountDisplayName,
    resetAccountDisplayNameToProvider,
  } = useAuth();
  const { theme, muted, toggleTheme, toggleMuted } = useUiSettings();
  const activeScope = getStorageScope(user?.uid ?? null);
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;

  const [progressState, setProgressState] = useState<ScopedProgressState>(() => ({
    scope: 'guest',
    data: reconcilePlayerAchievements(loadProgress(null)).updated,
  }));
  const progress = progressState.data;

  const [activeView, setActiveView] = useState<AppView>('home');
  const [campaignSubView, setCampaignSubView] = useState<CampaignSubView>('rooms');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [dynamicDraft, setDynamicDraft] = useState<DynamicSessionDraft>(INITIAL_DYNAMIC_DRAFT);
  const [dynamicStats, setDynamicStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats(null)
  );
  const [activeAcademyChallenge, setActiveAcademyChallenge] =
    useState<AcademyChallengeSummary | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountModalUid, setAccountModalUid] = useState<string | null>(null);
  const accountModalOpen = Boolean(user && accountModalUid === user.uid);
  const [feedbackModalKind, setFeedbackModalKind] = useState<FeedbackKind | null>(null);
  const [academyResetNonce, setAcademyResetNonce] = useState(0);
  const [accountSyncNonce, setAccountSyncNonce] = useState(0);
  const [initializingAccount, setInitializingAccount] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null);
  const [pendingGuestMigration, setPendingGuestMigration] =
    useState<GuestMigrationCandidate | null>(null);
  const [migratingGuest, setMigratingGuest] = useState(false);

  const authEpochRef = useRef(0);
  const lastScopeRef = useRef<string>('guest');
  const syncAbortRef = useRef<AbortController | null>(null);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;
  const applyingPopStateRef = useRef(false);
  const historyInitializedRef = useRef(false);

  const openAuthModal = () => {
    setFeedbackModalKind(null);
    setAccountModalUid(null);
    setAuthModalOpen(true);
  };

  const openAccountModal = () => {
    setAuthModalOpen(false);
    setFeedbackModalKind(null);
    setAccountModalUid(user?.uid ?? null);
  };

  const openFeedbackModal = (kind: FeedbackKind) => {
    setAuthModalOpen(false);
    setAccountModalUid(null);
    setFeedbackModalKind(kind);
  };

  const navDisplayName = resolveAccountNavDisplayName({
    accountDisplayName,
    user,
  });

  // Keep top-level view and campaign room synchronized with Browser Back/Forward history
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    const handlePopState = (event: PopStateEvent) => {
      const state = event.state as
        | { view?: AppView; campaignSubView?: CampaignSubView; roomId?: number | null }
        | null;
      applyingPopStateRef.current = true;
      if (state && typeof state.view === 'string') {
        setActiveView(state.view);
        setCampaignSubView(state.campaignSubView === 'leaderboard' ? 'leaderboard' : 'rooms');
        setActiveRoomId(typeof state.roomId === 'number' ? state.roomId : null);
        if (state.view !== 'academy') {
          setActiveAcademyChallenge(null);
        }
      } else {
        setActiveView('home');
        setCampaignSubView('rooms');
        setActiveRoomId(null);
        setActiveAcademyChallenge(null);
      }
      window.setTimeout(() => {
        applyingPopStateRef.current = false;
      }, 0);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.history) return;
    const nextState = {
      view: activeView,
      campaignSubView,
      roomId: activeRoomId,
    };
    if (!historyInitializedRef.current) {
      historyInitializedRef.current = true;
      window.history.replaceState(nextState, '');
      return;
    }
    if (applyingPopStateRef.current) return;
    const cur = window.history.state as typeof nextState | null;
    if (
      cur &&
      cur.view === nextState.view &&
      cur.campaignSubView === nextState.campaignSubView &&
      cur.roomId === nextState.roomId
    ) {
      return;
    }
    window.history.pushState(nextState, '');
  }, [activeView, campaignSubView, activeRoomId]);

  const updateScopedProgress = (
    targetScope: string,
    updater: (prev: PlayerProgress) => PlayerProgress
  ) => {
    setProgressState((prev) => {
      if (prev.scope !== targetScope || activeScopeRef.current !== targetScope) {
        return prev;
      }
      return {
        scope: targetScope,
        data: updater(prev.data),
      };
    });
  };

  useEffect(() => {
    if (!authReady) return;
    // CRITICAL: only persist when the in-memory progressState matches the current account scope
    if (progressState.scope !== activeScope) return;
    if (user && initializingAccount) return;
    saveProgress(progressState.data, user?.uid ?? null);
  }, [authReady, activeScope, progressState, user, initializingAccount]);

  // Synchronize account transitions cleanly: abort pending calls, clear previous user state,
  // load strictly the newly active account's server data, and never auto-merge guest progress.
  useEffect(() => {
    if (!authReady) return;

    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;
    const epoch = ++authEpochRef.current;
    const targetUid = user?.uid ?? null;
    const targetScope = getStorageScope(targetUid);
    const scopeChanged = lastScopeRef.current !== targetScope;
    lastScopeRef.current = targetScope;

    if (scopeChanged) {
      // Immediately clear previous account's UI & transient workspace state
      setActiveRoomId(null);
      setActiveAcademyChallenge(null);
      setAccountModalUid((prev) => (prev && prev === targetUid ? prev : null));
      setDynamicDraft(INITIAL_DYNAMIC_DRAFT);
      setMigrationError(null);
      setMigrationNotice(null);
      setPendingGuestMigration(null);
      setMigratingGuest(false);
    }

    if (!user || !targetUid) {
      setInitializingAccount(false);
      if (scopeChanged) {
        setProgressState({
          scope: 'guest',
          data: reconcilePlayerAchievements(loadProgress(null)).updated,
        });
        setDynamicStats(loadLocalDynamicStats(null));
      }

      void fetchDynamicStats(null, controller.signal)
        .then((guestServerStats) => {
          if (!controller.signal.aborted && authEpochRef.current === epoch) {
            setDynamicStats(guestServerStats);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted && authEpochRef.current === epoch && scopeChanged) {
            setDynamicStats(loadLocalDynamicStats(null));
          }
        });

      return () => {
        controller.abort();
      };
    }

    const cachedOwn = loadProgress(targetUid);
    setInitializingAccount(true);
    setProgressState({
      scope: targetScope,
      data: {
        ...createEmptyProgress(targetUid),
        muted: cachedOwn.muted,
      },
    });
    setDynamicStats(EMPTY_DYNAMIC_STATS);

    const syncAccount = async () => {
      try {
        const token = await getFreshTokenRef.current();
        if (controller.signal.aborted || authEpochRef.current !== epoch) return;
        if (!token) {
          throw new Error('Authentication session unavailable.');
        }

        const [accountResult, dynStatsResult] = await Promise.allSettled([
          fetchAccountProgress(token, controller.signal),
          fetchDynamicStats(token, controller.signal),
        ]);
        if (controller.signal.aborted || authEpochRef.current !== epoch) return;

        if (dynStatsResult.status === 'fulfilled') {
          setDynamicStats(dynStatsResult.value);
        } else {
          setDynamicStats(loadLocalDynamicStats(targetUid));
        }

        if (accountResult.status !== 'fulfilled') {
          throw accountResult.reason;
        }

        const accountSnapshot = accountResult.value;
        const { progress: serverProgress } = accountSnapshot;
        if (serverProgress.uid !== targetUid) {
          throw new Error('Account identity mismatch.');
        }

        const authoritative = buildAuthoritativeProgress(serverProgress, cachedOwn.muted);
        setProgressState({
          scope: targetScope,
          data: authoritative,
        });
        saveProgress(authoritative, targetUid);

        const candidate = getPendingGuestMigrationCandidate(
          targetUid,
          Boolean(serverProgress.migratedLocalAt)
        );
        if (candidate) {
          setPendingGuestMigration(candidate);
        }

        // Mirror verified server progress downward to Firestore client documents
        if (user.emailVerified) {
          await syncUserProfileToFirestore(user, authoritative.callsign).catch(() => {});
          if (controller.signal.aborted || authEpochRef.current !== epoch) return;
          await syncCampaignSummaryToFirestore(user, {
            readIntelIds: authoritative.readIntelIds,
            unlockedAchievements: authoritative.unlockedAchievements,
            muted: authoritative.muted,
          }).catch(() => {});
          for (const rec of Object.values(authoritative.completedRooms)) {
            if (controller.signal.aborted || authEpochRef.current !== epoch) return;
            if (rec.verified === true) {
              await syncRoomCompletionToFirestore(user, rec).catch(() => {});
            }
          }
        }
      } catch (err) {
        if (!controller.signal.aborted && authEpochRef.current === epoch) {
          const isAbort =
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError');
          if (!isAbort) {
            setMigrationError(
              'Unable to load your account progress from the server right now. Check your connection and try again.'
            );
          }
        }
      } finally {
        if (!controller.signal.aborted && authEpochRef.current === epoch) {
          setInitializingAccount(false);
        }
      }
    };

    void syncAccount();
    return () => {
      controller.abort();
    };
  }, [authReady, user?.uid, accountSyncNonce]);

  const handleApproveGuestMigration = async () => {
    if (!user || !pendingGuestMigration || migratingGuest) return;
    const candidate = pendingGuestMigration;
    const targetUid = user.uid;
    const targetScope = getStorageScope(targetUid);
    const epoch = authEpochRef.current;

    setMigratingGuest(true);
    setMigrationError(null);
    setMigrationNotice(null);

    try {
      const token = await getFreshTokenRef.current();
      if (authEpochRef.current !== epoch || !token) return;

      const migrated = await migrateLocalProgressToServer(candidate.progress, token, {
        guestSnapshotId: candidate.snapshotId,
      });
      if (authEpochRef.current !== epoch) return;

      const authoritative = buildAuthoritativeProgress(migrated.progress, progress.muted);
      setProgressState({
        scope: targetScope,
        data: authoritative,
      });
      saveProgress(authoritative, targetUid);
      markGuestSnapshotClaimed(candidate.snapshotId, targetUid);
      setPendingGuestMigration(null);

      setMigrationNotice(
        migrated.importedRoomsCount > 0
          ? `Imported ${migrated.importedRoomsCount} unranked guest room record${
              migrated.importedRoomsCount > 1 ? 's' : ''
            } into your account.`
          : 'Imported guest intel progress into your account.'
      );

      if (user.emailVerified) {
        void syncUserProfileToFirestore(user, authoritative.callsign).catch(() => {});
        void syncCampaignSummaryToFirestore(user, {
          readIntelIds: authoritative.readIntelIds,
          unlockedAchievements: authoritative.unlockedAchievements,
          muted: authoritative.muted,
        }).catch(() => {});
      }
    } catch (err) {
      if (authEpochRef.current !== epoch) return;
      if (err instanceof CampaignApiError && err.status === 409) {
        markGuestSnapshotClaimed(candidate.snapshotId, 'claimed_other_account');
        setPendingGuestMigration(null);
        setMigrationError(
          'This guest progress snapshot has already been imported by another account and cannot be reused.'
        );
      } else {
        setMigrationError(
          err instanceof Error
            ? err.message
            : 'Unable to import guest progress right now. Please try again.'
        );
      }
    } finally {
      if (authEpochRef.current === epoch) {
        setMigratingGuest(false);
      }
    }
  };

  const handleDismissGuestMigration = () => {
    if (!user || !pendingGuestMigration || migratingGuest) return;
    markGuestSnapshotDismissed(pendingGuestMigration.snapshotId, user.uid);
    setPendingGuestMigration(null);
  };

  const highestUnlockedRoom = (() => {
    for (let i = 1; i <= ROOMS.length; i++) {
      const rec = progress.completedRooms[i];
      const completedForMode = user ? rec?.verified === true : Boolean(rec);
      if (!completedForMode) return i;
    }
    return 10;
  })();

  const handleMarkIntelRead = (intelId: string) => {
    const scopeAtCall = activeScope;
    const epochAtCall = authEpochRef.current;
    const opUser = user;

    updateScopedProgress(scopeAtCall, (prev) => {
      if (prev.readIntelIds.includes(intelId)) return prev;
      const draft: PlayerProgress = {
        ...prev,
        readIntelIds: [...prev.readIntelIds, intelId],
      };
      const { updated } = reconcilePlayerAchievements(draft);

      if (opUser) {
        void (async () => {
          const token = await getFreshTokenRef.current();
          if (authEpochRef.current !== epochAtCall || activeScopeRef.current !== scopeAtCall) return;
          if (token) {
            await markServerIntelRead(intelId, token).catch(() => {});
          }
          if (opUser.emailVerified && authEpochRef.current === epochAtCall) {
            await syncCampaignSummaryToFirestore(opUser, {
              readIntelIds: updated.readIntelIds,
              unlockedAchievements: updated.unlockedAchievements,
              muted: updated.muted,
            }).catch(() => {});
          }
        })();
      }

      return updated;
    });
  };

  const handleCompleteRoom = (result: RoomCompletionCallbackPayload): string[] => {
    const scopeAtCall = activeScope;
    const epochAtCall = authEpochRef.current;
    const opUser = user;

    const serverProgress =
      result.serverVerified?.progress ?? result.serverProgressOverride;

    if (serverProgress) {
      if (opUser && serverProgress.uid !== opUser.uid) {
        return [];
      }
      const outcome =
        result.outcome ??
        serverProgress.completedRooms[result.roomId]?.outcome ??
        (result.score === 0 ? 'unsuccessful' : 'solved');

      const reconciled = reconcilePlayerAchievements(
        {
          ...progress,
          callsign: serverProgress.callsign || progress.callsign,
          completedRooms: { ...serverProgress.completedRooms },
          unlockedAchievements: [...serverProgress.unlockedAchievements],
          readIntelIds: [...serverProgress.readIntelIds],
          leaderboardHidden: serverProgress.leaderboardHidden === true,
        },
        {
          roomId: result.roomId,
          elapsedSeconds: result.elapsedSeconds,
          hintsUsed: result.hintsUsed,
          mistakes: result.mistakes,
          outcome,
        }
      );

      const serverNewlyUnlocked = result.serverVerified?.newlyUnlocked ?? [];
      const serverTitles = achievementIdsToTitles(
        serverNewlyUnlocked.length > 0 ? serverNewlyUnlocked : reconciled.newlyUnlockedIds
      );

      updateScopedProgress(scopeAtCall, (prev) =>
        reconcilePlayerAchievements(
          {
            ...prev,
            callsign: serverProgress.callsign || prev.callsign,
            completedRooms: { ...serverProgress.completedRooms },
            unlockedAchievements: Array.from(
              new Set([...serverProgress.unlockedAchievements, ...reconciled.updated.unlockedAchievements])
            ),
            readIntelIds: [...serverProgress.readIntelIds],
            leaderboardHidden: serverProgress.leaderboardHidden === true,
          },
          {
            roomId: result.roomId,
            elapsedSeconds: result.elapsedSeconds,
            hintsUsed: result.hintsUsed,
            mistakes: result.mistakes,
            outcome,
          }
        ).updated
      );

      const nextRecord = serverProgress.completedRooms[result.roomId];
      if (opUser && opUser.emailVerified && nextRecord && nextRecord.verified === true) {
        void syncRoomCompletionToFirestore(opUser, nextRecord).catch(() => {});
        void syncCampaignSummaryToFirestore(opUser, {
          readIntelIds: reconciled.updated.readIntelIds,
          unlockedAchievements: reconciled.updated.unlockedAchievements,
          muted: progress.muted,
        }).catch(() => {});
      }
      return serverTitles;
    }

    const outcome = result.outcome ?? (result.score === 0 ? 'unsuccessful' : 'solved');
    const evaluatedAttempts =
      typeof result.evaluatedAttempts === 'number'
        ? result.evaluatedAttempts
        : outcome === 'solved'
        ? Math.min(3, Math.max(1, result.mistakes + 1))
        : Math.min(3, Math.max(0, result.mistakes));

    const existing = progress.completedRooms[result.roomId];
    // Finalized competitive room outcomes are immutable once recorded
    const nextRecord: RoomCompletionRecord = existing
      ? existing
      : {
          roomId: result.roomId,
          bestScore: outcome === 'unsuccessful' ? 0 : result.score,
          bestTimeSeconds: result.elapsedSeconds ?? 1,
          hintsUsed: result.hintsUsed,
          attempts: 1,
          evaluatedAttempts,
          outcome,
          firstAttemptSuccess: outcome === 'solved' && evaluatedAttempts === 1,
          forfeited: outcome === 'unsuccessful' ? Boolean(result.forfeited) : false,
          completedAt: new Date().toISOString(),
          verified: false,
        };

    const previewDraft: PlayerProgress = {
      ...progress,
      completedRooms: {
        ...progress.completedRooms,
        [result.roomId]: nextRecord,
      },
    };
    const { newlyUnlockedTitles } = reconcilePlayerAchievements(previewDraft, {
      roomId: result.roomId,
      elapsedSeconds: result.elapsedSeconds,
      hintsUsed: result.hintsUsed,
      mistakes: result.mistakes,
      outcome,
    });

    updateScopedProgress(scopeAtCall, (prev) => {
      const prevRec = prev.completedRooms[result.roomId];
      const immutableRec = prevRec ?? nextRecord;
      return reconcilePlayerAchievements(
        {
          ...prev,
          completedRooms: {
            ...prev.completedRooms,
            [result.roomId]: immutableRec,
          },
        },
        {
          roomId: result.roomId,
          elapsedSeconds: result.elapsedSeconds,
          hintsUsed: result.hintsUsed,
          mistakes: result.mistakes,
          outcome,
        }
      ).updated;
    });

    return newlyUnlockedTitles;
  };

  const handleLaunchRoom = (roomId: number) => {
    const isUnlocked =
      roomId === 1 ||
      (user
        ? progress.completedRooms[roomId - 1]?.verified === true ||
          progress.completedRooms[roomId]?.verified === true
        : Boolean(progress.completedRooms[roomId - 1]) ||
          Boolean(progress.completedRooms[roomId]));
    if (!isUnlocked) return;
    setActiveRoomId(roomId);
  };

  const activeRoom =
    activeView === 'campaign' && activeRoomId
      ? ROOMS.find((r) => r.id === activeRoomId) ?? null
      : null;

  const feedbackContext: FeedbackContextInfo = useMemo(() => {
    if (activeRoom) {
      const paddedId = String(activeRoom.id).padStart(2, '0');
      return {
        currentPage: `Campaign Room ${paddedId} — ${activeRoom.title}`,
        mode: 'Campaign Mode',
        roomOrChallengeId: `room-${paddedId}`,
      };
    }
    if (activeView === 'campaign') {
      const currentPage =
        campaignSubView === 'leaderboard' ? 'Campaign Leaderboard' : 'Campaign Rooms';
      return {
        currentPage,
        mode: 'Campaign Mode',
        roomOrChallengeId: 'None',
      };
    }
    if (activeView === 'academy') {
      if (activeAcademyChallenge) {
        return {
          currentPage: `Training Academy — ${activeAcademyChallenge.topicTitle} (${activeAcademyChallenge.difficulty})`,
          mode: 'Training Academy',
          roomOrChallengeId: activeAcademyChallenge.incidentId || activeAcademyChallenge.challengeId,
        };
      }
      return {
        currentPage: 'Training Academy Hub',
        mode: 'Training Academy',
        roomOrChallengeId: 'None',
      };
    }
    if (activeView === 'dynamic') {
      if (dynamicDraft.challenge) {
        const publicId =
          dynamicDraft.challenge.incidentId ||
          dynamicDraft.challenge.challengeId ||
          'Active Dynamic Challenge';
        return {
          currentPage: `Dynamic Challenge — ${dynamicDraft.challenge.domain} (${dynamicDraft.challenge.difficulty})`,
          mode: 'Dynamic Challenge Mode',
          roomOrChallengeId: publicId,
        };
      }
      return {
        currentPage: 'Dynamic Challenge Setup',
        mode: 'Dynamic Challenge Mode',
        roomOrChallengeId: 'None',
      };
    }
    return {
      currentPage: 'Home',
      mode: 'Home',
      roomOrChallengeId: 'None',
    };
  }, [
    activeAcademyChallenge,
    activeRoom,
    activeView,
    campaignSubView,
    dynamicDraft.challenge?.challengeId,
    dynamicDraft.challenge?.difficulty,
    dynamicDraft.challenge?.domain,
    dynamicDraft.challenge?.incidentId,
  ]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1120] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0B1120]/95 backdrop-blur border-b border-slate-200 dark:border-slate-800/80 transition-colors">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveView('home');
              setActiveRoomId(null);
              setActiveAcademyChallenge(null);
            }}
            className="inline-flex items-center gap-2 text-lg sm:text-xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Shield className="w-5 h-5 text-sky-600 dark:text-sky-400" />
            <span>Breachroom</span>
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
          >
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveAcademyChallenge(null);
                setActiveView('home');
              }}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'home'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveAcademyChallenge(null);
                setAcademyResetNonce((n) => n + 1);
                setActiveView('academy');
              }}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'academy'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Academy
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveAcademyChallenge(null);
                setActiveView('dynamic');
              }}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'dynamic'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Dynamic Challenge
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveAcademyChallenge(null);
                setCampaignSubView('rooms');
                setActiveView('campaign');
              }}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'rooms'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Campaign
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveAcademyChallenge(null);
                setCampaignSubView('leaderboard');
                setActiveView('campaign');
              }}
              className={`hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'leaderboard'
                  ? 'text-slate-950 dark:text-white underline underline-offset-8 decoration-sky-500 dark:decoration-sky-400'
                  : ''
              }`}
            >
              Leaderboard
            </button>
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {activeView !== 'home' && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveView('home');
                  setActiveRoomId(null);
                  setActiveAcademyChallenge(null);
                }}
                className="md:hidden px-3 py-1.5 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </button>
            )}

            <div className="inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="global-sound-toggle"
                onClick={() => {
                  const willUnmute = muted;
                  toggleMuted();
                  if (willUnmute) {
                    soundFX.click();
                  }
                }}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                aria-pressed={muted}
                title={muted ? 'Unmute audio' : 'Mute audio'}
                className={`inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] rounded-lg border transition-colors shrink-0 ${
                  muted
                    ? 'bg-slate-100 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                    : 'bg-slate-100 dark:bg-slate-900/90 border-slate-300 dark:border-slate-700/80 text-sky-700 dark:text-sky-400 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                {muted ? (
                  <VolumeX className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-4 h-4" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                data-testid="global-theme-toggle"
                onClick={() => {
                  soundFX.click();
                  toggleTheme();
                }}
                aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                aria-pressed={theme === 'light'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
                className="inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-700 dark:text-slate-200 rounded-lg transition-colors shrink-0"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4 text-sky-700" aria-hidden="true" />
                )}
              </button>
            </div>

            {user ? (
              <div className="inline-flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    openAccountModal();
                  }}
                  aria-label={`Account profile: ${navDisplayName}`}
                  title={user.email ? `${navDisplayName} (${user.email})` : navDisplayName}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <UserCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="hidden sm:inline max-w-[140px] truncate">
                    {navDisplayName}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    void signOutUser();
                  }}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-lg transition-colors shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  openAuthModal();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-100 dark:bg-slate-900/90 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-7">
        {migrationError && (
          <div className="mb-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="min-w-0">{migrationError}</span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {user && (
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setMigrationError(null);
                    setAccountSyncNonce((n) => n + 1);
                  }}
                  className="text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 font-semibold shrink-0"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => setMigrationError(null)}
                className="text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100 font-semibold shrink-0"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {migrationNotice && (
          <div className="mb-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="min-w-0">{migrationNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setMigrationNotice(null)}
              className="text-emerald-800 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-emerald-100 font-semibold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {user && !initializingAccount && pendingGuestMigration && (
          <div
            role="region"
            aria-label="Guest Progress Import Option"
            className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl border bg-sky-50 dark:bg-sky-950/35 border-sky-200 dark:border-sky-700/60 text-slate-800 dark:text-slate-200 text-xs"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold text-slate-900 dark:text-slate-100">
                  Unclaimed guest browser progress detected (
                  {pendingGuestMigration.roomCount > 0
                    ? `${pendingGuestMigration.roomCount} room${
                        pendingGuestMigration.roomCount > 1 ? 's' : ''
                      }`
                    : `${pendingGuestMigration.intelCount} intel brief${
                        pendingGuestMigration.intelCount > 1 ? 's' : ''
                      }`}
                  )
                </p>
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  Import this guest practice history into your account as unranked records (official leaderboard standing still requires verified rooms completed while signed in), or start fresh with zero progress.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={migratingGuest}
                onClick={() => void handleApproveGuestMigration()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                {migratingGuest ? 'Importing...' : 'Import Guest Progress'}
              </button>
              <button
                type="button"
                disabled={migratingGuest}
                onClick={handleDismissGuestMigration}
                className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap"
              >
                Start Fresh
              </button>
            </div>
          </div>
        )}

        {user && initializingAccount ? (
          <div
            role="status"
            aria-live="polite"
            className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3 shadow-sm dark:shadow-none"
          >
            <Loader2 className="w-6 h-6 text-sky-600 dark:text-sky-400 animate-spin mx-auto" />
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Initializing account workspace...
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Loading isolated campaign records and practice statistics for{' '}
              {user.email || 'your account'}.
            </p>
          </div>
        ) : activeRoom ? (
          <RoomWorkspace
            key={`room-${activeRoom.id}:${user?.uid ?? 'guest'}`}
            room={activeRoom}
            callsign={progress.callsign}
            muted={muted}
            onBack={() => setActiveRoomId(null)}
            onReadIntel={handleMarkIntelRead}
            onCompleteRoom={handleCompleteRoom}
            onGoNextRoom={(nextId) => handleLaunchRoom(nextId)}
            onOpenLeaderboard={() => {
              setActiveRoomId(null);
              setCampaignSubView('leaderboard');
            }}
            existingCompletion={progress.completedRooms[activeRoom.id] ?? null}
            isRoomCompletedPreviously={Boolean(progress.completedRooms[activeRoom.id])}
            onRequestSignIn={openAuthModal}
          />
        ) : activeView === 'campaign' ? (
          <CampaignModeView
            key={`campaign:${user?.uid ?? 'guest'}`}
            progress={progress}
            subView={campaignSubView}
            onChangeSubView={setCampaignSubView}
            difficultyFilter={difficultyFilter}
            onChangeDifficultyFilter={setDifficultyFilter}
            highestUnlockedRoom={highestUnlockedRoom}
            onLaunchRoom={handleLaunchRoom}
            onUpdateCallsign={(callsign) =>
              updateScopedProgress(activeScope, (prev) => ({ ...prev, callsign }))
            }
            onLeaderboardPrivacyChange={(leaderboardHidden, callsign) =>
              updateScopedProgress(activeScope, (prev) => ({
                ...prev,
                leaderboardHidden,
                ...(callsign !== undefined ? { callsign } : {}),
              }))
            }
            onBackHome={() => setActiveView('home')}
            onSwitchToDynamic={() => {
              setActiveRoomId(null);
              setActiveView('dynamic');
            }}
            onRequestSignIn={openAuthModal}
          />
        ) : activeView === 'academy' ? (
          <AcademyHubView
            key={`academy:${user?.uid ?? 'guest'}`}
            muted={muted}
            onBackHome={() => {
              setActiveAcademyChallenge(null);
              setActiveView('home');
            }}
            onSwitchToDynamic={() => {
              setActiveAcademyChallenge(null);
              setActiveRoomId(null);
              setActiveView('dynamic');
            }}
            onRequestSignIn={openAuthModal}
            onActiveChallengeChange={setActiveAcademyChallenge}
            resetHubNonce={academyResetNonce}
          />
        ) : activeView === 'dynamic' ? (
          <DynamicChallengeWorkspace
            key={`dynamic:${user?.uid ?? 'guest'}`}
            muted={muted}
            onBackHome={() => setActiveView('home')}
            onSwitchToCampaign={() => {
              setActiveRoomId(null);
              setCampaignSubView('rooms');
              setActiveView('campaign');
            }}
            onRequestSignIn={openAuthModal}
            draft={dynamicDraft}
            onDraftChange={setDynamicDraft}
            stats={dynamicStats}
            onStatsChange={setDynamicStats}
          />
        ) : (
          <div className="max-w-6xl mx-auto py-4 sm:py-10 space-y-8 sm:space-y-10">
            <section className="space-y-3 max-w-3xl">
              <p className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                Cybersecurity Incident Response &amp; Escape Labs
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-slate-100 leading-[1.12] [text-wrap:balance]">
                Train in open labs. Prove it in the campaign.
              </h1>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                Master core defensive domains across 100 structured Training Academy labs, explore fresh AI-generated incidents in Dynamic Challenge Mode, and test your skills across 10 ranked Campaign rooms.
              </p>
            </section>

            <section
              aria-label="Game Modes"
              className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6 items-stretch"
            >
              {/* Training Academy: Learn & Master */}
              <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 hover:border-amber-500/60 dark:hover:border-amber-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-sm dark:shadow-none transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/25 flex items-center justify-center shrink-0">
                      <BookOpen className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">Structured curriculum</p>
                      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Training Academy</h2>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Build foundational mastery through 100 validated, multi-artifact investigation challenges across 10 cybersecurity domains.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>10 topics × 10 challenges (Easy through Expert), 100% playable offline from AI quotas.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>Deterministic server grading, unlimited retries, and penalty-free hints.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <span>Clear progress tracking, best-score history, and full technical walkthroughs.</span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(null);
                      setActiveView('academy');
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Learn &amp; Master
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Dynamic Challenge Mode: Explore & Challenge Yourself */}
              <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 hover:border-emerald-500/60 dark:hover:border-emerald-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-sm dark:shadow-none transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/25 flex items-center justify-center shrink-0">
                      <Sparkles className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">Train your skills</p>
                      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Dynamic Challenge Mode</h2>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Explore fresh, AI-generated incident investigations tailored by domain and difficulty on demand.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Live AI-generated scenarios validated through an independent solve pipeline.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Untimed practice, guided Gemini tutor, hints, and rubric feedback.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>Personal learning statistics, saved challenge library, and unlimited replays.</span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(null);
                      setActiveAcademyChallenge(null);
                      setActiveView('dynamic');
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Train Your Skills
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Campaign Mode: Compete & Achieve */}
              <div className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 hover:border-sky-500/60 dark:hover:border-sky-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 shadow-sm dark:shadow-none transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/25 flex items-center justify-center shrink-0">
                      <Shield className="w-5 h-5 text-sky-600 dark:text-sky-400" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-sky-700 dark:text-sky-400">Prove your skills</p>
                      <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">Campaign Mode</h2>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    Demonstrate expertise across 10 sequential standardized incident containment rooms and compete for a verified global ranking.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-700 dark:text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                      <span>10 sequential rooms from Easy to Expert with no room skipping.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                      <span>Untimed evaluation with up to 3 attempts and 3 optional hints per room.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
                      <span>Server-verified leaderboard rankings and detailed campaign scoring.</span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-200 dark:border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(null);
                      setActiveAcademyChallenge(null);
                      setCampaignSubView('rooms');
                      setActiveView('campaign');
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Prove Your Skills
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      <GlobalFooter
        onShareFeedback={() => {
          soundFX.click();
          openFeedbackModal('general');
        }}
        onReportBug={() => {
          soundFX.click();
          openFeedbackModal('bug');
        }}
        onRequestFeature={() => {
          soundFX.click();
          openFeedbackModal('feature');
        }}
        hasMobileBottomBar={Boolean(activeRoom || (activeView === 'dynamic' && dynamicDraft.challenge))}
      />

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
      <AccountProfileModal
        key={user?.uid ?? 'guest'}
        open={accountModalOpen}
        onClose={() => setAccountModalUid(null)}
        user={user}
        resolvedDisplayName={navDisplayName}
        displayNameSource={displayNameSource ?? 'provider'}
        providerDisplayName={providerDisplayName ?? null}
        campaignCallsign={progress.callsign}
        onSaveDisplayName={updateAccountDisplayName}
        onResetToProvider={resetAccountDisplayNameToProvider}
        onSignOut={signOutUser}
      />
      <FeedbackModal
        open={feedbackModalKind !== null}
        kind={feedbackModalKind ?? 'bug'}
        context={feedbackContext}
        onClose={() => setFeedbackModalKind(null)}
      />
    </div>
  );
}
