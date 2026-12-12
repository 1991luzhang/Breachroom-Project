import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lightbulb,
  MoreHorizontal,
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
import { AskGeminiButton } from './AskGeminiButton';
import { AskGeminiPanel } from './AskGeminiPanel';
import {
  buildCampaignSolutionAnalysis,
  SolutionAndAnalysisSection,
} from './SolutionAndAnalysisSection';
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
  const [showTutor, setShowTutor] = useState(false);
  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [briefingExpanded, setBriefingExpanded] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.innerWidth >= 768;
  });
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(max-width: 1023px)').matches;
  });
  const [virtualKeyboardOpen, setVirtualKeyboardOpen] = useState(false);
  const [resetSeed, setResetSeed] = useState(0);
  const [campaignSessionId, setCampaignSessionId] = useState<string | null>(null);
  const [unrankedPractice, setUnrankedPractice] = useState(false);
  const [verifiedSolution, setVerifiedSolution] = useState<Record<string, unknown> | null>(null);
  const [tutorQuota, setTutorQuota] = useState<TutorQuotaSummary | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const savedScrollYRef = useRef<number | null>(null);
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

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(max-width: 1023px)');
    const sync = () => setIsMobileViewport(mql.matches);
    sync();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', sync);
      return () => mql.removeEventListener('change', sync);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (!showOverflowMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (overflowMenuRef.current && !overflowMenuRef.current.contains(e.target as Node)) {
        setShowOverflowMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowOverflowMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showOverflowMenu]);

  useEffect(() => {
    if (!isMobileViewport || typeof window === 'undefined') {
      setVirtualKeyboardOpen(false);
      return;
    }
    const isTextInput = (el: EventTarget | null) =>
      el instanceof HTMLInputElement ||
      el instanceof HTMLTextAreaElement ||
      (el instanceof HTMLElement && el.isContentEditable);

    const handleFocusIn = (e: FocusEvent) => {
      if (isTextInput(e.target)) setVirtualKeyboardOpen(true);
    };
    const handleFocusOut = () => {
      window.setTimeout(() => {
        if (!isTextInput(document.activeElement)) {
          setVirtualKeyboardOpen(false);
        }
      }, 120);
    };
    const vv = window.visualViewport;
    const handleViewportResize = () => {
      if (!vv) return;
      const keyboardLikely = window.innerHeight - vv.height > 150;
      if (keyboardLikely) {
        setVirtualKeyboardOpen(true);
      } else if (!isTextInput(document.activeElement)) {
        setVirtualKeyboardOpen(false);
      }
    };
    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    vv?.addEventListener('resize', handleViewportResize);
    return () => {
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
      vv?.removeEventListener('resize', handleViewportResize);
    };
  }, [isMobileViewport]);

  const handleOpenTutor = () => {
    soundFX.click();
    if (!showTutor && typeof window !== 'undefined') {
      savedScrollYRef.current = window.scrollY;
    }
    setShowTutor(true);
  };

  const handleCloseTutor = () => {
    setShowTutor(false);
    if (typeof window !== 'undefined' && savedScrollYRef.current !== null) {
      const targetY = savedScrollYRef.current;
      savedScrollYRef.current = null;
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: targetY, behavior: 'auto' });
      });
    }
  };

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

  const handlePuzzleSolved = (payload: PuzzleSolvePayload) => {
    onReadIntel(room.threatIntel.id);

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
    <div className={`space-y-4 ${isMobileViewport ? 'pb-20' : ''}`}>
      <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-800/80">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBack();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-400 hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Campaign
            </button>
            <span aria-hidden="true">·</span>
            <span className="text-sky-400 font-semibold font-mono">
              Room {String(room.id).padStart(2, '0')}
            </span>
            <span aria-hidden="true">·</span>
            <span>{room.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{room.domain}</span>
            {unrankedPractice && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300">Practice Mode (Unranked)</span>
              </>
            )}
          </div>
          <h1 className="text-lg sm:text-2xl font-bold text-slate-100 tracking-tight leading-snug">
            {room.title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isMobileViewport && (
            <>
              <button
                type="button"
                onClick={handleRevealHint}
                disabled={hintsRevealed >= 3}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
              </button>

              <AskGeminiButton
                active={showTutor}
                onClick={() => (showTutor ? handleCloseTutor() : handleOpenTutor())}
              />
            </>
          )}

          <div ref={overflowMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowOverflowMenu((v) => !v)}
              aria-label="Room actions"
              aria-expanded={showOverflowMenu}
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {showOverflowMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-56 bg-slate-900 border border-slate-700/90 rounded-xl shadow-2xl py-1.5 z-40"
              >
                <div className="px-3 py-2 border-b border-slate-800/90 text-[11px] text-slate-400 space-y-0.5">
                  <p className="font-mono text-slate-300">{room.threatIntel.mitreId}</p>
                  <p className="truncate">{room.threatIntel.actorPattern}</p>
                </div>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    soundFX.click();
                    setResetSeed((s) => s + 1);
                    setShowOverflowMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800/80 transition-colors text-left"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                  Reset room
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onToggleMute();
                    setShowOverflowMenu(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800/80 transition-colors text-left"
                >
                  {muted ? (
                    <VolumeX className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5 text-sky-400" />
                  )}
                  {muted ? 'Unmute audio' : 'Mute audio'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="bg-slate-900/55 border border-slate-800/80 rounded-xl px-4 py-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sky-400">
              Escape Objective
            </h2>
            <p className="text-sm text-slate-100 leading-relaxed">{room.objective}</p>
          </div>
          <button
            type="button"
            onClick={() => setBriefingExpanded((v) => !v)}
            aria-expanded={briefingExpanded}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:text-white bg-slate-950/60 hover:bg-slate-800/80 border border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span>Incident Briefing</span>
            {briefingExpanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {briefingExpanded && (
          <div className="pt-2.5 border-t border-slate-800/70 space-y-1">
            <p className="text-sm text-slate-300 leading-relaxed">{room.briefing}</p>
          </div>
        )}
      </div>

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

      <div className="min-w-0 space-y-5">
        {solvedSummary ? (
          <div className="bg-slate-900 border border-emerald-700/60 rounded-xl p-5 sm:p-7 space-y-5">
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              </div>
              <div className="space-y-1 min-w-0">
                <p className="text-xs font-semibold text-emerald-400">
                  Room {String(room.id).padStart(2, '0')} Escaped
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-100">
                  {room.title} Contained
                </h2>
                <p className="text-sm text-slate-300">
                  Containment verified. Review the full post-incident breakdown below.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg">
                <p className="text-xs text-slate-400">Room Score</p>
                <p className="text-xl font-bold font-mono text-slate-100 tabular-nums mt-0.5">
                  {solvedSummary.score.toLocaleString()}
                </p>
              </div>
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg">
                <p className="text-xs text-slate-400">Hints Used</p>
                <p className="text-xl font-bold font-mono text-slate-100 tabular-nums mt-0.5">
                  {solvedSummary.hintsUsed} / 3
                </p>
              </div>
              <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-lg">
                <p className="text-xs text-slate-400">Leaderboard Status</p>
                <p className="text-sm font-semibold text-slate-100 mt-1.5">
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

            <SolutionAndAnalysisSection
              analysis={buildCampaignSolutionAnalysis(room)}
              variant="standalone"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setResetSeed((s) => s + 1)}
                className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Replay Room
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Campaign Leaderboard
                </button>
                {room.id < 10 && (
                  <button
                    type="button"
                    onClick={() => onGoNextRoom(room.id + 1)}
                    className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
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

      <AskGeminiPanel
        open={showTutor}
        presentation="drawer"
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
        onClose={handleCloseTutor}
      />

      {isMobileViewport && !showTutor && !virtualKeyboardOpen && (
        <div
          role="region"
          aria-label="Room actions bar"
          className="fixed bottom-0 inset-x-0 z-30 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <div className="flex items-center gap-2 max-w-lg mx-auto">
            <button
              type="button"
              onClick={handleRevealHint}
              disabled={hintsRevealed >= 3}
              aria-label={hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <Lightbulb className="w-4 h-4 shrink-0" />
              <span>
                {hintsRevealed >= 3 ? 'All Hints Shown' : `Hint (${hintsRevealed}/3)`}
              </span>
            </button>

            <AskGeminiButton
              active={showTutor}
              onClick={handleOpenTutor}
            />
          </div>
        </div>
      )}
    </div>
  );
}
