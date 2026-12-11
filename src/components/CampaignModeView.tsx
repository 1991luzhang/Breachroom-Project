import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  GraduationCap,
  Lock,
  RotateCcw,
  Shield,
  Timer,
  Trophy,
  Unlock,
} from 'lucide-react';
import { ROOMS } from '../data/levels';
import type { Difficulty, PlayMode, PlayerProgress } from '../types/game';
import { soundFX } from '../utils/sound';
import { computeSummaryStats } from '../utils/storage';
import { LeaderboardView } from './LeaderboardView';

interface Props {
  progress: PlayerProgress;
  playMode?: PlayMode;
  onChangePlayMode?: (mode: PlayMode) => void;
  subView: 'rooms' | 'leaderboard';
  onChangeSubView: (view: 'rooms' | 'leaderboard') => void;
  difficultyFilter: 'All' | Difficulty;
  onChangeDifficultyFilter: (filter: 'All' | Difficulty) => void;
  practiceUnlockAll: boolean;
  onTogglePracticeUnlockAll: () => void;
  highestUnlockedRoom: number;
  onLaunchRoom: (roomId: number) => void;
  onResetProgress: () => void;
  onUpdateCallsign: (callsign: string) => void;
  onBackHome: () => void;
  onSwitchToDynamic: () => void;
  onRequestSignIn: () => void;
}

export function CampaignModeView({
  progress,
  playMode = 'learning',
  onChangePlayMode,
  subView,
  onChangeSubView,
  difficultyFilter,
  onChangeDifficultyFilter,
  practiceUnlockAll,
  onTogglePracticeUnlockAll,
  highestUnlockedRoom,
  onLaunchRoom,
  onResetProgress,
  onUpdateCallsign,
  onBackHome,
  onSwitchToDynamic,
  onRequestSignIn,
}: Props) {
  const stats = computeSummaryStats(progress);
  const completionPercent = Math.round((stats.roomsCleared / ROOMS.length) * 100);
  const visibleRooms = ROOMS.filter(
    (r) => difficultyFilter === 'All' || r.difficulty === difficultyFilter
  );

  const isRoomUnlocked = (roomId: number) => {
    if (practiceUnlockAll || roomId === 1) return true;
    return Boolean(progress.completedRooms[roomId - 1]) || Boolean(progress.completedRooms[roomId]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>

            <span className="text-slate-700" aria-hidden="true">|</span>

            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onSwitchToDynamic();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
            >
              Switch to Dynamic Mode
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-sky-400 font-semibold">
              <Shield className="w-3.5 h-3.5" />
              Campaign Mode
            </span>
            <span aria-hidden="true">·</span>
            <span>10 Curated Cybersecurity Escape Rooms · Easy to Expert</span>
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold text-slate-100">
            Guided Incident Containment Campaign
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onLaunchRoom(highestUnlockedRoom);
            }}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {stats.roomsCleared === 0
              ? 'Start Campaign'
              : `Continue Campaign (Room ${String(highestUnlockedRoom).padStart(2, '0')})`}
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <section
        aria-label="Campaign Mode Scorecard"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4 bg-slate-900/80 border border-slate-800 rounded-xl p-5"
      >
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Rooms Completed</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {stats.roomsCleared} / 10
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Total Campaign Score</p>
          <p className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
            {stats.totalScore.toLocaleString()}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Total Hints Used</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {stats.hintsUsed}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Campaign Completion</p>
          <p className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
            {completionPercent}%
          </p>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onChangeSubView('rooms');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              subView === 'rooms'
                ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-100'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Escape Rooms (10)
          </button>

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onChangeSubView('leaderboard');
            }}
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              subView === 'leaderboard'
                ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-100'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            Campaign Leaderboard
          </button>
        </div>

        {onChangePlayMode && (
          <div className="flex flex-wrap items-center gap-3">
            <div
              role="group"
              aria-label="Campaign play mode"
              className="inline-flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg"
            >
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onChangePlayMode('learning');
                }}
                aria-pressed={playMode === 'learning'}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  playMode === 'learning'
                    ? 'bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <GraduationCap className="w-3.5 h-3.5" />
                Learning Mode
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onChangePlayMode('timed');
                }}
                aria-pressed={playMode === 'timed'}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  playMode === 'timed'
                    ? 'bg-sky-500 text-slate-950 font-semibold'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                Timed Mode
              </button>
            </div>
            <span className="text-xs text-slate-400">
              {playMode === 'learning'
                ? 'No timer · unranked guided study'
                : 'Live timer · speed bonuses & ranked leaderboard'}
            </span>
          </div>
        )}
      </div>

      {subView === 'leaderboard' ? (
        <LeaderboardView
          progress={progress}
          onUpdateCallsign={onUpdateCallsign}
          onRequestSignIn={onRequestSignIn}
        />
      ) : (
        <section className="space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-slate-100">Security Escape Rooms</h2>
              <p className="text-sm text-slate-400">
                Progress sequentially from foundational hygiene to multi-stage APT containment, or toggle Practice Mode to open any room.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
                {(['All', 'Easy', 'Medium', 'Hard', 'Expert'] as const).map((level) => (
                  <button
                    key={level}
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      onChangeDifficultyFilter(level);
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
                  onTogglePracticeUnlockAll();
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  practiceUnlockAll
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {practiceUnlockAll ? (
                  <Unlock className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                {practiceUnlockAll ? 'Practice Mode: All Open' : 'Unlock All (Practice)'}
              </button>

              {stats.roomsCleared > 0 && (
                <button
                  type="button"
                  onClick={onResetProgress}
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
                          <CheckCircle2 className="w-3.5 h-3.5" /> Completed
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
                        onLaunchRoom(room.id);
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
      )}
    </div>
  );
}
