import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CheckCircle2,
  Lightbulb,
  Radar,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { PuzzleSolvePayload, RoomDefinition, TutorQuotaSummary } from '../types/game';
import { fetchAccountEntitlements } from '../utils/dynamicChallenges';
import { soundFX } from '../utils/sound';
import {
  CampaignApiError,
  recordServerCampaignMistake,
  recordServerRoomCompletion,
  revealServerCampaignHint,
  type ServerVerifiedCompletionResponse,
  startServerCampaignSession,
} from '../utils/storage';
import { buildCampaignTutorThreadKey } from '../utils/tutorStorage';
import { AskGeminiPanel } from './AskGeminiPanel';
import { Room01Phishing } from './puzzles/Room01Phishing';
import { Room02Hashing } from './puzzles/Room02Hashing';
import { Room03Firewall } from './puzzles/Room03Firewall';
import { Room04PacketForensics } from './puzzles/Room04PacketForensics';
import { Room05SqlInjection } from './puzzles/Room05SqlInjection';
import { Room06DnsTls } from './puzzles/Room06DnsTls';
import { Room07JwtMfa } from './puzzles/Room07JwtMfa';
import { Room08Ransomware } from './puzzles/Room08Ransomware';
import { Room09CloudSsrf } from './puzzles/Room09CloudSsrf';
import { Room10SupplyChain } from './puzzles/Room10SupplyChain';

interface Props {
  room: RoomDefinition;
  callsign?: string;
  muted: boolean;
  onToggleMute: () => void;
  onBack: () => void;
  onReadIntel: (intelId: string) => void;
  onCompleteRoom: (result: {
    roomId: number;
    score: number;
    elapsedSeconds?: number;
    hintsUsed: number;
    mistakes: number;
    firstTryBonus?: boolean;
    serverVerified?: ServerVerifiedCompletionResponse;
  }) => string[];
  onGoNextRoom: (nextRoomId: number) => void;
  onOpenLeaderboard: () => void;
  isRoomCompletedPreviously?: boolean;
  onRequestSignIn?: () => void;
}

