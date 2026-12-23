import { lazy, Suspense, useLayoutEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Lock,
  Shield,
  Trophy,
  XCircle,
} from 'lucide-react';
import {
  getCampaignAccessibleRoomLimit,
  isCampaignRoomGuestLocked,
  LOCKED_CTA_BUTTON_CLASS,
} from '../../shared/guestEntitlements';
import { useAuth } from '../contexts/AuthContext';
import { ROOMS } from '../data/levels';
import type { CloudSyncStatus, Difficulty, PlayerProgress } from '../types/game';
import { isFirstAttemptRoomSolve, isSolvedRoomCompletion } from '../utils/achievements';
import { soundFX } from '../utils/sound';
import {
  computeSummaryStats,
  resolveCampaignRoomAction,
} from '../utils/storage';
import { scrollToPageTopImmediate } from '../utils/scrollNavigation';
import type { CampaignRoomLaunchMode } from './RoomWorkspace';
import { CloudSyncIndicator, LoadingStateCard } from './workspace';

const LeaderboardView = lazy(() =>
  import('./LeaderboardView').then((m) => ({ default: m.LeaderboardView }))
);

export type CampaignSubView = 'rooms' | 'leaderboard';

interface Props {
  progress: PlayerProgress;
  progressReadOnly?: boolean;
  subView: CampaignSubView;
  onChangeSubView: (view: CampaignSubView) => void;
  difficultyFilter: 'All' | Difficulty;
  onChangeDifficultyFilter: (filter: 'All' | Difficulty) => void;
  highestUnlockedRoom: number;
  onLaunchRoom: (roomId: number, mode?: CampaignRoomLaunchMode) => void;
  onUpdateCallsign: (callsign: string) => void;
  onLeaderboardPrivacyChange?: (leaderboardHidden: boolean, callsign?: string) => void;
  onBackHome: () => void;
  onSwitchToDynamic?: () => void;
  onRequestSignIn: () => void;
  scrollResetNonce?: number;
  cloudSyncStatus?: CloudSyncStatus;
  cloudSyncError?: string | null;
  cloudSyncTitle?: string;
  onRetryCloudSync?: () => void;
}

