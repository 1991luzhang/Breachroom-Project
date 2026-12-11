import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CheckCircle2,
  Lock,
  LogIn,
  LogOut,
  RotateCcw,
  Shield,
  Sparkles,
  Unlock,
  UserCheck,
} from 'lucide-react';
import { AchievementsView } from './components/AchievementsView';
import { AuthModal } from './components/AuthModal';
import { DynamicChallengeWorkspace } from './components/DynamicChallengeWorkspace';
import { LeaderboardView } from './components/LeaderboardView';
import { RoomWorkspace } from './components/RoomWorkspace';
import { ThreatFeedView } from './components/ThreatFeedView';
import { useAuth } from './contexts/AuthContext';
import { HERO_VAULT_IMAGE, ROOMS } from './data/levels';
import type { Difficulty, PlayerProgress } from './types/game';
import {
  achievementIdsToTitles,
  mergeCompletedRoomsMap,
  reconcilePlayerAchievements,
} from './utils/achievements';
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

type NavTab = 'rooms' | 'intel' | 'achievements' | 'leaderboard';

export default function App() {
  const { authReady, user, getFreshToken, signOutUser } = useAuth();
  const [progress, setProgress] = useState<PlayerProgress>(
    () => reconcilePlayerAchievements(loadProgress()).updated
  );
  const [activeTab, setActiveTab] = useState<NavTab>('rooms');
  const [gameMode, setGameMode] = useState<'campaign' | 'dynamic'>('campaign');
  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState<'All' | Difficulty>('All');
  const [practiceUnlockAll, setPracticeUnlockAll] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [toastAchievement, setToastAchievement] = useState<string | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationNotice, setMigrationNotice] = useState<string | null>(null);

  useEffect(() => {
    soundFX.setMuted(progress.muted);
    saveProgress(progress);
  }, [progress]);

  useEffect(() => {
    if (!toastAchievement) return;
    const timer = window.setTimeout(() => setToastAchievement(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toastAchievement]);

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

        // Sync user profile and campaign summary cleanly to Firestore when emailVerified
        await syncUserProfileToFirestore(user, reconciled.callsign).catch(() => {});
        await syncCampaignSummaryToFirestore(user, {
          readIntelIds: reconciled.readIntelIds,
          unlockedAchievements: reconciled.unlockedAchievements,
          muted: reconciled.muted,
        }).catch(() => {});

        for (const rec of Object.values(reconciled.completedRooms)) {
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
          // Preserve local progress cleanly on migration/sync failure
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

  const stats = computeSummaryStats(progress);

  const highestUnlockedRoom = (() => {
    for (let i = 1; i <= ROOMS.length; i++) {
      if (!progress.completedRooms[i]) return i;
    }
    return 10;
  })();

  const isRoomUnlocked = (roomId: number) => {
    if (practiceUnlockAll || roomId === 1) return true;
    return Boolean(progress.completedRooms[roomId - 1]) || Boolean(progress.completedRooms[roomId]);
  };

  const handleMarkIntelRead = (intelId: string) => {
    setProgress((prev) => {
      if (prev.readIntelIds.includes(intelId)) return prev;
      const draft: PlayerProgress = {
        ...prev,
        readIntelIds: [...prev.readIntelIds, intelId],
      };
      const { updated, newlyUnlockedTitles } = reconcilePlayerAchievements(draft);
      if (newlyUnlockedTitles.length > 0) {
        soundFX.achievement();
        setToastAchievement(newlyUnlockedTitles[0]);
      }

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
    elapsedSeconds: number;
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
      if (serverTitles.length > 0) {
        setToastAchievement(serverTitles[0]);
      }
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
    const nextRecord = {
      roomId: result.roomId,
      bestScore: existing ? Math.max(existing.bestScore, result.score) : result.score,
      bestTimeSeconds: existing ? Math.min(existing.bestTimeSeconds, result.elapsedSeconds) : result.elapsedSeconds,
      hintsUsed: existing ? Math.min(existing.hintsUsed, result.hintsUsed) : result.hintsUsed,
      attempts: (existing?.attempts ?? 0) + 1,
      completedAt: new Date().toISOString(),
      verified: existing?.verified ?? false,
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

    if (newlyUnlockedTitles.length > 0) {
      setToastAchievement(newlyUnlockedTitles[0]);
    }

    setProgress((prev) => {
      const prevRec = prev.completedRooms[result.roomId];
      const mergedRec = {
        roomId: result.roomId,
        bestScore: prevRec ? Math.max(prevRec.bestScore, result.score) : result.score,
        bestTimeSeconds: prevRec ? Math.min(prevRec.bestTimeSeconds, result.elapsedSeconds) : result.elapsedSeconds,
        hintsUsed: prevRec ? Math.min(prevRec.hintsUsed, result.hintsUsed) : result.hintsUsed,
        attempts: (prevRec?.attempts ?? 0) + 1,
        completedAt: new Date().toISOString(),
        verified: prevRec?.verified ?? false,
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

    if (user) {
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

  const activeRoom = activeRoomId ? ROOMS.find((r) => r.id === activeRoomId) ?? null : null;
  const visibleRooms = ROOMS.filter((r) => difficultyFilter === 'All' || r.difficulty === difficultyFilter);

  return (
    <div className="min-h-screen bg-[#0B1120] text-slate-100 flex flex-col">
      <header className="sticky top-0 z-30 bg-[#0B1120]/95 backdrop-blur border-b border-slate-800/90">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveRoomId(null);
              setActiveTab('rooms');
              setGameMode('campaign');
            }}
            className="text-xl font-bold font-display tracking-tight text-slate-100 hover:text-sky-400 transition-colors whitespace-nowrap shrink-0"
          >
            Breachroom
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveTab('rooms');
                setGameMode('campaign');
              }}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeRoomId === null && activeTab === 'rooms' && gameMode === 'campaign'
                  ? 'border-sky-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              Campaign
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveRoomId(null);
                setActiveTab('rooms');
                setGameMode('dynamic');
              }}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                activeRoomId === null && activeTab === 'rooms' && gameMode === 'dynamic'
                  ? 'border-sky-400 text-slate-100'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              Dynamic Mode
            </button>
            {(
              [
                { id: 'intel', label: 'Threat Feed' },
                { id: 'achievements', label: 'Achievements' },
                { id: 'leaderboard', label: 'Leaderboard' },
              ] as const
            ).map((item) => {
              const isActive = activeRoomId === null && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveRoomId(null);
                    setActiveTab(item.id);
                  }}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-sky-400 text-slate-100'
                      : 'border-transparent text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  void signOutUser();
                }}
                title={user.email || 'Signed in operator'}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden sm:inline max-w-[110px] truncate">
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
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5 text-sky-400" />
                Sign In
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setGameMode('campaign');
                setActiveTab('rooms');
                setActiveRoomId(highestUnlockedRoom);
              }}
              className="px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {stats.roomsCleared === 0
                ? 'Start Room 01'
                : stats.roomsCleared < 10
                ? `Continue Room ${String(highestUnlockedRoom).padStart(2, '0')}`
                : 'Replay Room 10'}
            </button>
          </div>
        </div>

        <nav className="md:hidden border-t border-slate-800/80 px-4 py-2 flex items-center justify-between gap-3 overflow-x-auto text-xs font-medium">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveRoomId(null);
              setActiveTab('rooms');
              setGameMode('campaign');
            }}
            className={`py-1 px-1 whitespace-nowrap shrink-0 ${
              activeRoomId === null && activeTab === 'rooms' && gameMode === 'campaign'
                ? 'text-sky-400 font-semibold'
                : 'text-slate-400'
            }`}
          >
            Campaign
          </button>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveRoomId(null);
              setActiveTab('rooms');
              setGameMode('dynamic');
            }}
            className={`py-1 px-1 whitespace-nowrap shrink-0 ${
              activeRoomId === null && activeTab === 'rooms' && gameMode === 'dynamic'
                ? 'text-sky-400 font-semibold'
                : 'text-slate-400'
            }`}
          >
            Dynamic Mode
          </button>
          {(
            [
              { id: 'intel', label: 'Threat Feed' },
              { id: 'achievements', label: 'Achievements' },
              { id: 'leaderboard', label: 'Leaderboard' },
            ] as const
          ).map((item) => {
            const isActive = activeRoomId === null && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveRoomId(null);
                  setActiveTab(item.id);
                }}
                className={`py-1 px-1 whitespace-nowrap shrink-0 ${
                  isActive ? 'text-sky-400 font-semibold' : 'text-slate-400'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {migrationError && (
          <div className="mb-6 flex items-center justify-between gap-3 p-3.5 rounded-lg border bg-amber-950/40 border-amber-800/80 text-amber-200 text-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{migrationError}</span>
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
          <div className="mb-6 flex items-center justify-between gap-3 p-3.5 rounded-lg border bg-emerald-950/30 border-emerald-800/70 text-emerald-200 text-xs">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>{migrationNotice}</span>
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
              setActiveTab('leaderboard');
            }}
          />
        ) : activeTab === 'intel' ? (
          <ThreatFeedView
            readIntelIds={progress.readIntelIds}
            onMarkIntelRead={handleMarkIntelRead}
            onLaunchRoom={(roomId) => {
              setPracticeUnlockAll(true);
              setActiveRoomId(roomId);
            }}
          />
        ) : activeTab === 'achievements' ? (
          <AchievementsView unlockedIds={progress.unlockedAchievements} />
        ) : activeTab === 'leaderboard' ? (
          <LeaderboardView
            progress={progress}
            onUpdateCallsign={(callsign) =>
              setProgress((prev) => ({ ...prev, callsign }))
            }
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        ) : gameMode === 'dynamic' ? (
          <DynamicChallengeWorkspace
            muted={progress.muted}
            onToggleMute={() =>
              setProgress((prev) => ({ ...prev, muted: !prev.muted }))
            }
            onBackHome={() => setGameMode('campaign')}
            onRequestSignIn={() => setAuthModalOpen(true)}
          />
        ) : (
          <div className="space-y-10">
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
              <div className="lg:col-span-6 flex flex-col justify-center space-y-5">
                <p className="text-xs font-medium text-sky-400">
                  10-Room Cybersecurity &amp; Network Defense Challenge
                </p>
                <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-100 leading-[1.12]">
                  Contain the breach before the vault locks down.
                </h1>
                <p className="text-base text-slate-300 leading-relaxed max-w-xl">
                  Solve ten escalating interactive puzzles modeled on real-world attacker tactics—from lookalike phishing headers and unsalted MD5 hashes to firewall ACLs, JWT forgery, and supply-chain APT containment.
                </p>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(highestUnlockedRoom);
                    }}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {stats.roomsCleared === 0 ? 'Enter Room 01' : `Continue Room ${String(highestUnlockedRoom).padStart(2, '0')}`}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setGameMode('dynamic');
                    }}
                    className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium bg-slate-900 hover:bg-slate-800 border border-sky-500/50 text-sky-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-4 h-4 text-sky-400" />
                    Dynamic Challenge Mode
                  </button>
                </div>
              </div>

              <div className="lg:col-span-6 relative min-h-[260px] lg:min-h-[340px] rounded-xl overflow-hidden border border-slate-800 bg-slate-900">
                {!heroImgFailed ? (
                  <img
                    src={HERO_VAULT_IMAGE}
                    alt="Architectural security operations vault cutaway"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full lg:h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-br from-slate-900 to-slate-950 text-center">
                    <Shield className="w-12 h-12 text-sky-400 mb-3" />
                    <p className="text-sm font-semibold text-slate-200">Breachroom Operations Vault</p>
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B1120]/85 via-transparent to-transparent" />
                <div className="absolute bottom-4 left-5 right-5 flex items-center justify-between text-xs text-slate-200">
                  <span>10 Progressive Labs · Easy to Expert</span>
                  <span className="font-mono text-sky-300">MITRE ATT&amp;CK Grounded</span>
                </div>
              </div>
            </section>

            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4 bg-slate-900/80 border border-slate-800 rounded-xl p-5">
              <div className="space-y-1">
                <p className="text-xs text-slate-400">Rooms Escaped</p>
                <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
                  {stats.roomsCleared} / 10
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-slate-400">Total Score</p>
                <p className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
                  {stats.totalScore.toLocaleString()}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-slate-400">Achievements</p>
                <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
                  {stats.achievementsUnlocked}
                </p>
              </div>
              <div className="space-y-1">
                <p className="text-xs text-slate-400">Hints Used</p>
                <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
                  {stats.hintsUsed}
                </p>
              </div>
            </section>

            <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="bg-slate-900/90 border border-sky-500/60 rounded-xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-sky-400 shrink-0" />
                      <h2 className="text-lg font-semibold text-slate-100">Campaign Mode</h2>
                    </div>
                    <span className="text-xs font-medium text-sky-300">Active View</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Progress through all 10 curated interactive escape rooms—earning achievements, reading Threat Feed dossiers, and climbing the verified global leaderboard.
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-3">
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    10 Fixed Labs · {stats.roomsCleared}/10 Cleared
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveRoomId(highestUnlockedRoom);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Play Room {String(highestUnlockedRoom).padStart(2, '0')}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="bg-slate-900/90 border border-slate-800 hover:border-sky-500/60 rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
                      <h2 className="text-lg font-semibold text-slate-100">Dynamic Challenge Mode</h2>
                    </div>
                    <span className="text-xs font-medium text-slate-400">AI-Generated</span>
                  </div>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Generate a brand-new cybersecurity incident every run with fresh forensic evidence, progressive hints, and server-side answer evaluation.
                  </p>
                </div>
                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-3">
                  <span className="text-xs font-mono text-slate-400">
                    Easy to Expert · Unique Each Run
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setGameMode('dynamic');
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Launch Dynamic Mode
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </section>

            <section className="space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3 border-b border-slate-800">
                <div>
                  <h2 className="text-2xl font-bold text-slate-100">Security Escape Rooms</h2>
                  <p className="text-sm text-slate-400">
                    Progress sequentially from foundational hygiene to multi-stage APT containment, or toggle Practice Mode to jump into any lab.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                    {(['All', 'Easy', 'Medium', 'Hard', 'Expert'] as const).map((level) => (
                      <button
                        key={level}
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          setDifficultyFilter(level);
                        }}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          difficultyFilter === level
                            ? 'bg-sky-500 text-slate-950 font-semibold'
                            : 'text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        {level}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setPracticeUnlockAll((v) => !v);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      practiceUnlockAll
                        ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                    }`}
                  >
                    {practiceUnlockAll ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                    {practiceUnlockAll ? 'Practice Mode: All Open' : 'Unlock All (Practice)'}
                  </button>

                  {stats.roomsCleared > 0 && (
                    <button
                      type="button"
                      onClick={handleResetProgress}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Run
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleRooms.map((room) => {
                  const record = progress.completedRooms[room.id];
                  const unlocked = isRoomUnlocked(room.id);

                  return (
                    <div
                      key={room.id}
                      className={`p-5 rounded-xl border transition-colors flex flex-col justify-between gap-4 ${
                        record
                          ? 'bg-slate-900/90 border-emerald-800/50'
                          : unlocked
                          ? 'bg-slate-900/90 border-slate-800 hover:border-slate-700'
                          : 'bg-slate-900/40 border-slate-800/60 opacity-75'
                      }`}
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                          <div className="flex items-center gap-2 truncate">
                            <span className="font-mono font-semibold text-sky-400">
                              Room {String(room.id).padStart(2, '0')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{room.difficulty}</span>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{room.domain}</span>
                          </div>
                          {record ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-400 shrink-0">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Escaped
                            </span>
                          ) : unlocked ? (
                            <span className="text-sky-400 font-medium shrink-0">Ready</span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-500 shrink-0">
                              <Lock className="w-3.5 h-3.5" /> Locked
                            </span>
                          )}
                        </div>

                        <div>
                          <h3 className="text-lg font-semibold text-slate-100">{room.title}</h3>
                          <p className="text-xs text-slate-400 mt-0.5">{room.subtitle}</p>
                        </div>

                        <p className="text-sm text-slate-300 leading-relaxed line-clamp-2">
                          {room.briefing}
                        </p>
                      </div>

                      <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-3">
                        <div className="text-xs font-mono text-slate-400 tabular-nums">
                          {record
                            ? `Best: ${record.bestScore.toLocaleString()} pts · ${record.bestTimeSeconds}s`
                            : `Base: ${room.basePoints.toLocaleString()} pts · ${room.threatIntel.mitreId}`}
                        </div>

                        <button
                          type="button"
                          disabled={!unlocked}
                          onClick={() => {
                            soundFX.click();
                            setActiveRoomId(room.id);
                          }}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                            unlocked
                              ? record
                                ? 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                                : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                              : 'bg-slate-900 border border-slate-800 text-slate-500 cursor-not-allowed'
                          }`}
                        >
                          {record ? 'Replay Room' : unlocked ? 'Enter Room' : 'Clear Previous'}
                          {unlocked && <ArrowRight className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}
      </main>

      <footer className="border-t border-slate-800/80 py-5 mt-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>Breachroom · Interactive Cybersecurity &amp; Network Defense Training</span>
          <span>10 Progressive Rooms · Grounded in MITRE ATT&amp;CK &amp; Real Threat Feeds</span>
        </div>
      </footer>

      <AuthModal open={authModalOpen} onClose={() => setAuthModalOpen(false)} />

      {toastAchievement && (
        <div className="fixed bottom-5 right-5 z-40 max-w-sm bg-slate-900 border border-sky-500/70 rounded-xl p-4 shadow-xl flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-sky-500/20 border border-sky-500/40 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5 text-sky-400" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-sky-400">Achievement Unlocked</p>
            <p className="text-sm font-medium text-slate-100 truncate">{toastAchievement}</p>
          </div>
        </div>
      )}
    </div>
  );
}
