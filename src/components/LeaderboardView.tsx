import { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, Trophy, Upload } from 'lucide-react';
import type { LeaderboardEntry, PlayerProgress } from '../types/game';
import { soundFX } from '../utils/sound';
import { computeSummaryStats, fetchLeaderboard, submitLeaderboardScore } from '../utils/storage';

interface Props {
  progress: PlayerProgress;
  onUpdateCallsign: (callsign: string) => void;
}

export function LeaderboardView({ progress, onUpdateCallsign }: Props) {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [callsignInput, setCallsignInput] = useState(progress.callsign);

  const stats = computeSummaryStats(progress);

  const loadEntries = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchLeaderboard();
      setEntries(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch leaderboard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEntries();
  }, []);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  const handleSubmitRun = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = callsignInput.trim();
    if (trimmed.length < 2 || trimmed.length > 24) {
      soundFX.error();
      setError('Enter a callsign between 2 and 24 characters to publish your score.');
      return;
    }

    soundFX.click();
    onUpdateCallsign(trimmed);
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);

    try {
      const result = await submitLeaderboardScore({ ...progress, callsign: trimmed });
      setEntries(result.entries);
      setStatusMessage(`Score published. Current Global Rank: #${result.rank}`);
      soundFX.achievement();
    } catch (err) {
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Failed to publish score.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-bold text-slate-100">Global Leaderboard</h1>
          <p className="text-sm text-slate-400">
            Rankings are sorted by rooms cleared, cumulative score, and fastest total escape time.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            soundFX.click();
            loadEntries();
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Rankings
        </button>
      </div>

      <form
        onSubmit={handleSubmitRun}
        className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4"
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 flex-1">
          <div>
            <p className="text-xs text-slate-400">Your Rooms</p>
            <p className="text-lg font-bold font-mono text-slate-100 tabular-nums">{stats.roomsCleared} / 10</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Total Score</p>
            <p className="text-lg font-bold font-mono text-sky-400 tabular-nums">{stats.totalScore.toLocaleString()}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Elapsed Time</p>
            <p className="text-lg font-bold font-mono text-slate-100 tabular-nums">{formatTime(stats.totalTimeSeconds)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-400">Achievements</p>
            <p className="text-lg font-bold font-mono text-slate-100 tabular-nums">{stats.achievementsUnlocked} / 12</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <input
            type="text"
            value={callsignInput}
            onChange={(e) => setCallsignInput(e.target.value)}
            maxLength={24}
            placeholder="Analyst callsign..."
            className="px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
          />
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            {submitting ? 'Publishing...' : 'Publish Score'}
          </button>
        </div>
      </form>

      {error && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-emerald-950/30 border-emerald-800/70 text-emerald-200 text-sm">
          <Trophy className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-400">Loading global rankings...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trophy className="w-8 h-8 text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-200">No runs published yet</p>
            <p className="text-xs text-slate-400">
              Clear any room and publish your analyst callsign above to claim Rank #1 on the global board.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/70 text-xs text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-medium">Rank</th>
                  <th className="py-3 px-4 font-medium">Callsign</th>
                  <th className="py-3 px-4 font-medium">Rooms</th>
                  <th className="py-3 px-4 font-medium">Score</th>
                  <th className="py-3 px-4 font-medium">Time</th>
                  <th className="py-3 px-4 font-medium">Hints</th>
                  <th className="py-3 px-4 font-medium">Badges</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {entries.map((entry, idx) => {
                  const isYou = entry.playerId === progress.playerId;
                  return (
                    <tr key={entry.playerId} className={isYou ? 'bg-sky-950/30' : 'hover:bg-slate-800/30'}>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">#{idx + 1}</td>
                      <td className="py-3 px-4 font-medium text-slate-100">
                        {entry.callsign}
                        {isYou && <span className="ml-2 text-xs text-sky-400">(You)</span>}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 tabular-nums">{entry.roomsCleared} / 10</td>
                      <td className="py-3 px-4 font-mono font-semibold text-sky-300 tabular-nums">
                        {entry.score.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                        {formatTime(entry.totalTimeSeconds)}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-400 tabular-nums">{entry.hintsUsed}</td>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">
                        {entry.achievementsUnlocked} / 12
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