export function CampaignModeView({
  progress,
  progressReadOnly = false,
  subView,
  onChangeSubView,
  difficultyFilter,
  onChangeDifficultyFilter,
  highestUnlockedRoom,
  onLaunchRoom,
  onUpdateCallsign,
  onLeaderboardPrivacyChange,
  onBackHome,
  onRequestSignIn,
  scrollResetNonce = 0,
  cloudSyncStatus = 'idle',
  cloudSyncError,
  cloudSyncTitle,
  onRetryCloudSync,
}: Props) {
  const { user } = useAuth();
  const isSignedIn = Boolean(user);

  useLayoutEffect(() => {
    if (scrollResetNonce > 0) {
      scrollToPageTopImmediate();
    }
  }, [scrollResetNonce]);

  const scopedProgress: PlayerProgress = isSignedIn
    ? {
        ...progress,
        completedRooms: Object.fromEntries(
          Object.entries(progress.completedRooms).filter(([, rec]) => rec?.verified === true)
        ),
      }
    : progress;

  const stats = computeSummaryStats(scopedProgress);
  const visibleRooms = ROOMS.filter(
    (r) => difficultyFilter === 'All' || r.difficulty === difficultyFilter
  );

  const isRoomFinalizedForCurrentMode = (roomId: number) => {
    if (isCampaignRoomGuestLocked(isSignedIn, roomId)) return false;
    const rec = progress.completedRooms[roomId];
    if (!rec) return false;
    return isSignedIn ? rec.verified === true : true;
  };

  const isRoomUnlocked = (roomId: number) => {
    if (isCampaignRoomGuestLocked(isSignedIn, roomId)) return false;
    if (roomId === 1) return true;
    return (
      isRoomFinalizedForCurrentMode(roomId - 1) || isRoomFinalizedForCurrentMode(roomId)
    );
  };

  const accessibleRoomLimit = getCampaignAccessibleRoomLimit({
    isAuthenticated: isSignedIn,
    totalRooms: ROOMS.length,
  });
  const accessibleRoomsCompleted = ROOMS.slice(0, accessibleRoomLimit).filter((r) =>
    isRoomFinalizedForCurrentMode(r.id)
  ).length;
  const clampedTargetRoomId = Math.min(accessibleRoomLimit, Math.max(1, highestUnlockedRoom));
  const allAccessibleRoomsCompleted = accessibleRoomsCompleted >= accessibleRoomLimit;

  return (
    <div className="space-y-5">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800/80">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight">
            Campaign Mode · Prove Your Skills
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            10 Sequential Standardized Rooms · Max 3 Attempts per Room · Untimed · Official Verified Rankings
          </p>
        </div>

        <div className="flex flex-wrap items-center sm:justify-end gap-2 shrink-0">
          {isSignedIn && (
            <CloudSyncIndicator
              variant="badge"
              status={cloudSyncStatus}
              error={cloudSyncError}
              title={cloudSyncTitle}
              onRetry={onRetryCloudSync}
            />
          )}
          <button
            type="button"
            disabled={progressReadOnly}
            onClick={() => {
              soundFX.click();
              onLaunchRoom(allAccessibleRoomsCompleted ? 1 : clampedTargetRoomId);
            }}
            className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {accessibleRoomsCompleted === 0
              ? 'Start Campaign (Room 01)'
              : allAccessibleRoomsCompleted
              ? 'Replay Campaign Rooms'
              : `Continue Campaign (Room ${String(clampedTargetRoomId).padStart(2, '0')})`}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </header>

      <section
        aria-label="Campaign Mode Scorecard"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800/80 rounded-xl px-4 py-3.5 shadow-xs dark:shadow-none"
      >
        <div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Rooms Completed</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
            {stats.roomsCompleted} / 10
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Rooms Solved</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums mt-0.5">
            {stats.roomsSolved}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Campaign Score</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-sky-700 dark:text-sky-400 tabular-nums mt-0.5">
            {stats.totalScore.toLocaleString()}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">First-Attempt Success Rate</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
            {stats.firstAttemptSuccessRate !== null ? `${stats.firstAttemptSuccessRate}%` : '—'}
          </p>
        </div>
      </section>

      <div className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800/80 overflow-x-auto">
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            onChangeSubView('rooms');
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
            subView === 'rooms'
              ? 'border-sky-600 dark:border-sky-400 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          Campaign Rooms (10)
        </button>

        <button
          type="button"
          onClick={() => {
            soundFX.click();
            onChangeSubView('leaderboard');
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
            subView === 'leaderboard'
              ? 'border-sky-600 dark:border-sky-400 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
          }`}
        >
          <Trophy className="w-3.5 h-3.5" />
          Campaign Leaderboard
        </button>
      </div>

      {subView === 'leaderboard' ? (
        <Suspense fallback={<LoadingStateCard compact title="Loading Campaign Leaderboard..." />}>
          <LeaderboardView
            progress={progress}
            progressReadOnly={progressReadOnly}
            onUpdateCallsign={onUpdateCallsign}
            onLeaderboardPrivacyChange={onLeaderboardPrivacyChange}
            onRequestSignIn={onRequestSignIn}
          />
        </Suspense>
      ) : (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800/90 rounded-lg w-fit">
              {(['All', 'Easy', 'Medium', 'Hard', 'Expert'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onChangeDifficultyFilter(level);
                  }}
                  className={`px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    difficultyFilter === level
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              Sequential progression · Up to 3 evaluated attempts &amp; 3 optional hints per room
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {visibleRooms.map((room) => {
              const guestLocked = isCampaignRoomGuestLocked(isSignedIn, room.id);
              const rawRecord = progress.completedRooms[room.id];
              const record = isRoomFinalizedForCurrentMode(room.id) ? rawRecord : undefined;
              const unlocked = isRoomUnlocked(room.id);
              const solved = record ? isSolvedRoomCompletion(record) : false;
              const firstTry = record ? isFirstAttemptRoomSolve(record) : false;
              const roomAction = resolveCampaignRoomAction({
                roomId: room.id,
                isCompleted: Boolean(record),
                isUnlocked: unlocked,
                isGuestLocked: guestLocked,
                uid: user?.uid ?? null,
              });

              return (
                <div
                  key={room.id}
                  className={`p-4 sm:p-5 rounded-xl border transition-colors flex flex-col justify-between gap-3.5 shadow-xs dark:shadow-none ${
                    record
                      ? solved
                        ? 'bg-white dark:bg-slate-900/70 border-emerald-300 dark:border-emerald-800/45'
                        : 'bg-white dark:bg-slate-900/70 border-amber-300 dark:border-amber-800/45'
                      : unlocked
                      ? 'bg-white dark:bg-slate-900/70 border-slate-200 dark:border-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700'
                      : 'bg-slate-100/70 dark:bg-slate-900/35 border-slate-200/80 dark:border-slate-800/60 opacity-80'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-1.5 min-w-0 truncate">
                        <span className="font-mono font-semibold text-sky-700 dark:text-sky-400 tabular-nums shrink-0">
                          Room {String(room.id).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{room.difficulty}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{room.domain}</span>
                      </div>
                      {record ? (
                        solved ? (
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Solved
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-300 shrink-0">
                            <XCircle className="w-3.5 h-3.5" /> Unsuccessful
                          </span>
                        )
                      ) : unlocked ? (
                        <span className="text-sky-700 dark:text-sky-400 font-medium shrink-0">
                          {roomAction.action === 'resume' ? 'In Progress' : 'Ready'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500 shrink-0">
                          <Lock className="w-3.5 h-3.5" /> Locked
                        </span>
                      )}
                    </div>

                    <div>
                      <h3 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                        {room.title}
                      </h3>
                      <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">{room.subtitle}</p>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed line-clamp-2">
                      {room.briefing}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums truncate">
                      {record
                        ? solved
                          ? `Official: ${record.bestScore.toLocaleString()} pts${firstTry ? ' · 1st Attempt' : ''} · ${room.threatIntel.mitreId}`
                          : `Official: 0 pts · Replay unlocked · ${room.threatIntel.mitreId}`
                        : `Base: ${room.basePoints.toLocaleString()} pts · ${room.threatIntel.mitreId}`}
                    </div>

                    {roomAction.action === 'guest_locked' ? (
                      <button
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          onRequestSignIn();
                        }}
                        className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${LOCKED_CTA_BUTTON_CLASS}`}
                      >
                        <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{roomAction.label}</span>
                      </button>
                    ) : roomAction.action === 'review' ? (
                      <button
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          onLaunchRoom(room.id, roomAction.launchMode);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0"
                      >
                        {roomAction.label}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={
                          roomAction.action === 'locked' ||
                          (progressReadOnly && roomAction.action !== 'resume')
                        }
                        onClick={() => {
                          soundFX.click();
                          onLaunchRoom(room.id, roomAction.launchMode);
                        }}
                        className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                          roomAction.action !== 'locked' &&
                          (!progressReadOnly || roomAction.action === 'resume')
                            ? 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                            : 'bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {progressReadOnly && roomAction.action === 'resume'
                          ? 'View Draft'
                          : roomAction.label}
                        {roomAction.action !== 'locked' &&
                          (!progressReadOnly || roomAction.action === 'resume') && (
                            <ArrowRight className="w-3.5 h-3.5" />
                          )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
