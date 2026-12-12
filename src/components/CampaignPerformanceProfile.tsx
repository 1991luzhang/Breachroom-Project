import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, Copy, LogIn, ShieldCheck, Trophy } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { ROOMS } from '../data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../types/game';
import { isFirstAttemptRoomSolve, isSolvedRoomCompletion } from '../utils/achievements';
import { soundFX } from '../utils/sound';
import { computeSummaryStats, fetchLeaderboardOverview } from '../utils/storage';

export interface ShareableDomainPerformanceItem {
  roomId: number;
  roomTitle: string;
  domain: string;
  difficulty: string;
  status: 'solved' | 'unsuccessful' | 'pending';
  score: number;
  evaluatedAttempts: number | null;
  firstAttemptSuccess: boolean;
  hintsUsed: number | null;
  verified: boolean;
}

export interface ShareableCampaignProfileSummary {
  callsign: string | null;
  totalScore: number;
  globalRank: number | null;
  totalRankedPlayers: number;
  roomsCompleted: number;
  totalCampaignRooms: number;
  roomsSolved: number;
  unsuccessfulRooms: number;
  firstAttemptSuccessRate: number | null;
  firstAttemptSolves: number;
  hintsUsed: number;
  campaignCompletedAt: string | null;
  verifiedStatus: 'verified' | 'partial' | 'unverified';
  domains: ShareableDomainPerformanceItem[];
}

export function buildShareableCampaignProfileSummary(params: {
  progress: PlayerProgress;
  globalRank: number | null;
  totalRankedPlayers: number;
  isAuthenticatedVerifiedUser: boolean;
}): ShareableCampaignProfileSummary {
  const { progress, globalRank, totalRankedPlayers, isAuthenticatedVerifiedUser } = params;
  const stats = computeSummaryStats(progress);

  const domains: ShareableDomainPerformanceItem[] = ROOMS.map((room) => {
    const rec: RoomCompletionRecord | undefined = progress.completedRooms[room.id];
    if (!rec) {
      return {
        roomId: room.id,
        roomTitle: room.title,
        domain: room.domain,
        difficulty: room.difficulty,
        status: 'pending',
        score: 0,
        evaluatedAttempts: null,
        firstAttemptSuccess: false,
        hintsUsed: null,
        verified: false,
      };
    }
    const solved = isSolvedRoomCompletion(rec);
    const firstTry = isFirstAttemptRoomSolve(rec);
    return {
      roomId: room.id,
      roomTitle: room.title,
      domain: room.domain,
      difficulty: room.difficulty,
      status: solved ? 'solved' : 'unsuccessful',
      score: solved ? rec.bestScore : 0,
      evaluatedAttempts:
        typeof rec.evaluatedAttempts === 'number'
          ? rec.evaluatedAttempts
          : solved
          ? firstTry
            ? 1
            : Math.min(3, Math.max(1, rec.attempts))
          : 3,
      firstAttemptSuccess: firstTry,
      hintsUsed: rec.hintsUsed,
      verified: rec.verified === true,
    };
  });

  const verifiedStatus: 'verified' | 'partial' | 'unverified' =
    isAuthenticatedVerifiedUser && stats.roomsCompleted > 0 && stats.allCompletedVerified
      ? 'verified'
      : stats.verifiedRoomsCount > 0
      ? 'partial'
      : 'unverified';

  return {
    callsign: progress.callsign.trim() || null,
    totalScore: stats.totalScore,
    globalRank,
    totalRankedPlayers,
    roomsCompleted: stats.roomsCompleted,
    totalCampaignRooms: ROOMS.length,
    roomsSolved: stats.roomsSolved,
    unsuccessfulRooms: stats.unsuccessfulRooms,
    firstAttemptSuccessRate: stats.firstAttemptSuccessRate,
    firstAttemptSolves: stats.firstAttemptSolves,
    hintsUsed: stats.hintsUsed,
    campaignCompletedAt: stats.campaignCompletedAt,
    verifiedStatus,
    domains,
  };
}

function formatCompletionDate(iso: string | null, roomsCompleted: number): string {
  if (!iso) {
    return roomsCompleted === 0
      ? 'Not started'
      : `In progress (${roomsCompleted} of 10 completed)`;
  }
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return 'Completed';
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(new Date(ts));
}

