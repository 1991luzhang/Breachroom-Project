import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Lightbulb,
  LogIn,
  MoreHorizontal,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type {
  CampaignRoomOutcome,
  PuzzleSolvePayload,
  RoomCompletionRecord,
  RoomDefinition,
  TutorQuotaSummary,
} from '../types/game';
import { isSolvedRoomCompletion } from '../utils/achievements';
import { fetchAccountEntitlements } from '../utils/dynamicChallenges';
import { generateIdempotencyKey, isTimeoutError } from '../utils/fetchWithTimeout';
import { soundFX } from '../utils/sound';
import {
  CampaignApiError,
  clearLocalActiveCampaignRoomState,
  forfeitServerCampaignRoom,
  loadLocalActiveCampaignRoomState,
  recordServerCampaignMistake,
  recordServerRoomCompletion,
  revealServerCampaignHint,
  saveLocalActiveCampaignRoomState,
  type ServerProgressDTO,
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

const MAX_ROOM_ATTEMPTS = 3;
export const CAMPAIGN_HINT_DOUBLE_CLICK_GUARD_MS = 600;

export interface RoomCompletionCallbackPayload {
  roomId: number;
  score: number;
  elapsedSeconds?: number;
  hintsUsed: number;
  mistakes: number;
  evaluatedAttempts?: number;
  outcome?: CampaignRoomOutcome;
  forfeited?: boolean;
  firstTryBonus?: boolean;
  serverVerified?: ServerVerifiedCompletionResponse;
  serverProgressOverride?: ServerProgressDTO;
  leaderboardRank?: number | null;
}

interface FinalizedRoomSummary {
  outcome: CampaignRoomOutcome;
  score: number;
  hintsUsed: number;
  evaluatedAttempts: number;
  forfeited: boolean;
  verified: boolean;
  isReplay: boolean;
  officialScore?: number;
  officialOutcome?: CampaignRoomOutcome;
  newAchievements: string[];
}

interface Props {
  room: RoomDefinition;
  callsign?: string;
  muted?: boolean;
  onToggleMute?: () => void;
  onBack: () => void;
  onReadIntel: (intelId: string) => void;
  onCompleteRoom: (result: RoomCompletionCallbackPayload) => string[];
  onGoNextRoom: (nextRoomId: number) => void;
  onOpenLeaderboard: () => void;
  existingCompletion?: RoomCompletionRecord | null;
  isRoomCompletedPreviously?: boolean;
  onRequestSignIn?: () => void;
}

export function RoomWorkspace({
  room,
  callsign,
  onBack,
  onReadIntel,
  onCompleteRoom,
  onGoNextRoom,
  onOpenLeaderboard,
  existingCompletion = null,
  isRoomCompletedPreviously = false,
  onRequestSignIn,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const uidScope = user?.uid ?? null;
  const uidScopeRef = useRef<string | null>(uidScope);
  uidScopeRef.current = uidScope;
  const authEpochRef = useRef(0);
  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;

  const hasPriorCompletion = user
    ? Boolean(existingCompletion?.verified === true)
    : Boolean(existingCompletion || isRoomCompletedPreviously);

  const [hintsRevealed, setHintsRevealed] = useState<number>(() =>
    hasPriorCompletion ? 0 : loadLocalActiveCampaignRoomState(room.id, uidScope).hintsRevealed
  );
  const [attemptsUsed, setAttemptsUsed] = useState<number>(() =>
    hasPriorCompletion ? 0 : loadLocalActiveCampaignRoomState(room.id, uidScope).attemptsUsed
  );
  const [isReplaySession, setIsReplaySession] = useState<boolean>(hasPriorCompletion);
  const [showForfeitConfirm, setShowForfeitConfirm] = useState(false);
  const [forfeiting, setForfeiting] = useState(false);
  const [forfeitError, setForfeitError] = useState<string | null>(null);
  const [showSolutionDuringReplay, setShowSolutionDuringReplay] = useState(false);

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
  const [roomLockedOnServer, setRoomLockedOnServer] = useState(false);
  const [verifiedSolution, setVerifiedSolution] = useState<Record<string, unknown> | null>(null);
  const [tutorQuota, setTutorQuota] = useState<TutorQuotaSummary | null>(null);

  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const savedScrollYRef = useRef<number | null>(null);
  const hintsRevealedRef = useRef(hintsRevealed);
  hintsRevealedRef.current = hintsRevealed;
  const attemptsUsedRef = useRef(attemptsUsed);
  attemptsUsedRef.current = attemptsUsed;
  const finalizedGuardRef = useRef(false);
  const forfeitingRef = useRef(false);
  const verifyingRef = useRef(false);
  const revealingHintRef = useRef(false);
  const lastHintRevealAtRef = useRef(0);
  const hintCooldownTimerRef = useRef<number | null>(null);
  const forfeitOpIdRef = useRef(0);
  const verifyOpIdRef = useRef(0);
  const hintOpIdRef = useRef(0);
  const pendingVerifyKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const pendingForfeitKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const isMountedRef = useRef(true);
  const [hintCooldownActive, setHintCooldownActive] = useState(false);
  const completedInCurrentMountRef = useRef<Record<number, boolean>>({});

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      forfeitOpIdRef.current += 1;
      verifyOpIdRef.current += 1;
      hintOpIdRef.current += 1;
      if (hintCooldownTimerRef.current !== null) {
        window.clearTimeout(hintCooldownTimerRef.current);
        hintCooldownTimerRef.current = null;
      }
      forfeitingRef.current = false;
      verifyingRef.current = false;
      revealingHintRef.current = false;
    };
  }, []);

  const verifiedResultRef = useRef<{
    roomId: number;
    data: ServerVerifiedCompletionResponse;
  } | null>(null);
  const campaignSessionIdRef = useRef<string | null>(campaignSessionId);
  campaignSessionIdRef.current = campaignSessionId;
  const sessionInitPromiseRef = useRef<Promise<string | null> | null>(null);

  const [finalizedSummary, setFinalizedSummary] = useState<FinalizedRoomSummary | null>(null);

  // Reset per-room state when switching rooms, accounts, or starting an educational replay
  useEffect(() => {
    const epoch = ++authEpochRef.current;
    forfeitOpIdRef.current += 1;
    verifyOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    pendingVerifyKeyRef.current = null;
    pendingForfeitKeyRef.current = null;
    if (hintCooldownTimerRef.current !== null) {
      window.clearTimeout(hintCooldownTimerRef.current);
      hintCooldownTimerRef.current = null;
    }
    revealingHintRef.current = false;
    lastHintRevealAtRef.current = 0;
    setHintCooldownActive(false);
    const scopeAtEffect = uidScope;
    const prior =
      Boolean(completedInCurrentMountRef.current[room.id]) ||
      (user
        ? Boolean(existingCompletion?.verified === true)
        : Boolean(existingCompletion || isRoomCompletedPreviously));
    const localActive = prior
      ? { hintsRevealed: 0, attemptsUsed: 0 }
      : loadLocalActiveCampaignRoomState(room.id, scopeAtEffect);

    setHintsRevealed(localActive.hintsRevealed);
    setAttemptsUsed(localActive.attemptsUsed);
    setIsReplaySession(prior);
    setFinalizedSummary(null);
    setShowForfeitConfirm(false);
    setForfeiting(false);
    setForfeitError(null);
    setShowSolutionDuringReplay(false);
    setVerifiedSolution(null);
    setCampaignSessionId(null);
    campaignSessionIdRef.current = null;
    sessionInitPromiseRef.current = null;
    setRoomLockedOnServer(false);
    setShowTutor(false);
    verifiedResultRef.current = null;
    finalizedGuardRef.current = false;
    forfeitingRef.current = false;
    verifyingRef.current = false;

    if (!user) return;
    let cancelled = false;
    const initSession = async (): Promise<string | null> => {
      try {
        const token = await getFreshTokenRef.current();
        if (!token || cancelled || authEpochRef.current !== epoch || uidScopeRef.current !== scopeAtEffect) return null;
        const started = await startServerCampaignSession(room.id, token);
        if (cancelled || authEpochRef.current !== epoch || uidScopeRef.current !== scopeAtEffect) return null;
        if (started.locked) {
          setRoomLockedOnServer(true);
          return null;
        }
        if (started.sessionId) {
          campaignSessionIdRef.current = started.sessionId;
          setCampaignSessionId(started.sessionId);
        }
        if (started.isReplay) {
          setIsReplaySession(true);
          setHintsRevealed(0);
          setAttemptsUsed(0);
          clearLocalActiveCampaignRoomState(room.id, scopeAtEffect);
        } else {
          const syncedHints = Math.max(localActive.hintsRevealed, started.hintsRevealed ?? 0);
          const syncedAttempts = Math.max(localActive.attemptsUsed, started.attemptsUsed ?? 0);
          setHintsRevealed(syncedHints);
          setAttemptsUsed(syncedAttempts);
          saveLocalActiveCampaignRoomState(
            room.id,
            {
              hintsRevealed: syncedHints,
              attemptsUsed: syncedAttempts,
            },
            scopeAtEffect
          );
        }
        return started.sessionId ?? null;
      } catch {
        // Keep play uninterrupted if transient network error occurs on init; handleVerifySolution will lazily retry
        return null;
      }
    };
    const promise = initSession();
    sessionInitPromiseRef.current = promise;
    void promise;
    return () => {
      cancelled = true;
    };
  }, [room.id, resetSeed, uidScope]);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const epoch = authEpochRef.current;
    setTutorQuota(null);
    void getFreshTokenRef.current()
      .then((token) => (cancelled ? null : fetchAccountEntitlements(token, controller.signal)))
      .then((ent) => {
        if (!cancelled && authEpochRef.current === epoch && ent?.tutorQuota) {
          setTutorQuota(ent.tutorQuota);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [uidScope]);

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
    const vv = window.visualViewport;
    const checkViewport = () => {
      if (!vv) {
        setVirtualKeyboardOpen(false);
        return;
      }
      const keyboardLikely =
        window.innerHeight - vv.height > 120 || vv.height < window.innerHeight * 0.8;
      setVirtualKeyboardOpen(keyboardLikely);
    };
    const handleFocusChange = () => {
      window.setTimeout(checkViewport, 100);
    };
    checkViewport();
    document.addEventListener('focusin', handleFocusChange);
    document.addEventListener('focusout', handleFocusChange);
    vv?.addEventListener('resize', checkViewport);
    return () => {
      document.removeEventListener('focusin', handleFocusChange);
      document.removeEventListener('focusout', handleFocusChange);
      vv?.removeEventListener('resize', checkViewport);
    };
  }, [isMobileViewport]);

  const isRoomOutcomeFinalized = Boolean(
    finalizedSummary || isReplaySession || hasPriorCompletion || verifiedSolution
  );

  const finalizeUnsuccessfulCompetitiveRun = (params: {
    evaluatedAttempts: number;
    hintsUsed: number;
    forfeited: boolean;
    verified: boolean;
    serverProgress?: ServerProgressDTO;
    leaderboardRank?: number | null;
  }) => {
    if (finalizedGuardRef.current) return;
    finalizedGuardRef.current = true;
    completedInCurrentMountRef.current[room.id] = true;
    clearLocalActiveCampaignRoomState(room.id, uidScopeRef.current);
    onReadIntel(room.threatIntel.id);

    const newlyUnlocked = onCompleteRoom({
      roomId: room.id,
      score: 0,
      hintsUsed: params.hintsUsed,
      mistakes: params.evaluatedAttempts,
      evaluatedAttempts: params.evaluatedAttempts,
      outcome: 'unsuccessful',
      forfeited: params.forfeited,
      serverProgressOverride: params.serverProgress,
      leaderboardRank: params.leaderboardRank,
    });

    setShowForfeitConfirm(false);
    setFinalizedSummary({
      outcome: 'unsuccessful',
      score: 0,
      hintsUsed: params.hintsUsed,
      evaluatedAttempts: params.evaluatedAttempts,
      forfeited: params.forfeited,
      verified: params.verified,
      isReplay: false,
      newAchievements: newlyUnlocked,
    });
  };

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
    const now = Date.now();
    if (
      hintsRevealedRef.current >= 3 ||
      revealingHintRef.current ||
      now - lastHintRevealAtRef.current < CAMPAIGN_HINT_DOUBLE_CLICK_GUARD_MS
    ) {
      return;
    }
    const opId = ++hintOpIdRef.current;
    const scopeAtStart = uidScopeRef.current;
    const epochAtStart = authEpochRef.current;
    lastHintRevealAtRef.current = now;
    revealingHintRef.current = true;
    setHintCooldownActive(true);
    soundFX.hint();

    const nextHints = Math.min(3, hintsRevealedRef.current + 1);
    hintsRevealedRef.current = nextHints;
    setHintsRevealed(nextHints);
    if (!isReplaySession && !hasPriorCompletion) {
      saveLocalActiveCampaignRoomState(room.id, { hintsRevealed: nextHints }, scopeAtStart);
    }

    let cooldownDone = false;
    let requestDone = !(user && campaignSessionId);
    const maybeReleaseLock = () => {
      if (
        cooldownDone &&
        requestDone &&
        isMountedRef.current &&
        hintOpIdRef.current === opId &&
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart
      ) {
        revealingHintRef.current = false;
        setHintCooldownActive(false);
      }
    };

    if (hintCooldownTimerRef.current !== null) {
      window.clearTimeout(hintCooldownTimerRef.current);
    }
    hintCooldownTimerRef.current = window.setTimeout(() => {
      hintCooldownTimerRef.current = null;
      cooldownDone = true;
      maybeReleaseLock();
    }, CAMPAIGN_HINT_DOUBLE_CLICK_GUARD_MS);

    if (user && campaignSessionId) {
      const targetSessionId = campaignSessionId;
      const idempotencyKey = generateIdempotencyKey(`chint_${room.id}_${nextHints}`);
      void getFreshToken()
        .then((token) => {
          if (
            !isMountedRef.current ||
            hintOpIdRef.current !== opId ||
            authEpochRef.current !== epochAtStart ||
            uidScopeRef.current !== scopeAtStart
          ) {
            return;
          }
          if (token) {
            return revealServerCampaignHint(targetSessionId, token, {
              targetHintsRevealed: nextHints,
              idempotencyKey,
            });
          }
        })
        .catch(() => {})
        .finally(() => {
          requestDone = true;
          maybeReleaseLock();
        });
    }
  };

  const handlePuzzleMistake = () => {
    if (finalizedGuardRef.current) return;
    const scopeAtStart = uidScopeRef.current;
    const epochAtStart = authEpochRef.current;
    const nextLocalAttempts = attemptsUsedRef.current + 1;
    attemptsUsedRef.current = nextLocalAttempts;
    setAttemptsUsed(nextLocalAttempts);

    if (isReplaySession || hasPriorCompletion) {
      if (user && campaignSessionId) {
        void getFreshToken()
          .then((token) =>
            token && authEpochRef.current === epochAtStart && uidScopeRef.current === scopeAtStart
              ? recordServerCampaignMistake(campaignSessionId, token)
              : null
          )
          .catch(() => {});
      }
      return;
    }

    saveLocalActiveCampaignRoomState(room.id, { attemptsUsed: nextLocalAttempts }, scopeAtStart);

    if (user && campaignSessionId) {
      void (async () => {
        try {
          const token = await getFreshTokenRef.current();
          if (authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) return;
          if (!token) {
            if (nextLocalAttempts >= MAX_ROOM_ATTEMPTS) {
              finalizeUnsuccessfulCompetitiveRun({
                evaluatedAttempts: MAX_ROOM_ATTEMPTS,
                hintsUsed: hintsRevealedRef.current,
                forfeited: false,
                verified: false,
              });
            }
            return;
          }
          const serverRes = await recordServerCampaignMistake(campaignSessionId, token);
          if (authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) return;
          if (serverRes) {
            attemptsUsedRef.current = serverRes.attemptsUsed;
            setAttemptsUsed(serverRes.attemptsUsed);
            if (serverRes.isReplay) {
              setIsReplaySession(true);
              clearLocalActiveCampaignRoomState(room.id, scopeAtStart);
              return;
            }
            if (serverRes.finalized || serverRes.attemptsUsed >= MAX_ROOM_ATTEMPTS) {
              finalizeUnsuccessfulCompetitiveRun({
                evaluatedAttempts: Math.min(MAX_ROOM_ATTEMPTS, serverRes.attemptsUsed || MAX_ROOM_ATTEMPTS),
                hintsUsed:
                  serverRes.progress?.completedRooms[room.id]?.hintsUsed ?? hintsRevealedRef.current,
                forfeited: false,
                verified: Boolean(serverRes.progress),
                serverProgress: serverRes.progress,
                leaderboardRank: serverRes.leaderboardRank,
              });
              return;
            }
            saveLocalActiveCampaignRoomState(
              room.id,
              { attemptsUsed: serverRes.attemptsUsed },
              scopeAtStart
            );
          } else if (nextLocalAttempts >= MAX_ROOM_ATTEMPTS) {
            finalizeUnsuccessfulCompetitiveRun({
              evaluatedAttempts: MAX_ROOM_ATTEMPTS,
              hintsUsed: hintsRevealedRef.current,
              forfeited: false,
              verified: false,
            });
          }
        } catch {
          if (authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) return;
          if (nextLocalAttempts >= MAX_ROOM_ATTEMPTS) {
            finalizeUnsuccessfulCompetitiveRun({
              evaluatedAttempts: MAX_ROOM_ATTEMPTS,
              hintsUsed: hintsRevealedRef.current,
              forfeited: false,
              verified: false,
            });
          }
        }
      })();
      return;
    }

    if (nextLocalAttempts >= MAX_ROOM_ATTEMPTS) {
      finalizeUnsuccessfulCompetitiveRun({
        evaluatedAttempts: MAX_ROOM_ATTEMPTS,
        hintsUsed: hintsRevealedRef.current,
        forfeited: false,
        verified: false,
      });
    }
  };

  const handleConfirmViewSolution = async () => {
    if (forfeitingRef.current || forfeiting || finalizedGuardRef.current) return;
    const opId = ++forfeitOpIdRef.current;
    const scopeAtStart = uidScopeRef.current;
    const epochAtStart = authEpochRef.current;
    const isCurrentForfeitOp = () =>
      isMountedRef.current &&
      forfeitOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;
    soundFX.click();
    setForfeitError(null);

    if (isReplaySession || hasPriorCompletion) {
      setShowForfeitConfirm(false);
      setShowSolutionDuringReplay(true);
      return;
    }

    if (user) {
      const forfeitFingerprint = `${scopeAtStart ?? 'guest'}|${room.id}|${campaignSessionId ?? 'none'}`;
      const idempotencyKey =
        pendingForfeitKeyRef.current?.fingerprint === forfeitFingerprint
          ? pendingForfeitKeyRef.current.key
          : generateIdempotencyKey('cforf');
      pendingForfeitKeyRef.current = { fingerprint: forfeitFingerprint, key: idempotencyKey };

      forfeitingRef.current = true;
      setForfeiting(true);
      try {
        const token = await getFreshTokenRef.current();
        if (!isCurrentForfeitOp()) return;
        if (!token) {
          pendingForfeitKeyRef.current = null;
          setForfeitError('Authentication session expired. Please sign in again to finalize this official room.');
          return;
        }
        const res = await forfeitServerCampaignRoom(
          {
            roomId: room.id,
            sessionId: campaignSessionId,
            callsign,
            idempotencyKey,
          },
          token
        );
        if (!isCurrentForfeitOp()) return;
        pendingForfeitKeyRef.current = null;
        finalizeUnsuccessfulCompetitiveRun({
          evaluatedAttempts: res.evaluatedAttempts,
          hintsUsed: res.hintsUsed,
          forfeited: true,
          verified: true,
          serverProgress: res.progress,
          leaderboardRank: res.leaderboardRank,
        });
      } catch (err) {
        if (!isCurrentForfeitOp()) return;
        const keepKey =
          isTimeoutError(err) ||
          (err instanceof CampaignApiError && (err.status === 504 || err.status === 408));
        if (!keepKey) {
          pendingForfeitKeyRef.current = null;
        }
        setForfeitError(
          err instanceof Error ? err.message : 'Unable to finalize solution reveal right now.'
        );
      } finally {
        if (isCurrentForfeitOp()) {
          forfeitingRef.current = false;
          setForfeiting(false);
        }
      }
      return;
    }

    finalizeUnsuccessfulCompetitiveRun({
      evaluatedAttempts: attemptsUsedRef.current,
      hintsUsed: hintsRevealedRef.current,
      forfeited: true,
      verified: false,
    });
  };

  const handleVerifySolution = async (
    solution: Record<string, unknown>,
    payload: PuzzleSolvePayload
  ): Promise<{
    ok: boolean;
    error?: string;
    penaltyApplied?: boolean;
    isApplicationError?: boolean;
    attemptsUsed?: number;
    finalized?: boolean;
  }> => {
    if (!user) {
      setVerifiedSolution(solution);
      return { ok: true };
    }
    if (verifyingRef.current) {
      return {
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: 'Verification is already in progress. No extra attempt was deducted.',
      };
    }
    const opId = ++verifyOpIdRef.current;
    const scopeAtStart = uidScopeRef.current;
    const epochAtStart = authEpochRef.current;
    const isCurrentVerifyOp = () =>
      isMountedRef.current &&
      verifyOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;

    const solutionFingerprint = `${scopeAtStart ?? 'guest'}|${room.id}|${attemptsUsedRef.current}|${JSON.stringify(solution)}`;
    const idempotencyKey =
      pendingVerifyKeyRef.current?.fingerprint === solutionFingerprint
        ? pendingVerifyKeyRef.current.key
        : generateIdempotencyKey('ccomp');
    pendingVerifyKeyRef.current = { fingerprint: solutionFingerprint, key: idempotencyKey };

    verifyingRef.current = true;
    try {
      const token = await getFreshTokenRef.current();
      if (!isCurrentVerifyOp()) {
        return {
          ok: false,
          isApplicationError: true,
          penaltyApplied: false,
          error: 'Account session changed. No attempt was deducted—please retry.',
        };
      }
      if (!token) {
        pendingVerifyKeyRef.current = null;
        return {
          ok: false,
          isApplicationError: true,
          penaltyApplied: false,
          error: 'Authentication session expired. Sign in again to record your verified completion (no attempt deducted).',
        };
      }

      // Ensure a valid server campaign session exists before verifying (eliminates mount race conditions)
      let activeSessionId = campaignSessionIdRef.current;
      if (!activeSessionId && sessionInitPromiseRef.current) {
        activeSessionId = await sessionInitPromiseRef.current.catch(() => null);
      }
      if (!activeSessionId) {
        const started = await startServerCampaignSession(room.id, token);
        if (!isCurrentVerifyOp()) {
          return {
            ok: false,
            isApplicationError: true,
            penaltyApplied: false,
            error: 'Account session changed. No attempt was deducted—please retry.',
          };
        }
        if (started.locked || !started.sessionId) {
          if (started.locked) setRoomLockedOnServer(true);
          pendingVerifyKeyRef.current = null;
          return {
            ok: false,
            isApplicationError: true,
            penaltyApplied: false,
            error: started.locked
              ? 'Complete the previous sequential Campaign room before submitting this room.'
              : 'Unable to initialize your verification session. No attempt was deducted—please retry.',
          };
        }
        activeSessionId = started.sessionId;
        campaignSessionIdRef.current = activeSessionId;
        setCampaignSessionId(activeSessionId);
      }

      const submitWithSession = (sid: string) =>
        recordServerRoomCompletion(
          {
            roomId: room.id,
            sessionId: sid,
            solution,
            callsign,
            idempotencyKey,
          },
          token
        );

      let res: ServerVerifiedCompletionResponse;
      try {
        res = await submitWithSession(activeSessionId);
      } catch (err) {
        if (err instanceof CampaignApiError && (err.status === 410 || err.status === 404)) {
          // Transparently refresh expired or missing session; server activeRoomStates preserves attempts & hints
          const refreshed = await startServerCampaignSession(room.id, token);
          if (!isCurrentVerifyOp()) {
            return {
              ok: false,
              isApplicationError: true,
              penaltyApplied: false,
              error: 'Account session changed. No attempt was deducted—please retry.',
            };
          }
          if (refreshed.locked || !refreshed.sessionId) {
            pendingVerifyKeyRef.current = null;
            return {
              ok: false,
              isApplicationError: true,
              penaltyApplied: false,
              error: 'Complete the previous sequential Campaign room before submitting this room.',
            };
          }
          const freshId = refreshed.sessionId;
          campaignSessionIdRef.current = freshId;
          setCampaignSessionId(freshId);
          for (let i = refreshed.hintsRevealed ?? 0; i < hintsRevealedRef.current; i += 1) {
            await revealServerCampaignHint(freshId, token, {
              targetHintsRevealed: i + 1,
            }).catch(() => {});
          }
          const targetMistakes = Math.max(payload.mistakes ?? 0, attemptsUsedRef.current);
          for (let i = refreshed.attemptsUsed ?? 0; i < targetMistakes; i += 1) {
            await recordServerCampaignMistake(freshId, token).catch(() => {});
          }
          res = await submitWithSession(freshId);
        } else {
          throw err;
        }
      }

      if (!isCurrentVerifyOp()) {
        return {
          ok: false,
          isApplicationError: true,
          penaltyApplied: false,
          error: 'Account session changed. No attempt was deducted—please retry.',
        };
      }
      pendingVerifyKeyRef.current = null;
      verifiedResultRef.current = { roomId: room.id, data: res };
      setVerifiedSolution(solution);
      return { ok: true };
    } catch (err) {
      if (!isCurrentVerifyOp()) {
        return {
          ok: false,
          isApplicationError: true,
          penaltyApplied: false,
          error: 'Account session changed. No attempt was deducted—please retry.',
        };
      }
      if (err instanceof CampaignApiError && err.finalized && err.progress) {
        pendingVerifyKeyRef.current = null;
        attemptsUsedRef.current = MAX_ROOM_ATTEMPTS;
        setAttemptsUsed(MAX_ROOM_ATTEMPTS);
        finalizeUnsuccessfulCompetitiveRun({
          evaluatedAttempts: MAX_ROOM_ATTEMPTS,
          hintsUsed: err.progress.completedRooms[room.id]?.hintsUsed ?? hintsRevealedRef.current,
          forfeited: false,
          verified: true,
          serverProgress: err.progress,
          leaderboardRank: err.leaderboardRank,
        });
        return {
          ok: false,
          penaltyApplied: true,
          finalized: true,
          attemptsUsed: MAX_ROOM_ATTEMPTS,
          error: err.message,
        };
      }
      // HTTP 422 is an authoritative server rejection of an incorrect solution (attempt deducted on server)
      if (err instanceof CampaignApiError && err.status === 422) {
        pendingVerifyKeyRef.current = null;
        const nextAttempts =
          typeof err.attemptsUsed === 'number'
            ? err.attemptsUsed
            : typeof err.mistakes === 'number'
              ? err.mistakes
              : attemptsUsedRef.current + 1;
        attemptsUsedRef.current = nextAttempts;
        setAttemptsUsed(nextAttempts);
        if (err.isReplay) {
          setIsReplaySession(true);
          clearLocalActiveCampaignRoomState(room.id, scopeAtStart);
        } else if (!isReplaySession && !hasPriorCompletion) {
          saveLocalActiveCampaignRoomState(room.id, { attemptsUsed: nextAttempts }, scopeAtStart);
        }
        return {
          ok: false,
          penaltyApplied: true,
          attemptsUsed: nextAttempts,
          error: err.message,
        };
      }
      // Keep the idempotency key on uncertain timeouts (504/408/TimeoutError) so retry replays exact outcome without deducting a second attempt
      const keepKey =
        isTimeoutError(err) ||
        (err instanceof CampaignApiError && (err.status === 504 || err.status === 408));
      if (!keepKey) {
        pendingVerifyKeyRef.current = null;
      }
      // Network, 5xx, 401, 429, or other application errors MUST NOT deduct attempts or penalize scores
      const rawMessage =
        err instanceof Error ? err.message : 'Unable to reach verification server.';
      return {
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: `${rawMessage} No attempt was deducted—please retry.`,
      };
    } finally {
      if (isCurrentVerifyOp()) {
        verifyingRef.current = false;
      }
    }
  };

  const handlePuzzleSolved = (payload: PuzzleSolvePayload) => {
    if (finalizedGuardRef.current) return;
    finalizedGuardRef.current = true;
    completedInCurrentMountRef.current[room.id] = true;
    clearLocalActiveCampaignRoomState(room.id, uidScopeRef.current);
    onReadIntel(room.threatIntel.id);

    const serverVerified =
      verifiedResultRef.current && verifiedResultRef.current.roomId === room.id
        ? verifiedResultRef.current.data
        : undefined;
    verifiedResultRef.current = null;

    if (serverVerified) {
      const officialRec = serverVerified.progress.completedRooms[room.id];
      const newlyUnlocked = onCompleteRoom({
        roomId: room.id,
        score: serverVerified.roomScore,
        elapsedSeconds: serverVerified.elapsedSeconds,
        hintsUsed: serverVerified.hintsUsed,
        mistakes: serverVerified.mistakes,
        evaluatedAttempts:
          serverVerified.evaluatedAttempts ??
          Math.min(MAX_ROOM_ATTEMPTS, serverVerified.mistakes + 1),
        outcome: serverVerified.outcome ?? 'solved',
        firstTryBonus: payload.firstTryBonus,
        serverVerified,
      });

      setFinalizedSummary({
        outcome: 'solved',
        score: serverVerified.roomScore,
        hintsUsed: serverVerified.hintsUsed,
        evaluatedAttempts:
          serverVerified.evaluatedAttempts ??
          Math.min(MAX_ROOM_ATTEMPTS, serverVerified.mistakes + 1),
        forfeited: false,
        verified: true,
        isReplay: Boolean(serverVerified.isReplay || isReplaySession || hasPriorCompletion),
        officialScore: officialRec?.bestScore,
        officialOutcome: officialRec?.outcome ?? (officialRec && officialRec.bestScore === 0 ? 'unsuccessful' : 'solved'),
        newAchievements:
          serverVerified.newlyUnlocked.length > 0 ? serverVerified.newlyUnlocked : newlyUnlocked,
      });
      return;
    }

    const effectiveMistakes = Math.max(payload.mistakes ?? 0, attemptsUsedRef.current);
    const evaluatedAttempts = Math.min(MAX_ROOM_ATTEMPTS, effectiveMistakes + 1);
    const hintPenalty = hintsRevealed * 75;
    const mistakePenalty = effectiveMistakes * 40;
    const practiceScore = Math.max(250, room.basePoints - hintPenalty - mistakePenalty);
    const replayFlag = Boolean(isReplaySession || hasPriorCompletion);

    const newlyUnlocked = replayFlag
      ? []
      : onCompleteRoom({
          roomId: room.id,
          score: practiceScore,
          hintsUsed: hintsRevealed,
          mistakes: effectiveMistakes,
          evaluatedAttempts,
          outcome: 'solved',
          firstTryBonus: payload.firstTryBonus,
        });

    setFinalizedSummary({
      outcome: 'solved',
      score: replayFlag && existingCompletion ? existingCompletion.bestScore : practiceScore,
      hintsUsed: hintsRevealed,
      evaluatedAttempts,
      forfeited: false,
      verified: Boolean(existingCompletion?.verified),
      isReplay: replayFlag,
      officialScore: existingCompletion?.bestScore,
      officialOutcome:
        existingCompletion?.outcome ??
        (existingCompletion && existingCompletion.bestScore === 0 ? 'unsuccessful' : 'solved'),
      newAchievements: newlyUnlocked,
    });
  };

  const handleStartEducationalReplay = () => {
    soundFX.click();
    completedInCurrentMountRef.current[room.id] = true;
    setIsReplaySession(true);
    setShowSolutionDuringReplay(false);
    setResetSeed((s) => s + 1);
  };

  const renderPuzzle = () => {
    const key = `${room.id}-${resetSeed}`;
    const verifyProps = {
      onMistake: handlePuzzleMistake,
      onCaptureSolution: setVerifiedSolution,
      onVerifySolution: user ? handleVerifySolution : undefined,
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

  if (roomLockedOnServer) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xs dark:shadow-none">
        <div className="space-y-1">
          <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
            Sequential Progression Enforced
          </p>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Room {String(room.id).padStart(2, '0')} is Locked
          </h1>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            Campaign rooms must be completed in sequential order without skipping. Finish the preceding room first to unlock this room.
          </p>
        </div>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Return to Campaign Rooms
        </button>
      </div>
    );
  }

  const attemptsRemaining = Math.max(0, MAX_ROOM_ATTEMPTS - attemptsUsed);
  const canForfeitCompetitiveRun = !isReplaySession && !hasPriorCompletion && !finalizedSummary;

  return (
    <div className={`space-y-4 ${isMobileViewport ? 'pb-20' : ''}`}>
      <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200 dark:border-slate-800/80">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBack();
              }}
              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Campaign
            </button>
            <span aria-hidden="true">·</span>
            <span className="text-sky-700 dark:text-sky-400 font-semibold font-mono tabular-nums">
              Room {String(room.id).padStart(2, '0')}
            </span>
            <span aria-hidden="true">·</span>
            <span>{room.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span className="truncate">{room.domain}</span>
            {!finalizedSummary && (
              <>
                <span aria-hidden="true">·</span>
                {isReplaySession || hasPriorCompletion ? (
                  <span className="text-emerald-700 dark:text-emerald-300 font-medium">
                    Educational Replay · Official Result Locked
                  </span>
                ) : (
                  <span
                    className={`font-mono tabular-nums font-medium ${
                      attemptsRemaining === 1
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Attempts: {attemptsRemaining} / {MAX_ROOM_ATTEMPTS} left
                  </span>
                )}
              </>
            )}
          </div>
          <h1 className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-snug">
            {room.title}
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isMobileViewport && !finalizedSummary && (
            <>
              <button
                type="button"
                onClick={handleRevealHint}
                disabled={hintsRevealed >= 3 || hintCooldownActive}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-300 dark:border-slate-800 text-amber-700 dark:text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
              </button>

              {canForfeitCompetitiveRun && (
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setForfeitError(null);
                    setShowForfeitConfirm(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  View Solution
                </button>
              )}

              {(isReplaySession || hasPriorCompletion) && (
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setShowSolutionDuringReplay((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  {showSolutionDuringReplay ? 'Back to Replay' : 'Solution & Analysis'}
                </button>
              )}
            </>
          )}

          {!isMobileViewport && (
            <AskGeminiButton
              active={showTutor}
              onClick={() => (showTutor ? handleCloseTutor() : handleOpenTutor())}
            />
          )}

          <div ref={overflowMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setShowOverflowMenu((v) => !v)}
              aria-label="Room actions"
              aria-expanded={showOverflowMenu}
              className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-lg transition-colors"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>

            {showOverflowMenu && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-60 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/90 rounded-xl shadow-xl dark:shadow-2xl py-1.5 z-40"
              >
                <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800/90 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                  <p className="font-mono text-slate-800 dark:text-slate-300">
                    {room.threatIntel.mitreId}
                  </p>
                  <p className="truncate">{room.threatIntel.actorPattern}</p>
                </div>

                {canForfeitCompetitiveRun && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setForfeitError(null);
                      setShowForfeitConfirm(true);
                      setShowOverflowMenu(false);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
                  >
                    <Eye className="w-3.5 h-3.5 text-amber-600 dark:text-amber-300" />
                    View Solution (Forfeits Points)
                  </button>
                )}

                {(isReplaySession || hasPriorCompletion) && !finalizedSummary && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        soundFX.click();
                        setShowSolutionDuringReplay((v) => !v);
                        setShowOverflowMenu(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      {showSolutionDuringReplay ? 'Back to Replay Workspace' : 'View Solution & Analysis'}
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        soundFX.click();
                        setResetSeed((s) => s + 1);
                        setShowOverflowMenu(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                      Reset replay workspace
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Signed-out competitive integrity notice */}
      {!user && !finalizedSummary && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-xs text-slate-700 dark:text-slate-300 shadow-xs dark:shadow-none">
          <span>
            Official Campaign Leaderboard rankings require a signed-in verified account. Local runs enforce the same 3-attempt rule in this browser.
          </span>
          {onRequestSignIn && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onRequestSignIn();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign In for Official Ranking
            </button>
          )}
        </div>
      )}

      {/* Educational replay status bar */}
      {(isReplaySession || hasPriorCompletion) && !finalizedSummary && existingCompletion && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-xs text-slate-700 dark:text-slate-300 shadow-xs dark:shadow-none">
          <span>
            Educational Replay · Official competitive result (
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {isSolvedRoomCompletion(existingCompletion)
                ? `Solved · ${existingCompletion.bestScore.toLocaleString()} pts`
                : 'Unsuccessful · 0 pts'}
            </span>
            ) is permanently locked and will not change.
          </span>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setShowSolutionDuringReplay((v) => !v);
            }}
            className="text-sky-700 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 font-semibold whitespace-nowrap shrink-0"
          >
            {showSolutionDuringReplay ? 'Return to Puzzle Replay' : 'View Solution & Analysis'}
          </button>
        </div>
      )}

      {/* Inline View Solution Forfeit Confirmation (No browser alert/confirm) */}
      {showForfeitConfirm && canForfeitCompetitiveRun && (
        <div
          role="alertdialog"
          aria-labelledby={`forfeit-room-heading-${room.id}`}
          className="rounded-xl border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/25 p-4 space-y-3"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2
                id={`forfeit-room-heading-${room.id}`}
                className="text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Reveal Solution &amp; Forfeit Competitive Points?
              </h2>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                Revealing the solution forfeits competitive points for Room{' '}
                {String(room.id).padStart(2, '0')}. This room will be finalized as{' '}
                <strong className="text-slate-950 dark:text-slate-100">
                  unsuccessful with 0 points
                </strong>
                , the full{' '}
                <strong className="text-slate-950 dark:text-slate-100">
                  Solution &amp; Analysis
                </strong>{' '}
                walkthrough will unlock, and the next sequential room will open. You can still
                replay this room afterward for educational practice without altering the official
                result.
              </p>
              {forfeitError && (
                <p className="text-xs text-rose-700 dark:text-rose-300 pt-1">{forfeitError}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={forfeiting}
              onClick={() => {
                soundFX.click();
                setShowForfeitConfirm(false);
                setForfeitError(null);
              }}
              className="px-3.5 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={forfeiting}
              onClick={() => void handleConfirmViewSolution()}
              className="px-4 py-2 min-h-[38px] text-xs font-semibold bg-rose-500 hover:bg-rose-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {forfeiting ? 'Revealing Solution...' : 'Confirm & Reveal Solution (0 pts)'}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900/55 border border-slate-200 dark:border-slate-800/80 rounded-xl px-4 py-3.5 space-y-2.5 shadow-xs dark:shadow-none">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-xs font-semibold text-sky-700 dark:text-sky-400">
              Investigation Objective
            </h2>
            <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
              {room.objective}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setBriefingExpanded((v) => !v)}
            aria-expanded={briefingExpanded}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white bg-slate-100 dark:bg-slate-950/60 hover:bg-slate-200 dark:hover:bg-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
          <div className="pt-2.5 border-t border-slate-200 dark:border-slate-800/70 space-y-1">
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {room.briefing}
            </p>
          </div>
        )}
      </div>

      {hintsRevealed > 0 && !finalizedSummary && !showSolutionDuringReplay && (
        <div className="bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-amber-800 dark:text-amber-300">
              Optional Hints ({hintsRevealed} of 3 unlocked)
            </span>
            <span className="font-mono text-amber-700 dark:text-amber-400/80 tabular-nums">
              {isReplaySession || hasPriorCompletion
                ? 'Educational Replay (No Score Change)'
                : `-${hintsRevealed * 75} pts deduction`}
            </span>
          </div>
          <div className="space-y-2">
            {room.hints.slice(0, hintsRevealed).map((hint, i) => (
              <p key={hint} className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                <span className="font-mono text-xs text-amber-800 dark:text-amber-300 font-semibold mr-2">
                  Hint {i + 1}:
                </span>
                {hint}
              </p>
            ))}
          </div>
        </div>
      )}

      <div className="min-w-0 space-y-5">
        {finalizedSummary ? (
          <div
            className={`bg-white dark:bg-slate-900 border rounded-xl p-5 sm:p-7 space-y-5 shadow-xs dark:shadow-none ${
              finalizedSummary.outcome === 'solved'
                ? 'border-emerald-300 dark:border-emerald-700/60'
                : 'border-amber-300 dark:border-amber-700/60'
            }`}
          >
            <div className="flex items-start gap-3.5">
              <div
                className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                  finalizedSummary.outcome === 'solved'
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-200 dark:border-emerald-500/40'
                    : 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/40'
                }`}
              >
                {finalizedSummary.outcome === 'solved' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                )}
              </div>
              <div className="space-y-1 min-w-0">
                <p
                  className={`text-xs font-semibold ${
                    finalizedSummary.outcome === 'solved'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {finalizedSummary.isReplay
                    ? `Room ${String(room.id).padStart(2, '0')} Educational Replay Complete`
                    : finalizedSummary.outcome === 'solved'
                    ? `Room ${String(room.id).padStart(2, '0')} Solved`
                    : finalizedSummary.forfeited
                    ? `Room ${String(room.id).padStart(2, '0')} Finalized · Solution Revealed`
                    : `Room ${String(room.id).padStart(2, '0')} Finalized · 3 Attempts Used`}
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                  {finalizedSummary.outcome === 'solved'
                    ? `${room.title} Contained`
                    : `${room.title} — Recorded as Unsuccessful (0 pts)`}
                </h2>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {finalizedSummary.isReplay
                    ? 'Educational replay completed. Your original finalized competitive outcome remains preserved.'
                    : finalizedSummary.outcome === 'solved'
                    ? 'Competitive result finalized. Review the full Solution & Analysis breakdown below or proceed to the next room.'
                    : 'Competitive points for this room are recorded as 0. Review the full Solution & Analysis below, replay for practice, or advance to the next sequential room.'}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {finalizedSummary.isReplay ? 'Official Room Score' : 'Competitive Score'}
                </p>
                <p className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {(finalizedSummary.officialScore ?? finalizedSummary.score).toLocaleString()}
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <p className="text-xs text-slate-500 dark:text-slate-400">Evaluated Attempts</p>
                <p className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {finalizedSummary.evaluatedAttempts} / {MAX_ROOM_ATTEMPTS}
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <p className="text-xs text-slate-500 dark:text-slate-400">Hints Used</p>
                <p className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {finalizedSummary.hintsUsed} / 3
                </p>
              </div>
              <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                <p className="text-xs text-slate-500 dark:text-slate-400">Record Status</p>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1.5">
                  {finalizedSummary.isReplay
                    ? 'Official Result Locked'
                    : finalizedSummary.verified
                    ? 'Verified Official Result'
                    : 'Local Unverified Result'}
                </p>
              </div>
            </div>

            <SolutionAndAnalysisSection
              analysis={buildCampaignSolutionAnalysis(room)}
              variant="standalone"
            />

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={handleStartEducationalReplay}
                className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-transparent text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Replay Room (Educational)
              </button>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-transparent text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
        ) : showSolutionDuringReplay && (isReplaySession || hasPriorCompletion) ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-7 space-y-5 shadow-xs dark:shadow-none">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-sky-700 dark:text-sky-400">
                  Room {String(room.id).padStart(2, '0')} · Finalized Reference
                </p>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-slate-100">
                  Solution &amp; Analysis
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowSolutionDuringReplay(false);
                }}
                className="min-h-[38px] px-3.5 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Return to Educational Replay
              </button>
            </div>

            <SolutionAndAnalysisSection
              analysis={buildCampaignSolutionAnalysis(room)}
              variant="standalone"
            />
          </div>
        ) : (
          renderPuzzle()
        )}
      </div>

      <AskGeminiPanel
        key={`campaign-tutor:room-${room.id}:${uidScope ?? 'guest'}`}
        open={showTutor}
        presentation="drawer"
        challengeType="campaign"
        threadKey={buildCampaignTutorThreadKey(room.id)}
        challengeTitle={room.title}
        domain={room.domain}
        difficulty={room.difficulty}
        roomId={room.id}
        isCompleted={isRoomOutcomeFinalized}
        solvedProof={verifiedSolution ?? undefined}
        revealedHintsCount={hintsRevealed}
        attemptsUsed={attemptsUsed}
        quota={tutorQuota}
        onQuotaUpdate={setTutorQuota}
        onRequestSignIn={onRequestSignIn}
        onClose={handleCloseTutor}
      />

      {isMobileViewport && !showTutor && !virtualKeyboardOpen && (
        <div
          role="region"
          aria-label="Room actions bar"
          className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <div className="flex items-center gap-2 max-w-lg mx-auto">
            {!finalizedSummary && (
              <button
                type="button"
                onClick={handleRevealHint}
                disabled={hintsRevealed >= 3 || hintCooldownActive}
                aria-label={hintsRevealed >= 3 ? 'All Hints Shown' : `Reveal Hint (${hintsRevealed}/3)`}
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-300 dark:border-slate-800 text-amber-700 dark:text-amber-300 rounded-lg transition-colors whitespace-nowrap"
              >
                <Lightbulb className="w-4 h-4 shrink-0" />
                <span>
                  {hintsRevealed >= 3 ? 'All Hints Shown' : `Hint (${hintsRevealed}/3)`}
                </span>
              </button>
            )}

            {canForfeitCompetitiveRun && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setForfeitError(null);
                  setShowForfeitConfirm(true);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-900 hover:bg-slate-200 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Eye className="w-4 h-4 shrink-0" />
                <span>View Solution</span>
              </button>
            )}

            <AskGeminiButton active={showTutor} onClick={handleOpenTutor} />
          </div>
        </div>
      )}
    </div>
  );
}