export function RoomWorkspace({
  room,
  callsign,
  muted,
  onToggleMute,
  onBack,
  onReadIntel,
  onCompleteRoom,
  onGoNextRoom,
  onOpenLeaderboard,
  isRoomCompletedPreviously = false,
  onRequestSignIn,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;

  const [hintsRevealed, setHintsRevealed] = useState(0);
  const [showIntel, setShowIntel] = useState(false);
  const [showTutor, setShowTutor] = useState(false);
  const [resetSeed, setResetSeed] = useState(0);
  const [campaignSessionId, setCampaignSessionId] = useState<string | null>(null);
  const [unrankedPractice, setUnrankedPractice] = useState(false);
  const [verifiedSolution, setVerifiedSolution] = useState<Record<string, unknown> | null>(null);
  const [tutorQuota, setTutorQuota] = useState<TutorQuotaSummary | null>(null);
  const verifiedResultRef = useRef<{
    roomId: number;
    data: ServerVerifiedCompletionResponse;
  } | null>(null);
  const [solvedSummary, setSolvedSummary] = useState<{
    score: number;
    hintsUsed: number;
    verified: boolean;
    isReplay: boolean;
    newAchievements: string[];
  } | null>(null);

  useEffect(() => {
    setHintsRevealed(0);
    setShowIntel(false);
    setSolvedSummary(null);
    setVerifiedSolution(null);
    setCampaignSessionId(null);
    setUnrankedPractice(false);
    verifiedResultRef.current = null;

    if (!user) return;
    let cancelled = false;
    const initSession = async () => {
      try {
        const token = await getFreshTokenRef.current();
        if (!token || cancelled) return;
        const started = await startServerCampaignSession(room.id, token);
        if (cancelled) return;
        if (started.locked) {
          setUnrankedPractice(true);
        } else if (started.sessionId) {
          setCampaignSessionId(started.sessionId);
        }
      } catch {
        // Keep local play uninterrupted if server session initialization fails
      }
    };
    void initSession();
    return () => {
      cancelled = true;
    };
  }, [room.id, resetSeed, user?.uid]);

  useEffect(() => {
    let cancelled = false;
    void getFreshTokenRef.current()
      .then((token) => fetchAccountEntitlements(token))
      .then((ent) => {
        if (!cancelled && ent.tutorQuota) {
          setTutorQuota(ent.tutorQuota);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [user?.uid]);

  const handleRevealHint = () => {
    if (hintsRevealed >= 3) return;
    soundFX.hint();
    setHintsRevealed((h) => h + 1);

    if (user && campaignSessionId) {
      void getFreshToken().then((token) => {
        if (token) {
          return revealServerCampaignHint(campaignSessionId, token);
        }
      }).catch(() => {});
    }
  };

  const handleServerMistake = () => {
    if (user && campaignSessionId) {
      void getFreshToken().then((token) => {
        if (token) {
          return recordServerCampaignMistake(campaignSessionId, token);
        }
      }).catch(() => {});
    }
  };

  const handleVerifySolution = async (
    solution: Record<string, unknown>,
    payload: PuzzleSolvePayload
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!user || !campaignSessionId) {
      setVerifiedSolution(solution);
      return { ok: true };
    }
    try {
      const token = await getFreshTokenRef.current();
      if (!token) {
        return { ok: false, error: 'Authentication session expired. Sign in again to record your ranked completion.' };
      }

      const submitWithSession = (sid: string) =>
        recordServerRoomCompletion(
          {
            roomId: room.id,
            sessionId: sid,
            solution,
            callsign,
          },
          token
        );

      let res: ServerVerifiedCompletionResponse;
      try {
        res = await submitWithSession(campaignSessionId);
      } catch (err) {
        if (err instanceof CampaignApiError && err.status === 410) {
          // Transparently refresh an expired security session without losing player progress
          const refreshed = await startServerCampaignSession(room.id, token);
          if (refreshed.locked || !refreshed.sessionId) {
            setVerifiedSolution(solution);
            return { ok: true };
          }
          const freshId = refreshed.sessionId;
          setCampaignSessionId(freshId);
          for (let i = 0; i < hintsRevealed; i += 1) {
            await revealServerCampaignHint(freshId, token).catch(() => {});
          }
          for (let i = 0; i < (payload.mistakes ?? 0); i += 1) {
            await recordServerCampaignMistake(freshId, token).catch(() => {});
          }
          res = await submitWithSession(freshId);
        } else {
          throw err;
        }
      }

      verifiedResultRef.current = { roomId: room.id, data: res };
      setVerifiedSolution(solution);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to verify solution with server.',
      };
    }
  };

  const handleToggleIntel = () => {
    soundFX.click();
    const next = !showIntel;
    setShowIntel(next);
    if (next) {
      onReadIntel(room.threatIntel.id);
    }
  };

  const handlePuzzleSolved = (payload: PuzzleSolvePayload) => {
    const serverVerified =
      verifiedResultRef.current && verifiedResultRef.current.roomId === room.id
        ? verifiedResultRef.current.data
        : undefined;
    verifiedResultRef.current = null;

    if (serverVerified) {
      const newlyUnlocked = onCompleteRoom({
        roomId: room.id,
        score: serverVerified.roomScore,
        elapsedSeconds: serverVerified.elapsedSeconds,
        hintsUsed: serverVerified.hintsUsed,
        mistakes: serverVerified.mistakes,
        firstTryBonus: payload.firstTryBonus,
        serverVerified,
      });

      setSolvedSummary({
        score: serverVerified.roomScore,
        hintsUsed: serverVerified.hintsUsed,
        verified: true,
        isReplay: Boolean(serverVerified.isReplay),
        newAchievements:
          serverVerified.newlyUnlocked.length > 0 ? serverVerified.newlyUnlocked : newlyUnlocked,
      });
      return;
    }

    const hintPenalty = hintsRevealed * 75;
    const mistakePenalty = payload.mistakes * 40;
    const finalScore = Math.max(250, room.basePoints - hintPenalty - mistakePenalty);

    const newlyUnlocked = onCompleteRoom({
      roomId: room.id,
      score: finalScore,
      hintsUsed: hintsRevealed,
      mistakes: payload.mistakes,
      firstTryBonus: payload.firstTryBonus,
    });

    setSolvedSummary({
      score: finalScore,
      hintsUsed: hintsRevealed,
      verified: false,
      isReplay: isRoomCompletedPreviously,
      newAchievements: newlyUnlocked,
    });
  };

  const renderPuzzle = () => {
    const key = `${room.id}-${resetSeed}`;
    const verifyProps = {
      onMistake: handleServerMistake,
      onCaptureSolution: setVerifiedSolution,
      onVerifySolution: user && campaignSessionId ? handleVerifySolution : undefined,
    };

    switch (room.id) {
      case 1:
        return <Room01Phishing key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 2:
        return <Room02Hashing key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 3:
        return <Room03Firewall key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 4:
        return <Room04PacketForensics key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 5:
        return <Room05SqlInjection key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 6:
        return <Room06DnsTls key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 7:
        return <Room07JwtMfa key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 8:
        return <Room08Ransomware key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 9:
        return <Room09CloudSsrf key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
      case 10:
      default:
        return <Room10SupplyChain key={key} onSolve={handlePuzzleSolved} {...verifyProps} />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              onBack();
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Campaign
          </button>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-sky-400 font-semibold">Room {String(room.id).padStart(2, '0')}</span>
            <span aria-hidden="true">·</span>
            <span>{room.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>{room.domain}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{room.threatIntel.mitreId}</span>
            {unrankedPractice && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300">Practice Mode (Unranked)</span>
              </>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-100">{room.title}</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">

          <button
            type="button"
            onClick={handleToggleIntel}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showIntel
                ? 'bg-sky-500/20 border-sky-500/60 text-sky-200'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
            }`}
          >
            <Radar className="w-3.5 h-3.5" />
            Threat Brief
          </button>

          <button
            type="button"
            onClick={handleRevealHint}
            disabled={hintsRevealed >= 3}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Lightbulb className="w-3.5 h-3.5" />
            {hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
          </button>

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setShowTutor((v) => !v);
            }}
            aria-pressed={showTutor}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showTutor
                ? 'bg-sky-500/20 border-sky-500/60 text-sky-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-sky-300'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Ask Gemini
          </button>

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setResetSeed((s) => s + 1);
            }}
            aria-label="Reset room"
            className="p-2 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-2 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4 text-slate-500" /> : <Volume2 className="w-4 h-4 text-sky-400" />}
          </button>
        </div>
      </div>

      <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 space-y-1.5">
          <h2 className="text-xs font-semibold text-slate-400">Incident Briefing</h2>
          <p className="text-sm text-slate-200 leading-relaxed">{room.briefing}</p>
        </div>
        <div className="lg:col-span-5 space-y-1.5 lg:pl-5 lg:border-l border-slate-800">
          <h2 className="text-xs font-semibold text-sky-400">Escape Objective</h2>
          <p className="text-sm text-slate-200 leading-relaxed">{room.objective}</p>
        </div>
      </div>

      {showIntel && (
        <div className="bg-slate-900 border border-sky-800/60 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">{room.threatIntel.title}</h3>
            <span className="text-xs font-mono text-sky-300">
              {room.threatIntel.mitreId} · {room.threatIntel.actorPattern}
            </span>
          </div>
          <p className="text-sm text-slate-300 leading-relaxed">{room.threatIntel.summary}</p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 text-xs">
            <div>
              <p className="font-semibold text-slate-400 mb-1.5">Real-World Indicators (IOCs)</p>
              <ul className="space-y-1 text-slate-300 list-disc list-inside">
                {room.threatIntel.indicators.map((ind) => (
                  <li key={ind}>{ind}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-semibold text-emerald-400 mb-1.5">Defensive Takeaway</p>
              <p className="text-slate-300 leading-relaxed">{room.threatIntel.defenseTakeaway}</p>
            </div>
          </div>
        </div>
      )}

      {hintsRevealed > 0 && (
        <div className="bg-amber-950/20 border border-amber-800/60 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-amber-300">Beginner Hints ({hintsRevealed} of 3 unlocked)</span>
            <span className="font-mono text-amber-400/80 tabular-nums">
              -{hintsRevealed * 75} pts deduction
            </span>
          </div>
          <div className="space-y-2">
            {room.hints.slice(0, hintsRevealed).map((hint, i) => (
              <p key={hint} className="text-sm text-slate-200 leading-relaxed">
                <span className="font-mono text-xs text-amber-300 mr-2">Hint {i + 1}:</span>
                {hint}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className={showTutor ? 'lg:col-span-8 min-w-0 space-y-6' : 'lg:col-span-12 min-w-0 space-y-6'}>
          {solvedSummary ? (
            <div className="bg-slate-900 border border-emerald-700/60 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6 text-emerald-400" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-emerald-400">
                    Room {String(room.id).padStart(2, '0')} Escaped
                  </p>
                  <h2 className="text-2xl font-bold text-slate-100">{room.title} Contained</h2>
                  <p className="text-sm text-slate-300">{room.threatIntel.defenseTakeaway}</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
                <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg">
                  <p className="text-xs text-slate-400">Room Score</p>
                  <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums mt-1">
                    {solvedSummary.score.toLocaleString()}
                  </p>
                </div>
                <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg">
                  <p className="text-xs text-slate-400">Hints Used</p>
                  <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums mt-1">
                    {solvedSummary.hintsUsed} / 3
                  </p>
                </div>
                <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg">
                  <p className="text-xs text-slate-400">Leaderboard Status</p>
                  <p className="text-base font-semibold text-slate-100 mt-1.5">
                    {solvedSummary.isReplay
                      ? 'Replay (Score Locked)'
                      : solvedSummary.verified
                      ? 'Verified Ranked'
                      : 'Local Practice'}
                  </p>
                </div>
              </div>

              {solvedSummary.isReplay && (
                <p className="text-xs text-slate-400">
                  This room was previously completed. Your original verified leaderboard score remains preserved.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setResetSeed((s) => s + 1)}
                  className="px-4 py-2.5 text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Replay Room
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenLeaderboard}
                    className="px-4 py-2.5 text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Campaign Leaderboard
                  </button>
                  {room.id < 10 && (
                    <button
                      type="button"
                      onClick={() => onGoNextRoom(room.id + 1)}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      Next Room
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            renderPuzzle()
          )}
        </div>

        {showTutor && (
          <div className="lg:col-span-4 lg:sticky lg:top-6 min-w-0">
            <AskGeminiPanel
              challengeType="campaign"
              threadKey={buildCampaignTutorThreadKey(room.id)}
              challengeTitle={room.title}
              domain={room.domain}
              difficulty={room.difficulty}
              roomId={room.id}
              isCompleted={Boolean(
                solvedSummary || verifiedSolution || isRoomCompletedPreviously
              )}
              solvedProof={verifiedSolution ?? undefined}
              revealedHintsCount={hintsRevealed}
              quota={tutorQuota}
              onQuotaUpdate={setTutorQuota}
              onRequestSignIn={onRequestSignIn}
              onClose={() => setShowTutor(false)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