function formatPlainTextShareSummary(summary: ShareableCampaignProfileSummary): string {
  const rankLine = summary.globalRank
    ? `#${summary.globalRank}${summary.totalRankedPlayers > 0 ? ` of ${summary.totalRankedPlayers}` : ''}`
    : 'Unranked';
  const rateLine =
    summary.firstAttemptSuccessRate !== null ? `${summary.firstAttemptSuccessRate}%` : 'N/A';
  const statusLine =
    summary.verifiedStatus === 'verified'
      ? 'Server-Verified Campaign Record'
      : summary.verifiedStatus === 'partial'
      ? 'Partially Verified Record'
      : 'Local Unverified Session';
  const completedLine = formatCompletionDate(summary.campaignCompletedAt, summary.roomsCompleted);

  const lines = [
    `Breachroom Campaign Performance Profile${summary.callsign ? ` — ${summary.callsign}` : ''}`,
    `Total Score: ${summary.totalScore.toLocaleString()} pts · Global Rank: ${rankLine}`,
    `Rooms Completed: ${summary.roomsCompleted}/${summary.totalCampaignRooms} (Solved: ${summary.roomsSolved} · Unsuccessful: ${summary.unsuccessfulRooms})`,
    `First-Attempt Success Rate: ${rateLine} · Hints Used: ${summary.hintsUsed}`,
    `Campaign Completion: ${completedLine} · Status: ${statusLine}`,
  ];
  return lines.join('\n');
}

interface Props {
  progress: PlayerProgress;
  initialGlobalRank?: number | null;
  initialTotalRankedPlayers?: number;
  onOpenLeaderboard: () => void;
  onLaunchRoom: (roomId: number) => void;
  onRequestSignIn: () => void;
}

