import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, LogIn, RefreshCw, ShieldCheck, Trophy, Upload } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { LeaderboardEntry, PlayerProgress } from '../types/game';
import { soundFX } from '../utils/sound';
import {
  computeSummaryStats,
  fetchLeaderboardOverview,
  publishCallsignToLeaderboard,
} from '../utils/storage';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

interface Props {
  progress: PlayerProgress;
  onUpdateCallsign: (callsign: string) => void;
  onRequestSignIn: () => void;
}

export function LeaderboardView({ progress, onUpdateCallsign, onRequestSignIn }: Props) {
  const { user, getFreshToken } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [userRank, setUserRank] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [callsignInput, setCallsignInput] = useState(progress.callsign);

  const authEpochRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setCallsignInput(progress.callsign);
  }, [progress.callsign, user?.uid]);

  const verifiedRooms: PlayerProgress['completedRooms'] = {};
  let unrankedRoomsCount = 0;
  for (const [idStr, rec] of Object.entries(progress.completedRooms)) {
    if (rec?.verified === true) {
      verifiedRooms[Number(idStr)] = rec;
    } else if (rec) {
      unrankedRoomsCount += 1;
    }
  }
  const rankedStats = computeSummaryStats({
    ...progress,
    completedRooms: verifiedRooms,
  });

  const loadEntries = useCallback(async () => {
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    const epoch = authEpochRef.current;

    setLoading(true);
    setError(null);
    try {
      const token = user ? await getFreshToken() : null;
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      const overview = await fetchLeaderboardOverview(token, controller.signal);
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      setEntries(overview.entries);
      setUserRank(overview.userRank);
    } catch (err) {
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      setError(err instanceof Error ? err.message : 'Unable to fetch leaderboard.');
    } finally {
      if (!controller.signal.aborted && authEpochRef.current === epoch) {
        setLoading(false);
      }
    }
  }, [getFreshToken, user]);

  useEffect(() => {
    authEpochRef.current += 1;
    fetchAbortRef.current?.abort();
    setUserRank(null);
    setStatusMessage(null);
    setError(null);
    setSubmitting(false);
    void loadEntries();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [user?.uid, loadEntries]);

  const handleSubmitRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequestSignIn();
      return;
    }

    const trimmed = callsignInput.trim();
    if (!CALLSIGN_REGEX.test(trimmed)) {
      soundFX.error();
      setError('Callsign must be 2–24 characters using letters, numbers, spaces, "_", ".", or "-".');
      return;
    }

    const epochAtSubmit = authEpochRef.current;
    soundFX.click();
    onUpdateCallsign(trimmed);
    setSubmitting(true);
    setError(null);
    setStatusMessage(null);

    try {
      const token = await getFreshToken();
      if (authEpochRef.current !== epochAtSubmit) return;
      if (!token) {
        throw new Error('Sign in session expired. Please sign in again.');
      }
      const result = await publishCallsignToLeaderboard(trimmed, token);
      if (authEpochRef.current !== epochAtSubmit) return;
      setEntries(result.entries);
      setUserRank(result.rank);
      setStatusMessage(
        result.rank
          ? `Verified callsign published. Current Global Rank: #${result.rank}`
          : 'Verified callsign saved. Complete a campaign room while signed in to claim a global rank.'
      );
      soundFX.achievement();
    } catch (err) {
      if (authEpochRef.current !== epochAtSubmit) return;
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Failed to publish verified callsign.');
    } finally {
      if (authEpochRef.current === epochAtSubmit) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Official Verified Campaign Rankings</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-100">Campaign Leaderboard</h2>
          <p className="text-sm text-slate-400">
            Authenticated accounts compete across Breachroom&apos;s 10 sequential rooms—ranked server-side by verified rooms solved, total score, and fewest hints used.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            soundFX.click();
            void loadEntries();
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
        <div className="space-y-2 flex-1">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-slate-400">Rooms Solved</p>
              <p className="text-lg font-bold font-mono text-slate-100 tabular-nums">
                {rankedStats.roomsSolved} / 10
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Verified Score</p>
              <p className="text-lg font-bold font-mono text-sky-400 tabular-nums">
                {rankedStats.totalScore.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Hints Used</p>
              <p className="text-lg font-bold font-mono text-slate-100 tabular-nums">
                {rankedStats.hintsUsed}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-400">Your Global Rank</p>
              <p className="text-lg font-bold font-mono text-emerald-400 tabular-nums">
                {userRank !== null ? `#${userRank}` : 'Unranked'}
              </p>
            </div>
          </div>
          {unrankedRoomsCount > 0 && (
            <p className="text-xs text-slate-400">
              {unrankedRoomsCount} local unverified completion{unrankedRoomsCount > 1 ? 's are' : ' is'} excluded from official rankings. Complete Campaign rooms while signed in with a verified account to record official scores.
            </p>
          )}
        </div>

        {user ? (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            <input
              type="text"
              value={callsignInput}
              onChange={(e) => setCallsignInput(e.target.value)}
              maxLength={24}
              placeholder="Verified callsign..."
              className="px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              {submitting ? 'Publishing...' : 'Publish Verified Callsign'}
            </button>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <span className="text-xs text-slate-400">
              Authenticated accounts are required for official leaderboard participation.
            </span>
            <button
              type="button"
              onClick={onRequestSignIn}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-4 h-4" />
              Sign In to Compete
            </button>
          </div>
        )}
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
            <p className="text-sm font-medium text-slate-200">No verified runs published yet</p>
            <p className="text-xs text-slate-400">
              Sign in, complete Campaign rooms, and publish your analyst callsign above to claim Rank #1 on the official Campaign Leaderboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-950/70 text-xs text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-medium">Rank</th>
                  <th className="py-3 px-4 font-medium">Callsign</th>
                  <th className="py-3 px-4 font-medium">Solved</th>
                  <th className="py-3 px-4 font-medium">Score</th>
                  <th className="py-3 px-4 font-medium">Hints</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {entries.map((entry, idx) => {
                  const rowKey = entry.uid || entry.playerId || `${entry.callsign}-${idx}`;
                  const isYou = Boolean(user?.uid && entry.uid === user.uid);
                  return (
                    <tr key={rowKey} className={isYou ? 'bg-sky-950/30' : 'hover:bg-slate-800/30'}>
                      <td className="py-3 px-4 font-mono text-slate-300 tabular-nums">#{idx + 1}</td>
                      <td className="py-3 px-4 font-medium text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{entry.callsign}</span>
                          {entry.verified && (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                              aria-label="Verified score"
                            />
                          )}
                          {isYou && <span className="text-xs text-sky-400">(You)</span>}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-200 tabular-nums">
                        {entry.roomsCleared} / 10
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-sky-300 tabular-nums">
                        {entry.score.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-400 tabular-nums">
                        {entry.hintsUsed}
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
