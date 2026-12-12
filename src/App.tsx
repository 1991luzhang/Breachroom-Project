import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  LogIn,
  LogOut,
  Shield,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { AuthModal } from './components/AuthModal';
import { CampaignModeView, type CampaignSubView } from './components/CampaignModeView';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from './components/DynamicChallengeWorkspace';
import {
  type RoomCompletionCallbackPayload,
  RoomWorkspace,
} from './components/RoomWorkspace';
import { useAuth } from './contexts/AuthContext';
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
  mergeCompletedRoomsMap,
  reconcilePlayerAchievements,
} from './utils/achievements';
import {
  fetchDynamicStats,
  loadLocalDynamicStats,
} from './utils/dynamicChallenges';
import {
  loadUserProgressFromFirestore,
  syncCampaignSummaryToFirestore,
  syncRoomCompletionToFirestore,
  syncUserProfileToFirestore,
} from './utils/firestoreSync';
import { soundFX } from './utils/sound';
import {
  fetchAccountProgress,
  loadProgress,
  markServerIntelRead,
  migrateLocalProgressToServer,
  saveProgress,
} from './utils/storage';

type AppView = 'home' | 'campaign' | 'dynamic';

export default function App() {
  const { authReady, user, getFreshToken, signOutUser } = useAuth();
  const [progress, setProgress] = useState<PlayerProgress>(
    () => reconcilePlayerAchievements(loadProgress()).updated
  );
  const [activeView, setActiveView] = useState<AppView>('home');
  const [campaignSubView, setCampaignSubView] = useState<CampaignSubView>('rooms');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [globalRank, setGlobalRank] = useState<number | null>(null);
  const [totalRankedPlayers, setTotalRankedPlayers] = useState<number>(0);
  const [dynamicDraft, setDynamicDraft] = useState<DynamicSessionDraft>(INITIAL_DYNAMIC_DRAFT);
  const [dynamicStats, setDynamicStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats()
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null);

  useEffect(() => {
    soundFX.setMuted(progress.muted);
    saveProgress(progress);
  }, [progress]);

  useEffect(() => {
    if (!authReady) return;
    let cancelled = false;
    const loadDynStats = async () => {
      try {
        const token = user ? await getFreshToken() : null;
        const serverStats = await fetchDynamicStats(token);
        if (!cancelled) {
          setDynamicStats(serverStats);
        }
      } catch {
        if (!cancelled) {
          setDynamicStats(loadLocalDynamicStats());
        }
      }
    };
    void loadDynStats();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, getFreshToken]);

  // Synchronize signed-in account progress & safely migrate local/Firestore progress once
  useEffect(() => {
    if (!authReady || !user) {
      setGlobalRank(null);
      return;
    }

    let cancelled = false;
    const syncAccount = async () => {
      try {
        setMigrationError(null);
        const token = await getFreshToken();
        if (!token || cancelled) return;

        const [accountSnapshot, firestoreSnapshot] = await Promise.all([
          fetchAccountProgress(token),
          loadUserProgressFromFirestore(user).catch(() => null),
        ]);
        if (cancelled) return;

        const { progress: serverProgress } = accountSnapshot;
        setGlobalRank(accountSnapshot.leaderboardRank);
        setTotalRankedPlayers(accountSnapshot.totalRankedPlayers);

        const localSnapshot = loadProgress();
        const combinedRooms = mergeCompletedRoomsMap(
          localSnapshot.completedRooms,
          firestoreSnapshot?.completedRooms,
          serverProgress.completedRooms
        );
        const combinedIntel = Array.from(
          new Set([
            ...localSnapshot.readIntelIds,
            ...(firestoreSnapshot?.readIntelIds ?? []),
            ...serverProgress.readIntelIds,
          ])
        );
        const combinedCallsign =
          serverProgress.callsign || firestoreSnapshot?.callsign || localSnapshot.callsign;

        let authoritative = serverProgress;
        const hasMigrationCandidates =
          Object.keys(combinedRooms).length > 0 || combinedIntel.length > 0;
        if (hasMigrationCandidates && !serverProgress.migratedLocalAt) {
          const migrated = await migrateLocalProgressToServer(
            {
              ...localSnapshot,
              callsign: combinedCallsign,
              completedRooms: combinedRooms,
              readIntelIds: combinedIntel,
            },
            token
          );
          if (cancelled) return;
          authoritative = migrated.progress;
          if (migrated.importedRoomsCount > 0) {
            setMigrationNotice(
              `Synced ${migrated.importedRoomsCount} local room record${
                migrated.importedRoomsCount > 1 ? 's' : ''
              } to your account.`
            );
          }
        }

        const reconciled = reconcilePlayerAchievements({
          playerId: localSnapshot.playerId,
          callsign: authoritative.callsign || combinedCallsign,
          completedRooms: mergeCompletedRoomsMap(
            localSnapshot.completedRooms,
            firestoreSnapshot?.completedRooms,
            authoritative.completedRooms
          ),
          unlockedAchievements: Array.from(
            new Set([
              ...localSnapshot.unlockedAchievements,
              ...(firestoreSnapshot?.unlockedAchievements ?? []),
              ...authoritative.unlockedAchievements,
            ])
          ),
          readIntelIds: Array.from(
            new Set([...combinedIntel, ...authoritative.readIntelIds])
          ),
          muted: firestoreSnapshot?.muted ?? localSnapshot.muted,
        }).updated;

        if (cancelled) return;
        await syncUserProfileToFirestore(user, reconciled.callsign).catch(() => {});
        if (cancelled) return;
        await syncCampaignSummaryToFirestore(user, {
          readIntelIds: reconciled.readIntelIds,
          unlockedAchievements: reconciled.unlockedAchievements,
          muted: reconciled.muted,
        }).catch(() => {});

        for (const rec of Object.values(reconciled.completedRooms)) {
          if (cancelled) return;
          if (rec.verified === true) {
            await syncRoomCompletionToFirestore(user, rec).catch(() => {});
          }
        }

        if (!cancelled) {
          setProgress((prev) => ({
            ...prev,
            callsign: reconciled.callsign || prev.callsign,
            completedRooms: mergeCompletedRoomsMap(prev.completedRooms, reconciled.completedRooms),
            unlockedAchievements: Array.from(
              new Set([
                ...reconciled.unlockedAchievements,
                ...reconcilePlayerAchievements({
                  ...prev,
                  completedRooms: mergeCompletedRoomsMap(prev.completedRooms, reconciled.completedRooms),
                  readIntelIds: Array.from(new Set([...prev.readIntelIds, ...reconciled.readIntelIds])),
                }).updated.unlockedAchievements,
              ])
            ),
            readIntelIds: Array.from(
              new Set([...prev.readIntelIds, ...reconciled.readIntelIds])
            ),
          }));
        }
      } catch {
        if (!cancelled) {
          setMigrationError(
            'Unable to sync your local progress to the server right now. Your local progress remains safely stored in this browser.'
          );
        }
      }
    };

    void syncAccount();
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, getFreshToken]);

  const highestUnlockedRoom = (() => {
    for (let i = 1; i <= ROOMS.length; i++) {
      const rec = progress.completedRooms[i];
      const completedForMode = user ? rec?.verified === true : Boolean(rec);
      if (!completedForMode) return i;
    }
    return 10;
  })();

  const handleMarkIntelRead = (intelId: string) => {
    setProgress((prev) => {
      if (prev.readIntelIds.includes(intelId)) return prev;
      const draft: PlayerProgress = {
        ...prev,
        readIntelIds: [...prev.readIntelIds, intelId],
      };
      const { updated } = reconcilePlayerAchievements(draft);

      if (user) {
        void (async () => {
          const token = await getFreshToken();
          if (token) {
            await markServerIntelRead(intelId, token).catch(() => {});
          }
          await syncCampaignSummaryToFirestore(user, {
            readIntelIds: updated.readIntelIds,
            unlockedAchievements: updated.unlockedAchievements,
            muted: updated.muted,
          }).catch(() => {});
        })();
      }

      return updated;
    });
  };

  const handleCompleteRoom = (result: RoomCompletionCallbackPayload): string[] => {
    const serverProgress =
      result.serverVerified?.progress ?? result.serverProgressOverride;
    const rankUpdate =
      result.serverVerified?.leaderboardRank ?? result.leaderboardRank;

    if (rankUpdate !== undefined && rankUpdate !== null) {
      setGlobalRank(rankUpdate);
    }

    if (serverProgress) {
      const outcome =
        result.outcome ??
        serverProgress.completedRooms[result.roomId]?.outcome ??
        (result.score === 0 ? 'unsuccessful' : 'solved');

      const mergedRooms = mergeCompletedRoomsMap(
        progress.completedRooms,
        serverProgress.completedRooms
      );
      const mergedIntel = Array.from(
        new Set([...progress.readIntelIds, ...serverProgress.readIntelIds])
      );
      const reconciled = reconcilePlayerAchievements(
        {
          ...progress,
          callsign: serverProgress.callsign || progress.callsign,
          completedRooms: mergedRooms,
          unlockedAchievements: Array.from(
            new Set([...progress.unlockedAchievements, ...serverProgress.unlockedAchievements])
          ),
          readIntelIds: mergedIntel,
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

      setProgress((prev) =>
        reconcilePlayerAchievements(
          {
            ...prev,
            callsign: serverProgress.callsign || prev.callsign,
            completedRooms: mergeCompletedRoomsMap(prev.completedRooms, serverProgress.completedRooms),
            unlockedAchievements: Array.from(
              new Set([...prev.unlockedAchievements, ...reconciled.updated.unlockedAchievements])
            ),
            readIntelIds: Array.from(new Set([...prev.readIntelIds, ...mergedIntel])),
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
      if (user && nextRecord && nextRecord.verified === true) {
        void syncRoomCompletionToFirestore(user, nextRecord).catch(() => {});
        void syncCampaignSummaryToFirestore(user, {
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

    setProgress((prev) => {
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

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B1120]/95 backdrop-blur border-b border-slate-800/80">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveView('home');
              setActiveRoomId(null);
            }}
            className="inline-flex items-center gap-2 text-lg sm:text-xl font-bold font-display tracking-tight text-slate-100 hover:text-sky-400 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Shield className="w-5 h-5 text-sky-400" />
            <span>Breachroom</span>
          </button>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-300"
          >
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveView('home');
              }}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'home' ? 'text-white underline underline-offset-8 decoration-sky-400' : ''
              }`}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveView('dynamic');
              }}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'dynamic' ? 'text-white underline underline-offset-8 decoration-sky-400' : ''
              }`}
            >
              Dynamic Challenge
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setCampaignSubView('rooms');
                setActiveView('campaign');
              }}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'rooms'
                  ? 'text-white underline underline-offset-8 decoration-sky-400'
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
                setCampaignSubView('profile');
                setActiveView('campaign');
              }}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'profile'
                  ? 'text-white underline underline-offset-8 decoration-sky-400'
                  : ''
              }`}
            >
              Performance Profile
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setCampaignSubView('leaderboard');
                setActiveView('campaign');
              }}
              className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
                activeView === 'campaign' && campaignSubView === 'leaderboard'
                  ? 'text-white underline underline-offset-8 decoration-sky-400'
                  : ''
              }`}
            >
              Leaderboard
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {activeView !== 'home' && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveView('home');
                  setActiveRoomId(null);
                }}
                className="md:hidden px-3 py-1.5 min-h-[38px] text-xs font-medium text-slate-300 hover:text-white bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Home
              </button>
            )}

            {user ? (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  void signOutUser();
                }}
                title={user.email || 'Signed in operator'}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline max-w-[130px] truncate">
                  {progress.callsign || user.displayName || 'Account'}
                </span>
                <LogOut className="w-3.5 h-3.5 text-slate-400" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setAuthModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-900/90 hover:bg-slate-800 border border-slate-700/80 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-400" />
                Sign In
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-7">
        {migrationError && (
          <div className="mb-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border bg-amber-950/40 border-amber-800/70 text-amber-200 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="min-w-0">{migrationError}</span>
            </div>
            <button
              type="button"
              onClick={() => setMigrationError(null)}
              className="text-amber-300 hover:text-amber-100 font-semibold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {migrationNotice && (
          <div className="mb-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border bg-emerald-950/30 border-emerald-800/70 text-emerald-200 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="min-w-0">{migrationNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setMigrationNotice(null)}
              className="text-emerald-300 hover:text-emerald-100 font-semibold shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeRoom ? (
          <RoomWorkspace
            room={activeRoom}
            callsign={progress.callsign}
            muted={progress.muted}
            onToggleMute={() =>
              setProgress((prev) => ({ ...prev, muted: !prev.muted }))
            }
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
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        ) : activeView === 'campaign' ? (
          <CampaignModeView
            progress={progress}
            subView={campaignSubView}
            onChangeSubView={setCampaignSubView}
            difficultyFilter={difficultyFilter}
            onChangeDifficultyFilter={setDifficultyFilter}
            highestUnlockedRoom={highestUnlockedRoom}
            globalRank={globalRank}
            totalRankedPlayers={totalRankedPlayers}
            onLaunchRoom={handleLaunchRoom}
            onUpdateCallsign={(callsign) =>
              setProgress((prev) => ({ ...prev, callsign }))
            }
            onBackHome={() => setActiveView('home')}
            onSwitchToDynamic={() => {
              setActiveRoomId(null);
              setActiveView('dynamic');
            }}
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        ) : activeView === 'dynamic' ? (
          <DynamicChallengeWorkspace
            muted={progress.muted}
            onToggleMute={() =>
              setProgress((prev) => ({ ...prev, muted: !prev.muted }))
            }
            onBackHome={() => setActiveView('home')}
            onSwitchToCampaign={() => {
              setActiveRoomId(null);
              setCampaignSubView('rooms');
              setActiveView('campaign');
            }}
            onRequestSignIn={() => setAuthModalOpen(true)}
            draft={dynamicDraft}
            onDraftChange={setDynamicDraft}
            stats={dynamicStats}
            onStatsChange={setDynamicStats}
          />
        ) : (
          <div className="max-w-5xl mx-auto py-4 sm:py-10 space-y-8 sm:space-y-10">
            <section className="space-y-3 max-w-2xl">
              <p className="text-xs font-semibold text-sky-400">
                Cybersecurity Incident Response &amp; Escape Labs
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-100 leading-[1.12] [text-wrap:balance]">
                Train in open labs. Prove it in the campaign.
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Develop hands-on forensic and defensive skills with unlimited AI-generated practice in Dynamic Challenge Mode, then step into Campaign Mode to compete across 10 standardized rooms and earn a verified global ranking.
              </p>
            </section>

            <section
              aria-label="Game Modes"
              className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 items-stretch"
            >
              {/* Dynamic Challenge Mode: Train your skills */}
              <div className="bg-slate-900/70 border border-slate-800/90 hover:border-emerald-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0">
                      <Sparkles className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-emerald-400">Train your skills</p>
                      <h2 className="text-xl font-bold text-slate-100">Dynamic Challenge Mode</h2>
                    </div>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Build and sharpen cybersecurity expertise on demand before entering competitive Campaign rooms.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>AI-generated scenarios across all domains and difficulty levels.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Untimed practice, guided Gemini tutor, hints, and partial-credit rubric feedback.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Personal learning statistics, saved challenge library, and unlimited replays.</span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(null);
                      setActiveView('dynamic');
                    }}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Train Your Skills
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Campaign Mode: Prove your skills */}
              <div className="bg-slate-900/70 border border-slate-800/90 hover:border-sky-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/25 flex items-center justify-center shrink-0">
                      <Shield className="w-5 h-5 text-sky-400" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-sky-400">Prove your skills</p>
                      <h2 className="text-xl font-bold text-slate-100">Campaign Mode</h2>
                    </div>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Demonstrate expertise across 10 sequential standardized incident containment rooms and compete for a verified global ranking.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>10 sequential rooms from Easy to Expert with no room skipping.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>Untimed evaluation with up to 3 attempts and 3 optional hints per room.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>Server-verified leaderboard rankings and Campaign Performance Profile.</span>
                    </li>
                  </ul>
                </div>

                <div className="pt-4 border-t border-slate-800/70">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(null);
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

      <footer className="border-t border-slate-800/70 py-4 mt-8">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Breachroom · Interactive Cybersecurity &amp; Network Defense Platform</span>
          <span>Dynamic Challenge: Train your skills · Campaign: Prove your skills</span>
        </div>
      </footer>

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </div>
  );
}