export function CampaignPerformanceProfile({
  progress,
  initialGlobalRank = null,
  initialTotalRankedPlayers = 0,
  onOpenLeaderboard,
  onLaunchRoom,
  onRequestSignIn,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const [globalRank, setGlobalRank] = useState<number | null>(initialGlobalRank);
  const [totalRankedPlayers, setTotalRankedPlayers] = useState<number>(initialTotalRankedPlayers);
  const [loadingRank, setLoadingRank] = useState(false);
  const [copied, setCopied] = useState(false);

  const isAuthenticatedVerifiedUser = Boolean(user && user.emailVerified);

  useEffect(() => {
    setGlobalRank(initialGlobalRank);
    if (initialTotalRankedPlayers > 0) {
      setTotalRankedPlayers(initialTotalRankedPlayers);
    }
  }, [initialGlobalRank, initialTotalRankedPlayers]);

  useEffect(() => {
    let cancelled = false;
    const loadRank = async () => {
      setLoadingRank(true);
      try {
        const token = user ? await getFreshToken() : null;
        const overview = await fetchLeaderboardOverview(token);
        if (cancelled) return;
        setGlobalRank(overview.userRank);
        setTotalRankedPlayers(overview.totalRankedPlayers);
      } catch {
        // Preserve existing rank snapshot if network request fails
      } finally {
        if (!cancelled) {
          setLoadingRank(false);
        }
      }
    };
    void loadRank();
    return () => {
      cancelled = true;
    };
  }, [user?.uid, progress.callsign, Object.keys(progress.completedRooms).length, getFreshToken]);

  const profileSummary = useMemo(
    () =>
      buildShareableCampaignProfileSummary({
        progress,
        globalRank,
        totalRankedPlayers,
        isAuthenticatedVerifiedUser,
      }),
    [progress, globalRank, totalRankedPlayers, isAuthenticatedVerifiedUser]
  );

  const handleCopySummary = async () => {
    soundFX.click();
    try {
      await navigator.clipboard?.writeText(formatPlainTextShareSummary(profileSummary));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted contexts
    }
  };

  const verifiedStatusLabel =
    profileSummary.verifiedStatus === 'verified'
      ? 'Server-Verified Campaign Record'
      : profileSummary.verifiedStatus === 'partial'
      ? 'Partially Verified (Includes Local Unverified Rooms)'
      : isAuthenticatedVerifiedUser
      ? 'Signed In · Complete Room 01 to Record Verified Results'
      : 'Local Unverified Session · Sign In for Official Verification';

  const globalRankDisplay = (() => {
    if (loadingRank && globalRank === null) return 'Checking...';
    if (globalRank !== null) {
      return totalRankedPlayers > 0 ? `#${globalRank} of ${totalRankedPlayers}` : `#${globalRank}`;
    }
    if (!isAuthenticatedVerifiedUser) return 'Sign in required';
    if (!progress.callsign.trim()) return 'Publish callsign';
    if (profileSummary.roomsCompleted === 0) return 'Unranked';
    return 'Publish on Leaderboard';
  })();

  return (
    <section aria-label="Campaign Performance Profile" className="space-y-5">
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5 font-medium text-sky-400">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Campaign Performance Profile</span>
              </span>
              {profileSummary.callsign && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-200">{profileSummary.callsign}</span>
                </>
              )}
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-100 tracking-tight">
              Competitive Campaign Record
            </h2>
            <p className="text-xs sm:text-sm text-slate-400">
              Summary of standardized Campaign Mode outcomes across Breachroom&apos;s 10 sequential incident rooms.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopySummary()}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Summary Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-sky-400" />
                  <span>Copy Profile Summary</span>
                </>
              )}
            </button>

            {!isAuthenticatedVerifiedUser ? (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onRequestSignIn();
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign In to Verify</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  onOpenLeaderboard();
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trophy className="w-3.5 h-3.5" />
                <span>{globalRank !== null ? 'View Leaderboard' : 'Publish Callsign'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Core 9 Quantitative & Verification Metrics */}
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-6 gap-y-4">
          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Total Campaign Score</dt>
            <dd className="text-xl font-bold font-mono text-sky-400 tabular-nums">
              {profileSummary.totalScore.toLocaleString()}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Global Leaderboard Rank</dt>
            <dd className="text-base sm:text-lg font-bold font-mono text-slate-100 tabular-nums">
              {globalRankDisplay}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Rooms Completed</dt>
            <dd className="text-xl font-bold font-mono text-slate-100 tabular-nums">
              {profileSummary.roomsCompleted} / {profileSummary.totalCampaignRooms}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Rooms Successfully Solved</dt>
            <dd className="text-xl font-bold font-mono text-emerald-400 tabular-nums">
              {profileSummary.roomsSolved}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Unsuccessful Rooms</dt>
            <dd className="text-xl font-bold font-mono text-slate-200 tabular-nums">
              {profileSummary.unsuccessfulRooms}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">First-Attempt Success Rate</dt>
            <dd className="text-xl font-bold font-mono text-slate-100 tabular-nums">
              {profileSummary.firstAttemptSuccessRate !== null
                ? `${profileSummary.firstAttemptSuccessRate}%`
                : '—'}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Hints Used</dt>
            <dd className="text-xl font-bold font-mono text-slate-100 tabular-nums">
              {profileSummary.hintsUsed}
            </dd>
          </div>

          <div className="space-y-0.5">
            <dt className="text-xs text-slate-400">Campaign Completion Date</dt>
            <dd className="text-sm font-semibold font-mono text-slate-100 tabular-nums pt-0.5">
              {formatCompletionDate(
                profileSummary.campaignCompletedAt,
                profileSummary.roomsCompleted
              )}
            </dd>
          </div>

          <div className="col-span-2 space-y-0.5">
            <dt className="text-xs text-slate-400">Verified Result Status</dt>
            <dd
              className={`text-sm font-semibold pt-0.5 ${
                profileSummary.verifiedStatus === 'verified'
                  ? 'text-emerald-300'
                  : profileSummary.verifiedStatus === 'partial'
                  ? 'text-amber-300'
                  : 'text-slate-300'
              }`}
            >
              {verifiedStatusLabel}
            </dd>
          </div>
        </dl>
      </div>

      {/* Item 8: Performance by Cybersecurity Domain */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Performance by Cybersecurity Domain
            </h3>
            <p className="text-xs text-slate-400">
              Finalized competitive results across all 10 standardized campaign domains.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {profileSummary.firstAttemptSolves} first-attempt solve
            {profileSummary.firstAttemptSolves === 1 ? '' : 's'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-slate-950/70 text-xs text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Room</th>
                <th className="py-2.5 px-4 font-medium">Cybersecurity Domain</th>
                <th className="py-2.5 px-4 font-medium">Difficulty</th>
                <th className="py-2.5 px-4 font-medium">Outcome</th>
                <th className="py-2.5 px-4 font-medium text-right">Attempts</th>
                <th className="py-2.5 px-4 font-medium text-right">Hints</th>
                <th className="py-2.5 px-4 font-medium text-right">Score</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {profileSummary.domains.map((row) => {
                const prevCompleted =
                  row.roomId === 1 ||
                  profileSummary.domains[row.roomId - 2]?.status !== 'pending';
                const canOpen = row.status !== 'pending' || prevCompleted;

                return (
                  <tr key={row.roomId} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-sky-400 tabular-nums whitespace-nowrap">
                      {String(row.roomId).padStart(2, '0')}
                    </td>
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-slate-100">{row.domain}</p>
                      <p className="text-xs text-slate-400">{row.roomTitle}</p>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300 whitespace-nowrap">
                      {row.difficulty}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      {row.status === 'solved' ? (
                        <span className="text-emerald-400 font-medium">
                          Solved{row.firstAttemptSuccess ? ' · 1st Attempt' : ''}
                          {row.verified ? ' · Verified' : ''}
                        </span>
                      ) : row.status === 'unsuccessful' ? (
                        <span className="text-amber-300 font-medium">
                          Unsuccessful{row.verified ? ' · Verified' : ''}
                        </span>
                      ) : (
                        <span className="text-slate-500">Pending</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300 tabular-nums text-right whitespace-nowrap">
                      {row.evaluatedAttempts !== null ? `${row.evaluatedAttempts} / 3` : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-300 tabular-nums text-right whitespace-nowrap">
                      {row.hintsUsed !== null ? `${row.hintsUsed} / 3` : '—'}
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-100 tabular-nums text-right whitespace-nowrap">
                      {row.status === 'pending' ? '—' : `${row.score.toLocaleString()} pts`}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      {canOpen ? (
                        <button
                          type="button"
                          onClick={() => {
                            soundFX.click();
                            onLaunchRoom(row.roomId);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap"
                        >
                          <span>{row.status === 'pending' ? 'Enter' : 'Replay'}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      ) : (
                        <span className="text-xs text-slate-600">Locked</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
