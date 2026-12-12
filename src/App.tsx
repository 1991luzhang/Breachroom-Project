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
import { CampaignModeView } from './components/CampaignModeView';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from './components/DynamicChallengeWorkspace';
import { RoomWorkspace } from './components/RoomWorkspace';
import { useAuth } from './contexts/AuthContext';
import { ROOMS } from './data/levels';
import type {
  Difficulty,
  DynamicChallengeStats,
  DynamicSessionDraft,
  PlayerProgress,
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
  computeSummaryStats,
  fetchAccountProgress,
  loadProgress,
  markServerIntelRead,
  migrateLocalProgressToServer,
  saveProgress,
  type ServerVerifiedCompletionResponse,
} from './utils/storage';

type AppView = 'home' | 'campaign' | 'dynamic';
type CampaignSubView = 'rooms' | 'leaderboard';

export default function App() {
  const { authReady, user, getFreshToken, signOutUser } = useAuth();
  const [progress, setProgress] = useState<PlayerProgress>(
    () => reconcilePlayerAchievements(loadProgress()).updated
  );
  const [activeView, setActiveView] = useState<AppView>('home');
  const [campaignSubView, setCampaignSubView] = useState<CampaignSubView>('rooms');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [practiceUnlockAll, setPracticeUnlockAll] = useState(false);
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
    if (!authReady || !user) return;

    let cancelled = false;
    const syncAccount = async () => {
      try {
        setMigrationError(null);
        const token = await getFreshToken();
        if (!token || cancelled) return;

        const [{ progress: serverProgress }, firestoreSnapshot] = await Promise.all([
          fetchAccountProgress(token),
          loadUserProgressFromFirestore(user).catch(() => null),
        ]);
        if (cancelled) return;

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
              `Synced ${migrated.importedRoomsCount} local room completion${
                migrated.importedRoomsCount > 1 ? 's' : ''
              } to your verified account.`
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
          await syncRoomCompletionToFirestore(user, rec).catch(() => {});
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
      if (!progress.completedRooms[i]) return i;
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

  const handleCompleteRoom = (result: {
    roomId: number;
    score: number;
    elapsedSeconds?: number;
    hintsUsed: number;
    mistakes: number;
    serverVerified?: ServerVerifiedCompletionResponse;
  }): string[] => {
    if (result.serverVerified) {
      const serverProgress = result.serverVerified.progress;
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
        }
      );

      const serverTitles = achievementIdsToTitles(
        result.serverVerified.newlyUnlocked.length > 0
          ? result.serverVerified.newlyUnlocked
          : reconciled.newlyUnlockedIds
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
          }
        ).updated
      );
      const nextRecord = serverProgress.completedRooms[result.roomId];
      if (user && nextRecord) {
        void syncRoomCompletionToFirestore(user, nextRecord).catch(() => {});
        void syncCampaignSummaryToFirestore(user, {
          readIntelIds: reconciled.updated.readIntelIds,
          unlockedAchievements: reconciled.updated.unlockedAchievements,
          muted: progress.muted,
        }).catch(() => {});
      }
      return serverTitles;
    }

    const existing = progress.completedRooms[result.roomId];
    const preserveVerified = existing?.verified === true;
    const nextRecord = preserveVerified
      ? existing
      : {
          roomId: result.roomId,
          bestScore: existing ? Math.max(existing.bestScore, result.score) : result.score,
          bestTimeSeconds: existing?.bestTimeSeconds ?? result.elapsedSeconds ?? 1,
          hintsUsed: existing ? Math.min(existing.hintsUsed, result.hintsUsed) : result.hintsUsed,
          attempts: (existing?.attempts ?? 0) + 1,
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
    const { updated: previewUpdated, newlyUnlockedTitles } = reconcilePlayerAchievements(
      previewDraft,
      result
    );

    setProgress((prev) => {
      const prevRec = prev.completedRooms[result.roomId];
      const mergedRec =
        prevRec?.verified === true
          ? prevRec
          : {
              roomId: result.roomId,
              bestScore: prevRec ? Math.max(prevRec.bestScore, result.score) : result.score,
              bestTimeSeconds: prevRec?.bestTimeSeconds ?? result.elapsedSeconds ?? 1,
              hintsUsed: prevRec ? Math.min(prevRec.hintsUsed, result.hintsUsed) : result.hintsUsed,
              attempts: (prevRec?.attempts ?? 0) + 1,
              completedAt: new Date().toISOString(),
              verified: false,
            };
      return reconcilePlayerAchievements(
        {
          ...prev,
          completedRooms: {
            ...prev.completedRooms,
            [result.roomId]: mergedRec,
          },
        },
        result
      ).updated;
    });

    if (user && !preserveVerified) {
      void (async () => {
        await syncRoomCompletionToFirestore(user, nextRecord).catch(() => {});
        await syncCampaignSummaryToFirestore(user, {
          readIntelIds: previewUpdated.readIntelIds,
          unlockedAchievements: previewUpdated.unlockedAchievements,
          muted: previewUpdated.muted,
        }).catch(() => {});
      })();
    }

    return newlyUnlockedTitles;
  };

  const handleResetProgress = () => {
    soundFX.click();
    setProgress((prev) => ({
      ...prev,
      completedRooms: {},
      unlockedAchievements: [],
      readIntelIds: [],
    }));
    setActiveRoomId(null);
  };

  const activeRoom =
    activeView === 'campaign' && activeRoomId
      ? ROOMS.find((r) => r.id === activeRoomId) ?? null
      : null;

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B1120]/95 backdrop-blur border-b border-slate-800/80">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-14 sm:h-15 flex items-center justify-between gap-3">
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

          <div className="flex items-center gap-2 shrink-0">
            {activeView !== 'home' && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveView('home');
                  setActiveRoomId(null);
                }}
                className="px-3 py-1.5 min-h-[38px] text-xs font-medium text-slate-300 hover:text-white bg-slate-900/90 hover:bg-slate-800 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
            onGoNextRoom={(nextId) => setActiveRoomId(nextId)}
            onOpenLeaderboard={() => {
              setActiveRoomId(null);
              setCampaignSubView('leaderboard');
            }}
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
            practiceUnlockAll={practiceUnlockAll}
            onTogglePracticeUnlockAll={() => setPracticeUnlockAll((v) => !v)}
            highestUnlockedRoom={highestUnlockedRoom}
            onLaunchRoom={(roomId) => setActiveRoomId(roomId)}
            onResetProgress={handleResetProgress}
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
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-sky-400">
                Cybersecurity Incident Response &amp; Escape Labs
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-100 leading-[1.12]">
                Choose your training mode.
              </h1>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
                Investigate real-world attack vectors, inspect forensic artifacts, and harden defensive controls across guided campaign rooms or fresh AI-generated scenarios.
              </p>
            </section>

            <section
              aria-label="Game Modes"
              className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6 items-stretch"
            >
              <div className="bg-slate-900/70 border border-slate-800/90 hover:border-sky-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/25 flex items-center justify-center shrink-0">
                      <Shield className="w-5 h-5 text-sky-400" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-slate-100">Campaign Mode</h2>
                      <p className="text-xs text-slate-400">10 rooms · Easy to Expert</p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Work step-by-step through a curated sequence of hands-on cybersecurity escape rooms.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>10 curated cybersecurity escape rooms.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>Structured progression from Easy to Expert.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                      <span>Designed for guided learning.</span>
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
                    Enter Campaign Mode
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="bg-slate-900/70 border border-slate-800/90 hover:border-sky-500/50 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5 transition-colors">
                <div className="space-y-3.5">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center shrink-0">
                      <Sparkles className="w-5 h-5 text-emerald-400" />
                    </div>
                    <div>
                      <h2 className="text-xl font-bold text-slate-100">Dynamic Challenge Mode</h2>
                      <p className="text-xs text-slate-400">On-demand scenarios · Saved library</p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Practice open-ended incident triage and remediation on demand with adaptive technical evaluation.
                  </p>
                  <ul className="space-y-1.5 text-sm text-slate-300">
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Unique AI-generated cybersecurity scenarios.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Selectable difficulty and cybersecurity domains.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>Designed for continuous practice and replayability.</span>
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
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Enter Dynamic Challenge Mode
                    <ArrowRight className="w-4 h-4 text-sky-400" />
                  </button>
                </div>
              </div>
            </section>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-800/70 py-4 mt-8">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500">
          <span>Breachroom · Interactive Cybersecurity &amp; Network Defense Training</span>
          <span>Campaign Mode · Dynamic Challenge Mode</span>
        </div>
      </footer>

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />
    </div>
  );
}
