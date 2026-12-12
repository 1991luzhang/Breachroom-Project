import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Lock,
  RotateCcw,
  Shield,
  Trophy,
  Unlock,
} from 'lucide-react';
import { ROOMS } from '../data/levels';
import type { Difficulty, PlayerProgress } from '../types/game';
import { soundFX } from '../utils/sound';
import { computeSummaryStats } from '../utils/storage';
import { LeaderboardView } from './LeaderboardView';

interface Props {
  progress: PlayerProgress;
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
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800/80">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>

            <span className="text-slate-700" aria-hidden="true">·</span>

            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onSwitchToDynamic();
              }}
              className="inline-flex items-center gap-1 font-medium text-sky-400 hover:text-sky-300 transition-colors"
            >
              Switch to Dynamic Mode
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <h1 className="text-xl sm:text-2xl font-bold text-slate-100 tracking-tight">
            Guided Incident Containment Campaign
          </h1>
          <p className="text-xs text-slate-400">
            Campaign Mode · 10 Curated Cybersecurity Escape Rooms · Easy to Expert
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onLaunchRoom(highestUnlockedRoom);
            }}
            className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
        className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-900/50 border border-slate-800/80 rounded-xl px-4 py-3.5"
      >
        <div>
          <p className="text-[11px] text-slate-400">Rooms Completed</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-slate-100 tabular-nums mt-0.5">
            {stats.roomsCleared} / 10
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-400">Total Campaign Score</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-sky-400 tabular-nums mt-0.5">
            {stats.totalScore.toLocaleString()}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-400">Total Hints Used</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-slate-100 tabular-nums mt-0.5">
            {stats.hintsUsed}
          </p>
        </div>
        <div>
          <p className="text-[11px] text-slate-400">Campaign Completion</p>
          <p className="text-lg sm:text-xl font-bold font-mono text-emerald-400 tabular-nums mt-0.5">
            {completionPercent}%
          </p>
        </div>
      </section>

      <div className="flex items-center gap-1 border-b border-slate-800/80">
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            onChangeSubView('rooms');
          }}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
            subView === 'rooms'
              ? 'border-sky-400 text-sky-300'
              : 'border-transparent text-slate-400 hover:text-slate-100'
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
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 -mb-px transition-colors whitespace-nowrap shrink-0 ${
            subView === 'leaderboard'
              ? 'border-sky-400 text-sky-300'
              : 'border-transparent text-slate-400 hover:text-slate-100'
          }`}
        >
          <Trophy className="w-3.5 h-3.5" />
          Campaign Leaderboard
        </button>
      </div>

      {subView === 'leaderboard' ? (
        <LeaderboardView
          progress={progress}
          onUpdateCallsign={onUpdateCallsign}
          onRequestSignIn={onRequestSignIn}
        />
      ) : (
        <section className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900/80 border border-slate-800/90 rounded-lg w-fit">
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
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onTogglePracticeUnlockAll();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  practiceUnlockAll
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                    : 'bg-slate-900/80 border-slate-800 text-slate-300 hover:text-white'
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-900/80 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Run
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {visibleRooms.map((room) => {
              const record = progress.completedRooms[room.id];
              const unlocked = isRoomUnlocked(room.id);

              return (
                <div
                  key={room.id}
                  className={`p-4 sm:p-5 rounded-xl border transition-colors flex flex-col justify-between gap-3.5 ${
                    record
                      ? 'bg-slate-900/70 border-emerald-800/45'
                      : unlocked
                      ? 'bg-slate-900/70 border-slate-800/90 hover:border-slate-700'
                      : 'bg-slate-900/35 border-slate-800/60 opacity-75'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <div className="flex items-center gap-1.5 min-w-0 truncate">
                        <span className="font-mono font-semibold text-sky-400 shrink-0">
                          Room {String(room.id).padStart(2, '0')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">{room.difficulty}</span>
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
                      <h3 className="text-base sm:text-lg font-semibold text-slate-100 leading-snug">
                        {room.title}
                      </h3>
                      <p className="text-xs text-slate-400 mt-0.5">{room.subtitle}</p>
                    </div>

                    <p className="text-xs sm:text-sm text-slate-300 leading-relaxed line-clamp-2">
                      {room.briefing}
                    </p>
                  </div>

                  <div className="pt-3 border-t border-slate-800/70 flex items-center justify-between gap-3">
                    <div className="text-xs font-mono text-slate-400 tabular-nums truncate">
                      {record
                        ? `Best: ${record.bestScore.toLocaleString()} pts · ${room.threatIntel.mitreId}`
                        : `Base: ${room.basePoints.toLocaleString()} pts · ${room.threatIntel.mitreId}`}
                    </div>

                    <button
                      type="button"
                      disabled={!unlocked}
                      onClick={() => {
                        soundFX.click();
                        onLaunchRoom(room.id);
                      }}
                      className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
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
