import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  LogIn,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { LeaderboardEntry, PlayerProgress } from '../types/game';
import { soundFX } from '../utils/sound';
import {
  computeSummaryStats,
  fetchLeaderboardOverview,
  publishCallsignToLeaderboard,
  withdrawFromLeaderboard,
} from '../utils/storage';

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

interface Props {
  progress: PlayerProgress;
  onUpdateCallsign: (callsign: string) => void;
  onLeaderboardPrivacyChange?: (leaderboardHidden: boolean, callsign?: string) => void;
  onRequestSignIn: () => void;
}

export function LeaderboardView({
  progress,
  onUpdateCallsign,
  onLeaderboardPrivacyChange,
  onRequestSignIn,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [userRank, setUserRank] = useState<number | null>(null);
  const [isWithdrawn, setIsWithdrawn] = useState<boolean>(Boolean(progress.leaderboardHidden));
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [callsignInput, setCallsignInput] = useState(progress.callsign);

  const authEpochRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;
  const onLeaderboardPrivacyChangeRef = useRef(onLeaderboardPrivacyChange);
  onLeaderboardPrivacyChangeRef.current = onLeaderboardPrivacyChange;
  const leaderboardHiddenRef = useRef(Boolean(progress.leaderboardHidden));
  leaderboardHiddenRef.current = Boolean(progress.leaderboardHidden);

  useEffect(() => {
    setCallsignInput(progress.callsign);
  }, [progress.callsign, user?.uid]);

  useEffect(() => {
    if (progress.leaderboardHidden !== undefined) {
      setIsWithdrawn(Boolean(progress.leaderboardHidden));
    }
  }, [progress.leaderboardHidden]);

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
      const token = user ? await getFreshTokenRef.current() : null;
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      const overview = await fetchLeaderboardOverview(token, controller.signal);
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      setEntries(overview.entries);
      setUserRank(overview.userRank);
      if (user && overview.userWithdrawn !== undefined) {
        setIsWithdrawn(overview.userWithdrawn);
        if (overview.userWithdrawn !== leaderboardHiddenRef.current) {
          onLeaderboardPrivacyChangeRef.current?.(overview.userWithdrawn);
        }
      }
    } catch (err) {
      if (controller.signal.aborted || authEpochRef.current !== epoch) return;
      setError(err instanceof Error ? err.message : 'Unable to fetch leaderboard.');
    } finally {
      if (!controller.signal.aborted && authEpochRef.current === epoch) {
        setLoading(false);
      }
    }
  }, [user?.uid]);

  useEffect(() => {
    authEpochRef.current += 1;
    fetchAbortRef.current?.abort();
    setUserRank(null);
    setIsWithdrawn(leaderboardHiddenRef.current);
    setConfirmRemoveOpen(false);
    setWithdrawing(false);
    setStatusMessage(null);
    setError(null);
    setSubmitting(false);
    void loadEntries();
    return () => {
      fetchAbortRef.current?.abort();
    };
  }, [user?.uid, loadEntries]);

  useEffect(() => {
    if (!confirmRemoveOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !withdrawing) {
        setConfirmRemoveOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmRemoveOpen, withdrawing]);

  const userRowInEntries = Boolean(user?.uid && entries.some((entry) => entry.uid === user.uid));
  const isOnLeaderboard = Boolean(user?.uid && !isWithdrawn && (userRowInEntries || userRank !== null));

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
      setIsWithdrawn(false);
      onLeaderboardPrivacyChange?.(false, result.progress?.callsign || trimmed);
      setStatusMessage(
        result.rank
          ? `Verified score published. Current Global Rank: #${result.rank}`
          : 'Verified callsign saved. Complete a campaign room while signed in to claim a global rank.'
      );
      soundFX.achievement();
    } catch (err) {
      if (authEpochRef.current !== epochAtSubmit) return;
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Failed to publish score to leaderboard.');
    } finally {
      if (authEpochRef.current === epochAtSubmit) {
        setSubmitting(false);
      }
    }
  };

  const handleConfirmWithdraw = async () => {
    if (!user || withdrawing) return;
    const epochAtConfirm = authEpochRef.current;
    soundFX.click();
    setWithdrawing(true);
    setError(null);
    setStatusMessage(null);

    try {
      const token = await getFreshToken();
      if (authEpochRef.current !== epochAtConfirm) return;
      if (!token) {
        throw new Error('Sign in session expired. Please sign in again.');
      }
      const result = await withdrawFromLeaderboard(token);
      if (authEpochRef.current !== epochAtConfirm) return;
      setEntries(result.entries);
      setUserRank(null);
      setIsWithdrawn(true);
      setConfirmRemoveOpen(false);
      onLeaderboardPrivacyChange?.(true, result.progress?.callsign);
      setStatusMessage(
        'Your score has been removed from the global leaderboard. Your campaign progress, completed rooms, and earned scores remain preserved.'
      );
    } catch (err) {
      if (authEpochRef.current !== epochAtConfirm) return;
      soundFX.error();
      setError(err instanceof Error ? err.message : 'Failed to remove score from leaderboard.');
    } finally {
      if (authEpochRef.current === epochAtConfirm) {
        setWithdrawing(false);
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Official Verified Campaign Rankings</span>
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-100">Campaign Leaderboard</h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Authenticated accounts compete across Breachroom&apos;s 10 sequential rooms—ranked server-side by verified rooms solved, total score, and fewest hints used.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            soundFX.click();
            void loadEntries();
          }}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Rankings
        </button>
      </div>

      <form
        onSubmit={handleSubmitRun}
        className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4 shadow-xs dark:shadow-none"
      >
        <div className="space-y-2 flex-1">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Rooms Solved</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {rankedStats.roomsSolved} / 10
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Verified Score</p>
              <p className="text-lg font-bold font-mono text-sky-700 dark:text-sky-400 tabular-nums">
                {rankedStats.totalScore.toLocaleString()}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Hints Used</p>
              <p className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                {rankedStats.hintsUsed}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your Global Rank</p>
              <p className="text-lg font-bold font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                {isWithdrawn ? 'Hidden' : userRank !== null ? `#${userRank}` : 'Unranked'}
              </p>
            </div>
          </div>
          {unrankedRoomsCount > 0 && (
            <p className="text-xs text-slate-600 dark:text-slate-400">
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
              aria-label="Verified callsign"
              placeholder="Verified callsign..."
              className="px-3.5 py-2.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={submitting || withdrawing}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              {submitting
                ? 'Publishing...'
                : isOnLeaderboard
                  ? 'Update Callsign'
                  : 'Publish My Score'}
            </button>
            {isOnLeaderboard && !userRowInEntries && (
              <button
                type="button"
                disabled={withdrawing}
                onClick={() => {
                  soundFX.click();
                  setConfirmRemoveOpen(true);
                }}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold bg-rose-50 dark:bg-slate-900 hover:bg-rose-100 dark:hover:bg-rose-950/60 border border-rose-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-700/70 text-rose-700 dark:text-rose-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-4 h-4" />
                Remove My Score
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
            <span className="text-xs text-slate-600 dark:text-slate-400">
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

      {user && isWithdrawn && (
        <div
          role="region"
          aria-label="Leaderboard privacy status"
          className="flex items-start gap-3 p-4 rounded-xl border bg-amber-50/70 dark:bg-slate-900/70 border-amber-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 text-sm"
        >
          <EyeOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Your score is currently removed from the global leaderboard
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Your campaign progress, completed rooms, and earned scores remain saved privately and will not be automatically republished. Select <span className="text-slate-900 dark:text-slate-200 font-medium">Publish My Score</span> whenever you want to rejoin the leaderboard.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-200 text-sm">
          <Trophy className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs dark:shadow-none">
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-600 dark:text-slate-400">Loading global rankings...</div>
        ) : entries.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Trophy className="w-8 h-8 text-slate-400 dark:text-slate-600 mx-auto" />
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">No verified runs published yet</p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Sign in, complete Campaign rooms, and publish your analyst score above to claim Rank #1 on the official Campaign Leaderboard.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 dark:bg-slate-950/70 text-xs text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4 font-medium">Rank</th>
                  <th className="py-3 px-4 font-medium">Callsign</th>
                  <th className="py-3 px-4 font-medium">Solved</th>
                  <th className="py-3 px-4 font-medium">Score</th>
                  <th className="py-3 px-4 font-medium">Hints</th>
                  {userRowInEntries && (
                    <th className="py-3 px-4 font-medium text-right">Privacy</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {entries.map((entry, idx) => {
                  const rowKey = entry.uid || entry.playerId || `${entry.callsign}-${idx}`;
                  const isYou = Boolean(user?.uid && entry.uid === user.uid);
                  return (
                    <tr
                      key={rowKey}
                      className={
                        isYou
                          ? 'bg-sky-50/80 dark:bg-sky-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                      }
                    >
                      <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 tabular-nums">#{idx + 1}</td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{entry.callsign}</span>
                          {entry.verified && (
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                              aria-label="Verified score"
                            />
                          )}
                          {isYou && <span className="text-xs text-sky-700 dark:text-sky-400">(You)</span>}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                        {entry.roomsCleared} / 10
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                        {entry.score.toLocaleString()}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        {entry.hintsUsed}
                      </td>
                      {userRowInEntries && (
                        <td className="py-3 px-4 text-right">
                          {isYou && (
                            <button
                              type="button"
                              disabled={withdrawing}
                              onClick={() => {
                                soundFX.click();
                                setConfirmRemoveOpen(true);
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-rose-50 dark:bg-slate-900 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-700/70 text-rose-700 dark:text-rose-300 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Remove My Score
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {confirmRemoveOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 dark:bg-slate-950/80 backdrop-blur-sm"
          role="presentation"
          onClick={() => {
            if (!withdrawing) setConfirmRemoveOpen(false);
          }}
        >
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="remove-score-dialog-title"
            aria-describedby="remove-score-dialog-desc"
            className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5 text-rose-600 dark:text-rose-400" />
              </div>
              <div className="space-y-1.5">
                <h3 id="remove-score-dialog-title" className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  Remove Leaderboard Score
                </h3>
                <p
                  id="remove-score-dialog-desc"
                  className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed"
                >
                  Remove your score from the global leaderboard? Your campaign progress, completed rooms, and earned scores will be preserved. You can publish your score again at any time.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={withdrawing}
                onClick={() => {
                  soundFX.click();
                  setConfirmRemoveOpen(false);
                }}
                className="px-4 py-2 text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 text-slate-800 dark:text-slate-200 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={withdrawing}
                onClick={() => void handleConfirmWithdraw()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white rounded-lg transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                {withdrawing ? 'Removing...' : 'Remove Score'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
