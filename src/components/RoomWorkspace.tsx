import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  CloudOff,
  Eye,
  Loader2,
  Lock,
  LogIn,
  MoreHorizontal,
  RotateCcw,
  Save,
  XCircle,
} from 'lucide-react';
import {
  canAccessCampaignRoom,
  isCampaignRoomGuestLocked,
  LOCKED_CTA_BUTTON_CLASS,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import { useAiAssistantActionsOptional } from '../contexts/AiAssistantContext';
import { useAuth } from '../contexts/AuthContext';
import type {
  CampaignRoomOutcome,
  CloudSyncStatus,
  PuzzleSolvePayload,
  PuzzleVerifyResult,
  RoomCompletionRecord,
  RoomDefinition,
  TutorQuotaSummary,
  UnifiedSolutionAnalysis,
} from '../types/game';
import { isSolvedRoomCompletion } from '../utils/achievements';
import {
  isUidStorageWriteAllowed,
  registerPendingSyncWarningProvider,
  subscribeAccountSignOut,
} from '../utils/accountSessionCleanup';
import { fetchAccountEntitlements } from '../utils/dynamicChallenges';
import { generateIdempotencyKey, isTimeoutError } from '../utils/fetchWithTimeout';
import {
  resolveSaveProgressState,
  SAVE_STATUS_LABELS,
  type SaveProgressState,
} from '../utils/saveStatus';
import { soundFX } from '../utils/sound';
import { buildCampaignTutorThreadKey } from '../utils/tutorStorage';
import {
  CampaignApiError,
  clearLocalActiveCampaignRoomState,
  fetchGuestCampaignRoomSolution,
  fetchServerCampaignRoomSolution,
  forfeitGuestCampaignRoom,
  forfeitServerCampaignRoom,
  type GuestVerifyRoomResponse,
  loadCampaignRoomDraftSlots,
  loadLocalActiveCampaignRoomState,
  mergeServerCampaignRoomDraftSlots,
  pickLatestCampaignRoomDraft,
  recordServerCampaignMistake,
  recordServerRoomCompletion,
  revealGuestCampaignHint,
  revealServerCampaignHint,
  saveCampaignRoomDraftWithStatus,
  saveLocalActiveCampaignRoomState,
  saveServerCampaignRoomDraft,
  type CampaignRoomSavedDraft,
  type ServerProgressDTO,
  type ServerVerifiedCompletionResponse,
  startServerCampaignSession,
  verifyGuestCampaignRoom,
} from '../utils/storage';
import { SolutionAndAnalysisSection } from './SolutionAndAnalysisSection';
import {
  ChallengeBriefingAndObjective,
  CloudSyncIndicator,
  FloatingWorkspaceActions,
  InvestigationNotebookSection,
} from './workspace';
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

const AskGeminiPanel = lazy(() =>
  import('./AskGeminiPanel').then((m) => ({ default: m.AskGeminiPanel }))
);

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
  solutionProof?: string | null;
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
  solutionProof?: string | null;
}

export type CampaignRoomLaunchMode = 'play' | 'review' | 'replay' | 'resume-replay';

interface Props {
  room: RoomDefinition;
  callsign?: string;
  muted?: boolean;
  onToggleMute?: () => void;
  onBack: () => void;
  onBackHome?: () => void;
  onReadIntel: (intelId: string) => void;
  onCompleteRoom: (result: RoomCompletionCallbackPayload) => string[];
  onGoNextRoom: (nextRoomId: number) => void;
  onOpenLeaderboard: () => void;
  existingCompletion?: RoomCompletionRecord | null;
  isRoomCompletedPreviously?: boolean;
  launchMode?: CampaignRoomLaunchMode;
  progressReadOnly?: boolean;
  onRequestSignIn?: () => void;
  cloudSyncStatus?: CloudSyncStatus;
  cloudSyncError?: string | null;
  cloudSyncTitle?: string;
  onRetryCloudSync?: () => void;
}

export function RoomWorkspace({
  room,
  callsign,
  onBack,
  onBackHome,
  onReadIntel,
  onCompleteRoom,
  onGoNextRoom,
  onOpenLeaderboard,
  existingCompletion = null,
  isRoomCompletedPreviously = false,
  launchMode = 'play',
  progressReadOnly = false,
  onRequestSignIn,
  cloudSyncStatus = 'idle',
  cloudSyncError,
  cloudSyncTitle,
  onRetryCloudSync,
}: Props) {
  const assistantActions = useAiAssistantActionsOptional();
  const isGlobalHostActive = assistantActions.isGlobalHostActive;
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
  const hasPriorCompletionRef = useRef(hasPriorCompletion);
  hasPriorCompletionRef.current = hasPriorCompletion;
  const existingCompletionRef = useRef(existingCompletion);
  existingCompletionRef.current = existingCompletion;

  const activeLaunchModeRef = useRef<CampaignRoomLaunchMode>(launchMode);

  const [hintsRevealed, setHintsRevealed] = useState<number>(() => {
    if (launchMode === 'replay') return 0;
    const slots = loadCampaignRoomDraftSlots(room.id, uidScope);
    if (launchMode === 'review' && existingCompletion) return existingCompletion.hintsUsed ?? 0;
    if (hasPriorCompletion) {
      return slots.replayDraft && slots.replayDraft.completed !== true
        ? slots.replayDraft.hintsRevealed ?? 0
        : 0;
    }
    return loadLocalActiveCampaignRoomState(room.id, uidScope).hintsRevealed;
  });
  const [attemptsUsed, setAttemptsUsed] = useState<number>(() => {
    if (launchMode === 'replay') return 0;
    const slots = loadCampaignRoomDraftSlots(room.id, uidScope);
    if (launchMode === 'review' && existingCompletion) {
      return existingCompletion.evaluatedAttempts ?? existingCompletion.attempts ?? 0;
    }
    if (hasPriorCompletion) {
      return slots.replayDraft && slots.replayDraft.completed !== true
        ? slots.replayDraft.attemptsUsed ?? 0
        : 0;
    }
    return loadLocalActiveCampaignRoomState(room.id, uidScope).attemptsUsed;
  });
  const [isReplaySession, setIsReplaySession] = useState<boolean>(
    launchMode === 'replay' || launchMode === 'resume-replay' || hasPriorCompletion
  );
  const [investigationNotes, setInvestigationNotes] = useState<string>(() => {
    if (launchMode === 'replay') return '';
    const slots = loadCampaignRoomDraftSlots(room.id, uidScope);
    if (launchMode === 'review') {
      return pickLatestCampaignRoomDraft(slots)?.notes ?? '';
    }
    if (hasPriorCompletion) {
      return slots.replayDraft && slots.replayDraft.completed !== true
        ? slots.replayDraft.notes ?? ''
        : '';
    }
    return slots.officialDraft && slots.officialDraft.completed !== true
      ? slots.officialDraft.notes ?? ''
      : '';
  });
  const [notesSyncState, setNotesSyncState] = useState<SaveProgressState>('idle');
  const [showForfeitConfirm, setShowForfeitConfirm] = useState(false);
  const [forfeiting, setForfeiting] = useState(false);
  const [forfeitError, setForfeitError] = useState<string | null>(null);

  const [showOverflowMenu, setShowOverflowMenu] = useState(false);
  const [resetSeed, setResetSeed] = useState(0);
  const resetSeedRoomIdRef = useRef<number | null>(null);
  const [hydrationSeed, setHydrationSeed] = useState(0);
  const [campaignSessionId, setCampaignSessionId] = useState<string | null>(null);
  const [roomLockedOnServer, setRoomLockedOnServer] = useState(false);
  const [campaignSaveState, setCampaignSaveState] = useState<SaveProgressState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showStandaloneAssistant, setShowStandaloneAssistant] = useState(false);
  const [hasOpenedStandaloneAssistant, setHasOpenedStandaloneAssistant] = useState(false);
  const [standaloneQuota, setStandaloneQuota] = useState<TutorQuotaSummary | null>(null);
  const latestPuzzleDraftRef = useRef<Record<string, unknown>>({});
  const investigationNotesRef = useRef(investigationNotes);
  investigationNotesRef.current = investigationNotes;
  const lastSavedSignatureRef = useRef<string | null>(null);
  const baselineDraftSignatureRef = useRef<{ key: string; sig: string } | null>(null);
  const hasUserEditedSinceMountRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const draftSaveSeqRef = useRef(0);
  const mountedScopeRef = useRef<{ roomId: number; uidScope: string | null }>({
    roomId: room.id,
    uidScope,
  });
  mountedScopeRef.current = { roomId: room.id, uidScope };
  const isReplaySessionRef = useRef(isReplaySession);
  isReplaySessionRef.current = isReplaySession;
  const puzzleRenderKey = `${room.id}-${uidScope ?? 'guest'}-${resetSeed}-${hydrationSeed}-${launchMode}`;
  const puzzleRenderKeyRef = useRef(puzzleRenderKey);
  puzzleRenderKeyRef.current = puzzleRenderKey;

  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const forfeitDialogRef = useRef<HTMLDivElement | null>(null);
  const finalizedSectionRef = useRef<HTMLElement | null>(null);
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
  const lockedOfficialRecordRef = useRef<
    Record<number, { bestScore: number; outcome: CampaignRoomOutcome; verified: boolean }>
  >({});
  const [revealedHints, setRevealedHints] = useState<string[]>([]);
  const [solutionAnalysis, setSolutionAnalysis] = useState<UnifiedSolutionAnalysis | null>(null);
  const [loadingSolution, setLoadingSolution] = useState(false);
  const [guestSolutionProof, setGuestSolutionProof] = useState<string | null>(
    () => existingCompletion?.solutionProof ?? null
  );

  useEffect(() => {
    if (isGlobalHostActive || !showStandaloneAssistant) return;
    setHasOpenedStandaloneAssistant(true);
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const curUser = user;
        const token =
          curUser && curUser.emailVerified ? await getFreshTokenRef.current().catch(() => null) : null;
        if (cancelled) return;
        const ent = await fetchAccountEntitlements(token, controller.signal);
        if (!cancelled && ent?.tutorQuota) {
          setStandaloneQuota(ent.tutorQuota);
        }
      } catch {
        // Non-blocking: Campaign workspace and AI Assistant remain usable if entitlement fetch fails.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isGlobalHostActive, showStandaloneAssistant, user]);

  const buildDraftSignature = (puzzleState: Record<string, unknown>, notes: string): string => {
    try {
      return JSON.stringify({ puzzleState, notes });
    } catch {
      return `${Date.now()}:${notes.length}`;
    }
  };

  const buildReviewSummary = (
    comp: RoomCompletionRecord | null | undefined,
    fallback?: { bestScore: number; outcome: CampaignRoomOutcome; verified: boolean } | null
  ): FinalizedRoomSummary => {
    const score = comp?.bestScore ?? fallback?.bestScore ?? 0;
    const outcome: CampaignRoomOutcome =
      comp?.outcome ??
      fallback?.outcome ??
      (score === 0 ? 'unsuccessful' : 'solved');
    const verified = Boolean(comp?.verified ?? fallback?.verified);
    return {
      outcome,
      score,
      hintsUsed: comp?.hintsUsed ?? 0,
      evaluatedAttempts: comp?.evaluatedAttempts ?? comp?.attempts ?? 0,
      forfeited: Boolean(comp?.forfeited),
      verified,
      isReplay: false,
      officialScore: score,
      officialOutcome: outcome,
      newAchievements: [],
      solutionProof: comp?.solutionProof ?? null,
    };
  };

  const persistCampaignDraft = useCallback(
    (options?: {
      completed?: boolean;
      isReplayOverride?: boolean;
      hintsOverride?: number;
      attemptsOverride?: number;
      puzzleStateOverride?: Record<string, unknown>;
      notesOverride?: string;
      scopeOverride?: string | null;
      syncToServer?: boolean;
    }): {
      saved: CampaignRoomSavedDraft;
      localOk: boolean;
      localError?: string;
      requiresServer: boolean;
      seq: number;
      targetScope: string | null;
      epochAtSave: number;
      serverPromise: Promise<{ serverOk: boolean; stale?: boolean; error?: string | null }>;
    } => {
      const targetScope =
        options?.scopeOverride !== undefined ? options.scopeOverride : uidScopeRef.current;
      const targetRoomId = mountedScopeRef.current.roomId;
      const targetIsReplay =
        options?.isReplayOverride !== undefined
          ? options.isReplayOverride
          : Boolean(isReplaySessionRef.current || hasPriorCompletionRef.current);
      const snapshot = { ...(options?.puzzleStateOverride ?? latestPuzzleDraftRef.current) };
      const notesSnapshot =
        options?.notesOverride !== undefined ? options.notesOverride : investigationNotesRef.current;
      const hintsSnapshot =
        options?.hintsOverride !== undefined ? options.hintsOverride : hintsRevealedRef.current;
      const attemptsSnapshot =
        options?.attemptsOverride !== undefined ? options.attemptsOverride : attemptsUsedRef.current;

      const localResult = saveCampaignRoomDraftWithStatus(
        targetRoomId,
        {
          puzzleState: snapshot,
          notes: notesSnapshot,
          isReplay: targetIsReplay,
          completed: Boolean(options?.completed),
          hintsRevealed: hintsSnapshot,
          attemptsUsed: attemptsSnapshot,
        },
        targetScope
      );
      const saved = localResult.saved;
      const localOk = localResult.ok;

      if (localOk) {
        lastSavedSignatureRef.current = buildDraftSignature(snapshot, notesSnapshot);
      }

      const activeUid = uidScopeRef.current;
      const shouldSyncServer =
        options?.syncToServer !== false && Boolean(activeUid && targetScope === activeUid);
      const seq = ++draftSaveSeqRef.current;
      const epochAtSave = authEpochRef.current;
      if (!shouldSyncServer) {
        return {
          saved,
          localOk,
          localError: localResult.error,
          requiresServer: false,
          seq,
          targetScope,
          epochAtSave,
          serverPromise: Promise.resolve({ serverOk: false }),
        };
      }

      const serverPromise = (async (): Promise<{
        serverOk: boolean;
        stale?: boolean;
        error?: string | null;
      }> => {
        try {
          const token = await getFreshTokenRef.current();
          if (
            !token ||
            !isMountedRef.current ||
            authEpochRef.current !== epochAtSave ||
            uidScopeRef.current !== targetScope ||
            seq !== draftSaveSeqRef.current
          ) {
            return {
              serverOk: false,
              stale: !token ? false : true,
              error: !token ? 'Authentication session expired. Sign in to sync progress.' : null,
            };
          }
          const serverRes = await saveServerCampaignRoomDraft(
            targetRoomId,
            {
              puzzleState: saved.puzzleState,
              notes: saved.notes,
              isReplay: saved.isReplay,
              completed: Boolean(saved.completed),
              hintsRevealed: saved.hintsRevealed,
              attemptsUsed: saved.attemptsUsed,
              updatedAt: saved.updatedAt,
            },
            token
          );
          if (!serverRes) {
            return { serverOk: false, error: 'Unable to save progress to server.' };
          }
          if (serverRes.officialLocked && !saved.isReplay) {
            return { serverOk: false, error: 'Official room record is already finalized.' };
          }
          if (serverRes.stale) {
            return {
              serverOk: false,
              stale: true,
              error: 'A newer draft version already exists on the server.',
            };
          }
          return { serverOk: true, stale: false, error: null };
        } catch (err) {
          return {
            serverOk: false,
            error: err instanceof Error ? err.message : 'Unable to save progress to server.',
          };
        }
      })();

      return {
        saved,
        localOk,
        localError: localResult.error,
        requiresServer: true,
        seq,
        targetScope,
        epochAtSave,
        serverPromise,
      };
    },
    []
  );

  const progressReadOnlyRef = useRef(progressReadOnly);
  progressReadOnlyRef.current = progressReadOnly;

  const scheduleAutoSave = useCallback(() => {
    if (finalizedGuardRef.current || progressReadOnlyRef.current) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    setNotesSyncState('saving');
    setSaveError(null);
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      if (finalizedGuardRef.current || progressReadOnlyRef.current || !hasUserEditedSinceMountRef.current) return;
      const result = persistCampaignDraft({ completed: false });
      if (!result.requiresServer) {
        if (isMountedRef.current && result.seq === draftSaveSeqRef.current) {
          const nextState = resolveSaveProgressState({
            requiresCloud: false,
            localOk: result.localOk,
            cloudOk: false,
          });
          setNotesSyncState(nextState);
          setSaveError(result.localOk ? null : result.localError || 'Unable to save progress locally.');
        }
        return;
      }
      void result.serverPromise.then(({ serverOk, stale, error }) => {
        if (
          stale ||
          !isMountedRef.current ||
          authEpochRef.current !== result.epochAtSave ||
          uidScopeRef.current !== result.targetScope ||
          result.seq !== draftSaveSeqRef.current
        ) {
          return;
        }
        if (serverOk) {
          lastSavedSignatureRef.current = buildDraftSignature(
            result.saved.puzzleState,
            result.saved.notes ?? ''
          );
          setSaveError(null);
        } else {
          setSaveError(
            [result.localError, error].filter(Boolean).join(' ') ||
              'Unable to save progress to server.'
          );
        }
        setNotesSyncState(
          resolveSaveProgressState({
            requiresCloud: true,
            localOk: result.localOk,
            cloudOk: serverOk,
          })
        );
      });
    }, 600);
  }, [persistCampaignDraft]);

  const suppressUnmountFlushRef = useRef(false);

  useEffect(() => {
    return subscribeAccountSignOut((event) => {
      if (event.outgoingUid && uidScopeRef.current && event.outgoingUid !== uidScopeRef.current) {
        return;
      }
      suppressUnmountFlushRef.current = true;
      authEpochRef.current += 1;
      forfeitOpIdRef.current += 1;
      verifyOpIdRef.current += 1;
      hintOpIdRef.current += 1;
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      if (hintCooldownTimerRef.current !== null) {
        window.clearTimeout(hintCooldownTimerRef.current);
        hintCooldownTimerRef.current = null;
      }
    });
  }, []);

  useEffect(() => {
    const uid = uidScopeRef.current;
    if (!uid) return;
    return registerPendingSyncWarningProvider('campaign-workspace', () => {
      if (
        notesSyncState === 'saved_local_pending_cloud' ||
        notesSyncState === 'failed' ||
        Boolean(saveError)
      ) {
        return {
          source: 'campaign',
          detail: 'Your latest Campaign room answers or notes failed to sync to your cloud account.',
          failed: true,
        };
      }
      if (notesSyncState === 'saving' || autoSaveTimerRef.current !== null) {
        return {
          source: 'campaign',
          detail: 'Campaign room answers or notes are still saving to your cloud account.',
          failed: false,
        };
      }
      return null;
    });
  }, [notesSyncState, saveError, user?.uid]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
        if (
          !suppressUnmountFlushRef.current &&
          isUidStorageWriteAllowed(uidScopeRef.current) &&
          hasUserEditedSinceMountRef.current &&
          !finalizedGuardRef.current
        ) {
          persistCampaignDraft({ completed: false, syncToServer: true });
        }
      }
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
  }, [persistCampaignDraft]);

  const verifiedResultRef = useRef<{
    roomId: number;
    data: ServerVerifiedCompletionResponse;
  } | null>(null);
  const guestVerifiedResultRef = useRef<{
    roomId: number;
    data: GuestVerifyRoomResponse;
  } | null>(null);
  const campaignSessionIdRef = useRef<string | null>(campaignSessionId);
  campaignSessionIdRef.current = campaignSessionId;
  const sessionInitPromiseRef = useRef<Promise<string | null> | null>(null);

  const [finalizedSummary, setFinalizedSummary] = useState<FinalizedRoomSummary | null>(null);

  // Reset per-room state when switching rooms, accounts, launchMode, or starting an educational replay
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    const epoch = ++authEpochRef.current;
    forfeitOpIdRef.current += 1;
    verifyOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    pendingVerifyKeyRef.current = null;
    pendingForfeitKeyRef.current = null;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (hintCooldownTimerRef.current !== null) {
      window.clearTimeout(hintCooldownTimerRef.current);
      hintCooldownTimerRef.current = null;
    }
    revealingHintRef.current = false;
    lastHintRevealAtRef.current = 0;
    setHintCooldownActive(false);

    const scopeAtEffect = uidScope;
    const isFreshReplayClick = resetSeed > 0 && resetSeedRoomIdRef.current === room.id;
    const effectiveMode: CampaignRoomLaunchMode = isFreshReplayClick ? 'replay' : launchMode;
    activeLaunchModeRef.current = effectiveMode;

    const prior =
      Boolean(completedInCurrentMountRef.current[room.id]) ||
      (user
        ? Boolean(existingCompletionRef.current?.verified === true)
        : Boolean(existingCompletionRef.current || isRoomCompletedPreviously));

    const slotsAtEnter = loadCampaignRoomDraftSlots(room.id, scopeAtEffect);
    const unfinishedReplay =
      slotsAtEnter.replayDraft && slotsAtEnter.replayDraft.completed !== true
        ? slotsAtEnter.replayDraft
        : null;
    const unfinishedOfficial =
      slotsAtEnter.officialDraft && slotsAtEnter.officialDraft.completed !== true
        ? slotsAtEnter.officialDraft
        : null;

    hasUserEditedSinceMountRef.current = false;
    baselineDraftSignatureRef.current = null;
    lastSavedSignatureRef.current = null;
    setCampaignSaveState('idle');
    setNotesSyncState('idle');
    setSaveError(null);
    setShowForfeitConfirm(false);
    setForfeiting(false);
    setForfeitError(null);
    setCampaignSessionId(null);
    campaignSessionIdRef.current = null;
    sessionInitPromiseRef.current = null;
    setRoomLockedOnServer(false);
    verifiedResultRef.current = null;
    guestVerifiedResultRef.current = null;
    setRevealedHints([]);
    setSolutionAnalysis(null);
    setLoadingSolution(false);
    setGuestSolutionProof(existingCompletionRef.current?.solutionProof ?? null);
    forfeitingRef.current = false;
    verifyingRef.current = false;

    let initialHintsForGuestHydration = 0;

    if (effectiveMode === 'review' && (prior || existingCompletionRef.current)) {
      const reviewDraft = pickLatestCampaignRoomDraft(slotsAtEnter);
      const lockedComp = existingCompletionRef.current ?? null;
      const lockedFallback = lockedOfficialRecordRef.current[room.id] ?? null;
      finalizedGuardRef.current = true;
      setIsReplaySession(false);
      isReplaySessionRef.current = false;
      const reviewHints = lockedComp?.hintsUsed ?? 0;
      initialHintsForGuestHydration = reviewHints;
      setHintsRevealed(reviewHints);
      setAttemptsUsed(lockedComp?.evaluatedAttempts ?? lockedComp?.attempts ?? 0);
      setInvestigationNotes(reviewDraft?.notes ?? '');
      investigationNotesRef.current = reviewDraft?.notes ?? '';
      setFinalizedSummary(buildReviewSummary(lockedComp, lockedFallback));
    } else if (effectiveMode === 'replay') {
      finalizedGuardRef.current = false;
      setIsReplaySession(true);
      isReplaySessionRef.current = true;
      setHintsRevealed(0);
      setAttemptsUsed(0);
      setInvestigationNotes('');
      investigationNotesRef.current = '';
      setFinalizedSummary(null);
    } else if (effectiveMode === 'resume-replay' || (prior && unfinishedReplay)) {
      finalizedGuardRef.current = false;
      setIsReplaySession(true);
      isReplaySessionRef.current = true;
      const replayHints = unfinishedReplay?.hintsRevealed ?? 0;
      const replayAttempts = unfinishedReplay?.attemptsUsed ?? 0;
      initialHintsForGuestHydration = replayHints;
      setHintsRevealed(replayHints);
      setAttemptsUsed(replayAttempts);
      setInvestigationNotes(unfinishedReplay?.notes ?? '');
      investigationNotesRef.current = unfinishedReplay?.notes ?? '';
      setFinalizedSummary(null);
    } else if (prior) {
      // Completed room opened without unfinished replay -> start fresh replay without deleting prior records.
      finalizedGuardRef.current = false;
      setIsReplaySession(true);
      isReplaySessionRef.current = true;
      setHintsRevealed(0);
      setAttemptsUsed(0);
      setInvestigationNotes('');
      investigationNotesRef.current = '';
      setFinalizedSummary(null);
    } else {
      const localActive = loadLocalActiveCampaignRoomState(room.id, scopeAtEffect);
      finalizedGuardRef.current = false;
      setIsReplaySession(false);
      isReplaySessionRef.current = false;
      const mergedHints = Math.max(localActive.hintsRevealed, unfinishedOfficial?.hintsRevealed ?? 0);
      initialHintsForGuestHydration = mergedHints;
      setHintsRevealed(mergedHints);
      setAttemptsUsed(Math.max(localActive.attemptsUsed, unfinishedOfficial?.attemptsUsed ?? 0));
      setInvestigationNotes(unfinishedOfficial?.notes ?? '');
      investigationNotesRef.current = unfinishedOfficial?.notes ?? '';
      setFinalizedSummary(null);
    }

    if (!user) {
      if (
        initialHintsForGuestHydration > 0 &&
        !isCampaignRoomGuestLocked(false, room.id)
      ) {
        let guestCancelled = false;
        void revealGuestCampaignHint(room.id, initialHintsForGuestHydration)
          .then((res) => {
            if (
              !guestCancelled &&
              authEpochRef.current === epoch &&
              uidScopeRef.current === scopeAtEffect &&
              res?.revealedHints
            ) {
              setRevealedHints(res.revealedHints);
            }
          })
          .catch(() => {});
        return () => {
          guestCancelled = true;
        };
      }
      return;
    }

    let cancelled = false;
    const initSession = async (): Promise<string | null> => {
      if (progressReadOnlyRef.current) return null;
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
        if (Array.isArray(started.revealedHints) && started.revealedHints.length > 0) {
          setRevealedHints(started.revealedHints);
        }

        const prevLatestMs = Date.parse(pickLatestCampaignRoomDraft(slotsAtEnter)?.updatedAt ?? '') || 0;
        const prevReplayMs = Date.parse(slotsAtEnter.replayDraft?.updatedAt ?? '') || 0;
        const prevOfficialMs = Date.parse(slotsAtEnter.officialDraft?.updatedAt ?? '') || 0;

        if (started.roomDrafts) {
          mergeServerCampaignRoomDraftSlots(started.roomDrafts, scopeAtEffect);
        }
        const mergedSlots = loadCampaignRoomDraftSlots(room.id, scopeAtEffect);

        if (effectiveMode === 'review') {
          const mergedLatest = pickLatestCampaignRoomDraft(mergedSlots);
          const mergedLatestMs = Date.parse(mergedLatest?.updatedAt ?? '') || 0;
          if (mergedLatest && mergedLatestMs > prevLatestMs) {
            setInvestigationNotes(mergedLatest.notes ?? '');
            investigationNotesRef.current = mergedLatest.notes ?? '';
            setHydrationSeed((s) => s + 1);
          }
          const reviewHintCount = existingCompletionRef.current?.hintsUsed ?? 0;
          if (
            reviewHintCount > (started.revealedHints?.length ?? 0) &&
            started.sessionId
          ) {
            const hydrated = await revealServerCampaignHint(started.sessionId, token, {
              targetHintsRevealed: reviewHintCount,
            }).catch(() => null);
            if (!cancelled && hydrated?.revealedHints) {
              setRevealedHints(hydrated.revealedHints);
            }
          }
        } else if (effectiveMode === 'replay') {
          setIsReplaySession(true);
          isReplaySessionRef.current = true;
          clearLocalActiveCampaignRoomState(room.id, scopeAtEffect);
        } else if (started.isReplay || effectiveMode === 'resume-replay') {
          setIsReplaySession(true);
          isReplaySessionRef.current = true;
          const mergedUnfinishedReplay =
            mergedSlots.replayDraft && mergedSlots.replayDraft.completed !== true
              ? mergedSlots.replayDraft
              : null;
          const mergedReplayMs = Date.parse(mergedUnfinishedReplay?.updatedAt ?? '') || 0;
          const targetReplayHints =
            mergedUnfinishedReplay && !hasUserEditedSinceMountRef.current && mergedReplayMs > prevReplayMs
              ? mergedUnfinishedReplay.hintsRevealed ?? 0
              : initialHintsForGuestHydration;
          if (mergedUnfinishedReplay && !hasUserEditedSinceMountRef.current && mergedReplayMs > prevReplayMs) {
            setHintsRevealed(mergedUnfinishedReplay.hintsRevealed ?? 0);
            setAttemptsUsed(mergedUnfinishedReplay.attemptsUsed ?? 0);
            setInvestigationNotes(mergedUnfinishedReplay.notes ?? '');
            investigationNotesRef.current = mergedUnfinishedReplay.notes ?? '';
            setHydrationSeed((s) => s + 1);
          }
          if (
            targetReplayHints > (started.revealedHints?.length ?? 0) &&
            started.sessionId
          ) {
            const hydrated = await revealServerCampaignHint(started.sessionId, token, {
              targetHintsRevealed: targetReplayHints,
            }).catch(() => null);
            if (!cancelled && hydrated?.revealedHints) {
              setRevealedHints(hydrated.revealedHints);
            }
          }
          clearLocalActiveCampaignRoomState(room.id, scopeAtEffect);
        } else {
          const localActive = loadLocalActiveCampaignRoomState(room.id, scopeAtEffect);
          const mergedUnfinishedOfficial =
            mergedSlots.officialDraft && mergedSlots.officialDraft.completed !== true
              ? mergedSlots.officialDraft
              : null;
          const syncedHints = Math.max(
            localActive.hintsRevealed,
            started.hintsRevealed ?? 0,
            mergedUnfinishedOfficial?.hintsRevealed ?? 0
          );
          const syncedAttempts = Math.max(
            localActive.attemptsUsed,
            started.attemptsUsed ?? 0,
            mergedUnfinishedOfficial?.attemptsUsed ?? 0
          );
          setHintsRevealed(syncedHints);
          setAttemptsUsed(syncedAttempts);
          if (
            syncedHints > (started.revealedHints?.length ?? 0) &&
            started.sessionId
          ) {
            const hydrated = await revealServerCampaignHint(started.sessionId, token, {
              targetHintsRevealed: syncedHints,
            }).catch(() => null);
            if (!cancelled && hydrated?.revealedHints) {
              setRevealedHints(hydrated.revealedHints);
            }
          }
          saveLocalActiveCampaignRoomState(
            room.id,
            {
              hintsRevealed: syncedHints,
              attemptsUsed: syncedAttempts,
            },
            scopeAtEffect
          );
          const mergedOfficialMs = Date.parse(mergedUnfinishedOfficial?.updatedAt ?? '') || 0;
          if (
            mergedUnfinishedOfficial &&
            !hasUserEditedSinceMountRef.current &&
            mergedOfficialMs > prevOfficialMs
          ) {
            setInvestigationNotes(mergedUnfinishedOfficial.notes ?? '');
            investigationNotesRef.current = mergedUnfinishedOfficial.notes ?? '';
            setHydrationSeed((s) => s + 1);
          }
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
  }, [room.id, resetSeed, uidScope, launchMode]);

  // Fetch solutionAnalysis on review mount or when missing from a finalized state
  useEffect(() => {
    if (!finalizedSummary || solutionAnalysis) return;
    if (isCampaignRoomGuestLocked(Boolean(user), room.id)) return;
    let cancelled = false;
    setLoadingSolution(true);
    void (async () => {
      try {
        if (user) {
          const token = await getFreshTokenRef.current();
          if (!token || cancelled) return;
          const loaded = await fetchServerCampaignRoomSolution(room.id, token);
          if (!cancelled && loaded) {
            setSolutionAnalysis(loaded);
          }
        } else {
          const proof =
            finalizedSummary.solutionProof ??
            guestSolutionProof ??
            existingCompletionRef.current?.solutionProof ??
            null;
          const loaded = await fetchGuestCampaignRoomSolution(room.id, proof);
          if (!cancelled && loaded.solutionAnalysis) {
            setSolutionAnalysis(loaded.solutionAnalysis);
            if (loaded.solutionProof) {
              setGuestSolutionProof(loaded.solutionProof);
            }
          }
        }
      } catch {
        // Non-blocking: finalized summary still renders cleanly
      } finally {
        if (!cancelled) {
          setLoadingSolution(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [finalizedSummary, solutionAnalysis, user, room.id, guestSolutionProof]);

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
    if (!showForfeitConfirm) return;
    const timer = window.setTimeout(() => {
      forfeitDialogRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [showForfeitConfirm]);

  useEffect(() => {
    if (!finalizedSummary) return;
    if (!isReplaySession && (activeLaunchModeRef.current === 'review' || launchMode === 'review')) {
      return;
    }
    const timer = window.setTimeout(() => {
      finalizedSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 50);
    return () => window.clearTimeout(timer);
  }, [finalizedSummary, isReplaySession, launchMode]);

  const finalizeUnsuccessfulCompetitiveRun = (params: {
    evaluatedAttempts: number;
    hintsUsed: number;
    forfeited: boolean;
    verified: boolean;
    serverProgress?: ServerProgressDTO;
    leaderboardRank?: number | null;
    solutionAnalysis?: UnifiedSolutionAnalysis | null;
    solutionProof?: string | null;
  }) => {
    if (finalizedGuardRef.current) return;
    finalizedGuardRef.current = true;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    completedInCurrentMountRef.current[room.id] = true;
    clearLocalActiveCampaignRoomState(room.id, uidScopeRef.current);
    persistCampaignDraft({
      completed: true,
      isReplayOverride: false,
      hintsOverride: params.hintsUsed,
      attemptsOverride: params.evaluatedAttempts,
      syncToServer: true,
    });
    onReadIntel(room.threatIntel.id);

    if (params.solutionAnalysis) {
      setSolutionAnalysis(params.solutionAnalysis);
    }
    if (params.solutionProof) {
      setGuestSolutionProof(params.solutionProof);
    }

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
      solutionProof: params.solutionProof,
    });

    lockedOfficialRecordRef.current[room.id] = {
      bestScore: 0,
      outcome: 'unsuccessful',
      verified: params.verified,
    };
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
      solutionProof: params.solutionProof ?? null,
    });
  };

  const handleRevealHint = () => {
    if (progressReadOnly) return;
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
    const isFreshRequestScope = () =>
      isMountedRef.current &&
      hintOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;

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
    hasUserEditedSinceMountRef.current = true;
    persistCampaignDraft({
      completed: false,
      hintsOverride: nextHints,
      scopeOverride: scopeAtStart,
    });

    const isGuestLocked = !user && isCampaignRoomGuestLocked(false, room.id);
    let cooldownDone = false;
    let requestDone = isGuestLocked;
    const maybeReleaseLock = () => {
      if (cooldownDone && requestDone && isFreshRequestScope()) {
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

    if (user) {
      const idempotencyKey = generateIdempotencyKey(`chint_${room.id}_${nextHints}`);
      void (async () => {
        try {
          const token = await getFreshToken();
          if (!isFreshRequestScope() || !token) return;
          let targetSessionId = campaignSessionIdRef.current;
          if (!targetSessionId && sessionInitPromiseRef.current) {
            targetSessionId = await sessionInitPromiseRef.current.catch(() => null);
          }
          if (!targetSessionId) {
            const started = await startServerCampaignSession(room.id, token).catch(() => null);
            if (started?.sessionId && isFreshRequestScope()) {
              targetSessionId = started.sessionId;
              campaignSessionIdRef.current = targetSessionId;
              setCampaignSessionId(targetSessionId);
            }
          }
          if (!targetSessionId || !isFreshRequestScope()) return;
          const res = await revealServerCampaignHint(targetSessionId, token, {
            targetHintsRevealed: nextHints,
            idempotencyKey,
          });
          if (isFreshRequestScope() && res?.revealedHints) {
            setRevealedHints(res.revealedHints);
          }
        } catch {
          // Non-blocking fallback
        } finally {
          requestDone = true;
          maybeReleaseLock();
        }
      })();
      return;
    }

    if (!isGuestLocked) {
      void revealGuestCampaignHint(room.id, nextHints)
        .then((res) => {
          if (isFreshRequestScope() && res?.revealedHints) {
            setRevealedHints(res.revealedHints);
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
      hasUserEditedSinceMountRef.current = true;
      persistCampaignDraft({
        completed: false,
        isReplayOverride: true,
        attemptsOverride: nextLocalAttempts,
        scopeOverride: scopeAtStart,
      });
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
    if (nextLocalAttempts < MAX_ROOM_ATTEMPTS) {
      hasUserEditedSinceMountRef.current = true;
      persistCampaignDraft({
        completed: false,
        isReplayOverride: false,
        attemptsOverride: nextLocalAttempts,
        scopeOverride: scopeAtStart,
        syncToServer: Boolean(user),
      });
    }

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
                solutionAnalysis: serverRes.solutionAnalysis,
              });
              return;
            }
            saveLocalActiveCampaignRoomState(
              room.id,
              { attemptsUsed: serverRes.attemptsUsed },
              scopeAtStart
            );
            persistCampaignDraft({
              completed: false,
              isReplayOverride: false,
              attemptsOverride: serverRes.attemptsUsed,
              scopeOverride: scopeAtStart,
              syncToServer: true,
            });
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
    if (progressReadOnly || forfeitingRef.current || forfeiting || finalizedGuardRef.current) return;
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
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      forfeitingRef.current = true;
      setForfeiting(true);
      try {
        let fetchedAnalysis: UnifiedSolutionAnalysis | null = null;
        let fetchedProof: string | null = guestSolutionProof;
        if (user) {
          const token = await getFreshTokenRef.current();
          if (token && isCurrentForfeitOp()) {
            fetchedAnalysis = await fetchServerCampaignRoomSolution(room.id, token).catch(() => null);
          }
        } else {
          const res = await forfeitGuestCampaignRoom(room.id, { isReplay: true }).catch(() => null);
          if (res && isCurrentForfeitOp()) {
            fetchedAnalysis = res.solutionAnalysis;
            fetchedProof = res.solutionProof ?? fetchedProof;
          }
        }
        if (!isCurrentForfeitOp()) return;

        finalizedGuardRef.current = true;
        const persistResult = persistCampaignDraft({
          completed: true,
          isReplayOverride: true,
          hintsOverride: hintsRevealedRef.current,
          attemptsOverride: attemptsUsedRef.current,
          scopeOverride: scopeAtStart,
          syncToServer: true,
        });
        if (!persistResult.requiresServer) {
          if (isCurrentForfeitOp() && persistResult.seq === draftSaveSeqRef.current) {
            const nextState = resolveSaveProgressState({
              requiresCloud: false,
              localOk: persistResult.localOk,
              cloudOk: false,
            });
            setNotesSyncState(nextState);
            setSaveError(
              nextState === 'saved'
                ? null
                : persistResult.localError || 'Unable to save progress in browser storage.'
            );
          }
        } else {
          void persistResult.serverPromise.then(({ serverOk, stale, error }) => {
            if (
              stale ||
              !isMountedRef.current ||
              authEpochRef.current !== persistResult.epochAtSave ||
              uidScopeRef.current !== persistResult.targetScope ||
              persistResult.seq !== draftSaveSeqRef.current
            ) {
              return;
            }
            const nextState = resolveSaveProgressState({
              requiresCloud: true,
              localOk: persistResult.localOk,
              cloudOk: serverOk,
            });
            setNotesSyncState(nextState);
            setSaveError(
              nextState === 'saved'
                ? null
                : error || persistResult.localError || 'Unable to save progress to server.'
            );
          });
        }
        if (fetchedAnalysis) {
          setSolutionAnalysis(fetchedAnalysis);
        }
        if (fetchedProof) {
          setGuestSolutionProof(fetchedProof);
        }
        const lockedRec = existingCompletion ?? lockedOfficialRecordRef.current[room.id] ?? null;
        const lockedScore = lockedRec?.bestScore ?? 0;
        const lockedOutcome: CampaignRoomOutcome =
          lockedRec?.outcome ??
          (lockedRec && lockedRec.bestScore === 0 ? 'unsuccessful' : 'solved');
        setShowForfeitConfirm(false);
        setFinalizedSummary({
          outcome: 'unsuccessful',
          score: lockedScore,
          hintsUsed: hintsRevealedRef.current,
          evaluatedAttempts: attemptsUsedRef.current,
          forfeited: true,
          verified: Boolean(lockedRec?.verified),
          isReplay: true,
          officialScore: lockedScore,
          officialOutcome: lockedOutcome,
          newAchievements: [],
          solutionProof:
            fetchedProof ??
            (lockedRec && 'solutionProof' in lockedRec ? lockedRec.solutionProof : null) ??
            null,
        });
      } finally {
        if (isCurrentForfeitOp()) {
          forfeitingRef.current = false;
          setForfeiting(false);
        }
      }
      return;
    }

    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    // Automatically save current primary answers, puzzle state, and notes before revealing solution.
    const primarySave = persistCampaignDraft({
      completed: true,
      isReplayOverride: false,
      hintsOverride: hintsRevealedRef.current,
      attemptsOverride: attemptsUsedRef.current,
      scopeOverride: scopeAtStart,
      syncToServer: Boolean(user),
    });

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
        await primarySave.serverPromise.catch(() => {});
        if (!isCurrentForfeitOp()) return;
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
          solutionAnalysis: res.solutionAnalysis,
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

    // Guest forfeit via backend (Rooms 1-2 only)
    forfeitingRef.current = true;
    setForfeiting(true);
    try {
      const res = await forfeitGuestCampaignRoom(room.id, { isReplay: false });
      if (!isCurrentForfeitOp()) return;
      finalizeUnsuccessfulCompetitiveRun({
        evaluatedAttempts: attemptsUsedRef.current,
        hintsUsed: Math.max(res.hintsUsed, hintsRevealedRef.current),
        forfeited: true,
        verified: false,
        solutionAnalysis: res.solutionAnalysis,
        solutionProof: res.solutionProof,
      });
    } catch (err) {
      if (!isCurrentForfeitOp()) return;
      setForfeitError(
        err instanceof Error ? err.message : 'Unable to reveal solution right now.'
      );
    } finally {
      if (isCurrentForfeitOp()) {
        forfeitingRef.current = false;
        setForfeiting(false);
      }
    }
  };

  const handleVerifySolution = async (
    solution: Record<string, unknown>,
    payload: PuzzleSolvePayload
  ): Promise<PuzzleVerifyResult> => {
    if (progressReadOnly) {
      return {
        ok: false,
        isApplicationError: true,
        penaltyApplied: false,
        error: 'Unable to sync progress. Showing last saved progress.',
      };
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

    if (!user) {
      if (isCampaignRoomGuestLocked(false, room.id)) {
        return {
          ok: false,
          isApplicationError: true,
          penaltyApplied: false,
          error: SIGN_UP_TO_UNLOCK_LABEL,
        };
      }
      verifyingRef.current = true;
      try {
        const res = await verifyGuestCampaignRoom({
          roomId: room.id,
          solution,
          isReplay: Boolean(isReplaySession || hasPriorCompletion),
          hintsUsed: hintsRevealedRef.current,
          mistakes: Math.max(payload.mistakes ?? 0, attemptsUsedRef.current),
        });
        if (!isCurrentVerifyOp()) {
          return {
            ok: false,
            isApplicationError: true,
            penaltyApplied: false,
            error: 'Account session changed. No attempt was deducted—please retry.',
          };
        }
        if (res.ok) {
          guestVerifiedResultRef.current = { roomId: room.id, data: res };
          if (res.solutionAnalysis) {
            setSolutionAnalysis(res.solutionAnalysis);
          }
          if (res.solutionProof) {
            setGuestSolutionProof(res.solutionProof);
          }
          return {
            ok: true,
            evaluationTrace: res.evaluationTrace,
            solutionAnalysis: res.solutionAnalysis,
            solutionProof: res.solutionProof,
            roomScore: res.roomScore,
          };
        }

        if (res.finalized) {
          attemptsUsedRef.current = MAX_ROOM_ATTEMPTS;
          setAttemptsUsed(MAX_ROOM_ATTEMPTS);
          finalizeUnsuccessfulCompetitiveRun({
            evaluatedAttempts: MAX_ROOM_ATTEMPTS,
            hintsUsed: res.hintsUsed ?? hintsRevealedRef.current,
            forfeited: false,
            verified: false,
            solutionAnalysis: res.solutionAnalysis,
            solutionProof: res.solutionProof,
          });
          return {
            ok: false,
            penaltyApplied: res.penaltyApplied ?? true,
            finalized: true,
            attemptsUsed: MAX_ROOM_ATTEMPTS,
            error: res.error,
            evaluationTrace: res.evaluationTrace,
            solutionAnalysis: res.solutionAnalysis,
          };
        }

        if (res.penaltyApplied) {
          const nextAttempts =
            typeof res.attemptsUsed === 'number'
              ? res.attemptsUsed
              : attemptsUsedRef.current + 1;
          attemptsUsedRef.current = nextAttempts;
          setAttemptsUsed(nextAttempts);
          if (res.isReplay || isReplaySession || hasPriorCompletion) {
            setIsReplaySession(true);
            clearLocalActiveCampaignRoomState(room.id, scopeAtStart);
            hasUserEditedSinceMountRef.current = true;
            persistCampaignDraft({
              completed: false,
              isReplayOverride: true,
              attemptsOverride: nextAttempts,
              scopeOverride: scopeAtStart,
            });
          } else {
            saveLocalActiveCampaignRoomState(room.id, { attemptsUsed: nextAttempts }, scopeAtStart);
            hasUserEditedSinceMountRef.current = true;
            persistCampaignDraft({
              completed: false,
              isReplayOverride: false,
              attemptsOverride: nextAttempts,
              scopeOverride: scopeAtStart,
            });
          }
        }

        return {
          ok: false,
          penaltyApplied: res.penaltyApplied,
          isApplicationError: res.isApplicationError,
          attemptsUsed: res.attemptsUsed,
          error: res.error,
          evaluationTrace: res.evaluationTrace,
        };
      } finally {
        if (isCurrentVerifyOp()) {
          verifyingRef.current = false;
        }
      }
    }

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
      if (res.solutionAnalysis) {
        setSolutionAnalysis(res.solutionAnalysis);
      }
      return {
        ok: true,
        evaluationTrace: res.evaluationTrace,
        solutionAnalysis: res.solutionAnalysis,
        roomScore: res.roomScore,
      };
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
          solutionAnalysis: err.solutionAnalysis,
        });
        return {
          ok: false,
          penaltyApplied: true,
          finalized: true,
          attemptsUsed: MAX_ROOM_ATTEMPTS,
          error: err.message,
          evaluationTrace: err.evaluationTrace,
          solutionAnalysis: err.solutionAnalysis,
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
          hasUserEditedSinceMountRef.current = true;
          persistCampaignDraft({
            completed: false,
            isReplayOverride: true,
            attemptsOverride: nextAttempts,
            scopeOverride: scopeAtStart,
            syncToServer: true,
          });
        } else if (!isReplaySession && !hasPriorCompletion) {
          saveLocalActiveCampaignRoomState(room.id, { attemptsUsed: nextAttempts }, scopeAtStart);
          hasUserEditedSinceMountRef.current = true;
          persistCampaignDraft({
            completed: false,
            isReplayOverride: false,
            attemptsOverride: nextAttempts,
            scopeOverride: scopeAtStart,
            syncToServer: true,
          });
        }
        return {
          ok: false,
          penaltyApplied: true,
          attemptsUsed: nextAttempts,
          error: err.message,
          evaluationTrace: err.evaluationTrace,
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
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    const serverVerifiedSnapshot =
      verifiedResultRef.current && verifiedResultRef.current.roomId === room.id
        ? verifiedResultRef.current.data
        : undefined;
    const guestVerifiedSnapshot =
      guestVerifiedResultRef.current && guestVerifiedResultRef.current.roomId === room.id
        ? guestVerifiedResultRef.current.data
        : undefined;
    guestVerifiedResultRef.current = null;

    const isSolvedReplay = Boolean(
      serverVerifiedSnapshot?.isReplay ||
        guestVerifiedSnapshot?.isReplay ||
        isReplaySessionRef.current ||
        hasPriorCompletionRef.current
    );
    completedInCurrentMountRef.current[room.id] = true;
    clearLocalActiveCampaignRoomState(room.id, uidScopeRef.current);
    const persistResult = persistCampaignDraft({
      completed: true,
      isReplayOverride: isSolvedReplay,
      hintsOverride:
        serverVerifiedSnapshot?.hintsUsed ??
        guestVerifiedSnapshot?.hintsUsed ??
        hintsRevealedRef.current,
      attemptsOverride: isSolvedReplay
        ? attemptsUsedRef.current
        : serverVerifiedSnapshot?.evaluatedAttempts ??
          guestVerifiedSnapshot?.evaluatedAttempts ??
          Math.min(MAX_ROOM_ATTEMPTS, attemptsUsedRef.current + 1),
      syncToServer: true,
    });
    if (!persistResult.requiresServer) {
      if (isMountedRef.current && persistResult.seq === draftSaveSeqRef.current) {
        const nextState = resolveSaveProgressState({
          requiresCloud: false,
          localOk: persistResult.localOk,
          cloudOk: false,
        });
        setNotesSyncState(nextState);
        setSaveError(
          nextState === 'saved'
            ? null
            : persistResult.localError || 'Unable to save progress in browser storage.'
        );
      }
    } else {
      void persistResult.serverPromise.then(({ serverOk, stale, error }) => {
        if (
          stale ||
          !isMountedRef.current ||
          authEpochRef.current !== persistResult.epochAtSave ||
          uidScopeRef.current !== persistResult.targetScope ||
          persistResult.seq !== draftSaveSeqRef.current
        ) {
          return;
        }
        const nextState = resolveSaveProgressState({
          requiresCloud: true,
          localOk: persistResult.localOk,
          cloudOk: serverOk,
        });
        setNotesSyncState(nextState);
        setSaveError(
          nextState === 'saved'
            ? null
            : error || persistResult.localError || 'Unable to save progress to server.'
        );
      });
    }
    onReadIntel(room.threatIntel.id);

    const serverVerified = serverVerifiedSnapshot;
    verifiedResultRef.current = null;

    if (serverVerified) {
      const officialRec = serverVerified.progress.completedRooms[room.id];
      const resolvedReplay = Boolean(
        serverVerified.isReplay || isReplaySessionRef.current || hasPriorCompletionRef.current
      );
      if (serverVerified.solutionAnalysis) {
        setSolutionAnalysis(serverVerified.solutionAnalysis);
      }
      const newlyUnlocked = resolvedReplay
        ? []
        : onCompleteRoom({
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
      const resolvedOfficialScore = officialRec?.bestScore ?? serverVerified.roomScore;
      const resolvedOfficialOutcome: CampaignRoomOutcome =
        officialRec?.outcome ??
        (officialRec && officialRec.bestScore === 0 ? 'unsuccessful' : 'solved');
      if (!resolvedReplay) {
        lockedOfficialRecordRef.current[room.id] = {
          bestScore: resolvedOfficialScore,
          outcome: resolvedOfficialOutcome,
          verified: true,
        };
      }

      setFinalizedSummary({
        outcome: 'solved',
        score: serverVerified.roomScore,
        hintsUsed: serverVerified.hintsUsed,
        evaluatedAttempts: resolvedReplay
          ? serverVerified.mistakes + 1
          : serverVerified.evaluatedAttempts ??
            Math.min(MAX_ROOM_ATTEMPTS, serverVerified.mistakes + 1),
        forfeited: false,
        verified: true,
        isReplay: resolvedReplay,
        officialScore: officialRec?.bestScore,
        officialOutcome: resolvedOfficialOutcome,
        newAchievements:
          resolvedReplay
            ? []
            : serverVerified.newlyUnlocked.length > 0
              ? serverVerified.newlyUnlocked
              : newlyUnlocked,
      });
      return;
    }

    const effectiveMistakes =
      guestVerifiedSnapshot?.mistakes ?? Math.max(payload.mistakes ?? 0, attemptsUsedRef.current);
    const evaluatedAttempts =
      guestVerifiedSnapshot?.evaluatedAttempts ?? Math.min(MAX_ROOM_ATTEMPTS, effectiveMistakes + 1);
    const effectiveHintsUsed = guestVerifiedSnapshot?.hintsUsed ?? hintsRevealed;
    const hintPenalty = effectiveHintsUsed * 75;
    const mistakePenalty = effectiveMistakes * 40;
    const practiceScore =
      typeof guestVerifiedSnapshot?.roomScore === 'number'
        ? guestVerifiedSnapshot.roomScore
        : Math.max(250, room.basePoints - hintPenalty - mistakePenalty);
    const replayFlag = Boolean(guestVerifiedSnapshot?.isReplay || isReplaySession || hasPriorCompletion);
    const effectiveProof = guestVerifiedSnapshot?.solutionProof ?? guestSolutionProof ?? null;
    if (guestVerifiedSnapshot?.solutionAnalysis) {
      setSolutionAnalysis(guestVerifiedSnapshot.solutionAnalysis);
    }
    if (effectiveProof) {
      setGuestSolutionProof(effectiveProof);
    }

    const newlyUnlocked = replayFlag
      ? []
      : onCompleteRoom({
          roomId: room.id,
          score: practiceScore,
          hintsUsed: effectiveHintsUsed,
          mistakes: effectiveMistakes,
          evaluatedAttempts,
          outcome: 'solved',
          firstTryBonus: payload.firstTryBonus,
          solutionProof: effectiveProof,
        });

    if (!replayFlag) {
      lockedOfficialRecordRef.current[room.id] = {
        bestScore: practiceScore,
        outcome: 'solved',
        verified: Boolean(existingCompletion?.verified),
      };
    }

    const lockedRec = existingCompletion ?? lockedOfficialRecordRef.current[room.id] ?? null;

    setFinalizedSummary({
      outcome: 'solved',
      score: replayFlag && lockedRec ? lockedRec.bestScore : practiceScore,
      hintsUsed: effectiveHintsUsed,
      evaluatedAttempts: replayFlag ? effectiveMistakes + 1 : evaluatedAttempts,
      forfeited: false,
      verified: Boolean(lockedRec?.verified),
      isReplay: replayFlag,
      officialScore: lockedRec?.bestScore,
      officialOutcome:
        lockedRec?.outcome ??
        (lockedRec && lockedRec.bestScore === 0 ? 'unsuccessful' : 'solved'),
      newAchievements: newlyUnlocked,
      solutionProof:
        effectiveProof ??
        (lockedRec && 'solutionProof' in lockedRec ? lockedRec.solutionProof : null) ??
        null,
    });
  };

  const isReplayMode = isReplaySession || hasPriorCompletion;
  const canRevealSolution = !finalizedSummary;

  const handleStartEducationalReplay = () => {
    if (progressReadOnly) return;
    soundFX.click();
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    // Start a fresh replay with empty answers and cleared notes WITHOUT deleting completed attempt records.
    activeLaunchModeRef.current = 'replay';
    latestPuzzleDraftRef.current = {};
    investigationNotesRef.current = '';
    setInvestigationNotes('');
    setNotesSyncState('idle');
    lastSavedSignatureRef.current = null;
    baselineDraftSignatureRef.current = null;
    hasUserEditedSinceMountRef.current = false;
    setCampaignSaveState('idle');
    setSaveError(null);
    forfeitOpIdRef.current += 1;
    verifyOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    pendingVerifyKeyRef.current = null;
    pendingForfeitKeyRef.current = null;
    forfeitingRef.current = false;
    verifyingRef.current = false;
    revealingHintRef.current = false;
    finalizedGuardRef.current = false;
    hintsRevealedRef.current = 0;
    attemptsUsedRef.current = 0;
    completedInCurrentMountRef.current[room.id] = true;
    setIsReplaySession(true);
    isReplaySessionRef.current = true;
    setFinalizedSummary(null);
    setRevealedHints([]);
    setSolutionAnalysis(null);
    setHintsRevealed(0);
    setAttemptsUsed(0);
    setShowForfeitConfirm(false);
    setForfeiting(false);
    setForfeitError(null);
    resetSeedRoomIdRef.current = room.id;
    setResetSeed((s) => s + 1);
  };

  const handlePuzzleDraftChange = useCallback(
    (draft: Record<string, unknown>) => {
      latestPuzzleDraftRef.current = draft;
      const sig = buildDraftSignature(draft, investigationNotesRef.current);
      const currentKey = puzzleRenderKeyRef.current;
      if (
        !baselineDraftSignatureRef.current ||
        baselineDraftSignatureRef.current.key !== currentKey
      ) {
        baselineDraftSignatureRef.current = { key: currentKey, sig };
        return;
      }
      if (sig !== baselineDraftSignatureRef.current.sig && !finalizedGuardRef.current && !progressReadOnlyRef.current) {
        hasUserEditedSinceMountRef.current = true;
        scheduleAutoSave();
      }
      if (lastSavedSignatureRef.current !== null && sig !== lastSavedSignatureRef.current) {
        lastSavedSignatureRef.current = null;
        setCampaignSaveState('idle');
        setSaveError(null);
      }
    },
    [room.id, scheduleAutoSave]
  );

  const handleInvestigationNotesChange = useCallback(
    (nextNotes: string) => {
      if (finalizedGuardRef.current || progressReadOnlyRef.current) return;
      investigationNotesRef.current = nextNotes;
      setInvestigationNotes(nextNotes);
      hasUserEditedSinceMountRef.current = true;
      setCampaignSaveState('idle');
      setSaveError(null);
      scheduleAutoSave();
    },
    [scheduleAutoSave]
  );

  const handleSaveCampaignProgress = () => {
    if (finalizedSummary || progressReadOnly) return;
    soundFX.click();
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    hasUserEditedSinceMountRef.current = true;
    const result = persistCampaignDraft({ completed: false, syncToServer: true });
    if (!result.requiresServer) {
      const nextState = resolveSaveProgressState({
        requiresCloud: false,
        localOk: result.localOk,
        cloudOk: false,
      });
      setCampaignSaveState(nextState);
      setNotesSyncState(nextState);
      setSaveError(result.localOk ? null : result.localError || 'Unable to save progress locally.');
      return;
    }
    setCampaignSaveState('saving');
    setNotesSyncState('saving');
    setSaveError(null);
    void result.serverPromise.then(({ serverOk, stale, error }) => {
      if (
        stale ||
        !isMountedRef.current ||
        authEpochRef.current !== result.epochAtSave ||
        uidScopeRef.current !== result.targetScope ||
        result.seq !== draftSaveSeqRef.current
      ) {
        return;
      }
      const nextState = resolveSaveProgressState({
        requiresCloud: true,
        localOk: result.localOk,
        cloudOk: serverOk,
      });
      if (serverOk) {
        lastSavedSignatureRef.current = buildDraftSignature(
          result.saved.puzzleState,
          result.saved.notes ?? ''
        );
        setSaveError(null);
      } else {
        setSaveError(
          [result.localError, error].filter(Boolean).join(' ') ||
            'Unable to save progress to server.'
        );
      }
      setCampaignSaveState(nextState);
      setNotesSyncState(nextState);
    });
  };

  const isPuzzleReadOnly = Boolean(finalizedSummary || progressReadOnly);
  const isCampaignSaving = campaignSaveState === 'saving';

  const saveProgressControl = !finalizedSummary && !progressReadOnly ? (
    <button
      type="button"
      data-testid="campaign-save-progress-btn"
      data-save-state={campaignSaveState}
      title={saveError || undefined}
      disabled={isPuzzleReadOnly || isCampaignSaving}
      aria-busy={isCampaignSaving}
      onClick={handleSaveCampaignProgress}
      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs sm:text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        campaignSaveState === 'saved'
          ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-900/40'
          : campaignSaveState === 'saved_local_pending_cloud'
            ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/40'
            : campaignSaveState === 'failed'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-500/50 text-rose-800 dark:text-rose-200 hover:bg-rose-100 dark:hover:bg-rose-900/40'
              : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
      }`}
    >
      {isCampaignSaving ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
      ) : campaignSaveState === 'saved' ? (
        <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
      ) : campaignSaveState === 'saved_local_pending_cloud' ? (
        <CloudOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
      ) : campaignSaveState === 'failed' ? (
        <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
      ) : (
        <Save className="w-4 h-4 shrink-0" aria-hidden="true" />
      )}
      <span>{SAVE_STATUS_LABELS[campaignSaveState]}</span>
    </button>
  ) : null;

  const viewSolutionControl = canRevealSolution && !progressReadOnly ? (
    <button
      type="button"
      data-testid="campaign-view-solution-btn"
      onClick={() => {
        soundFX.click();
        setForfeitError(null);
        setShowForfeitConfirm(true);
      }}
      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs sm:text-sm font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-rose-700 dark:hover:text-rose-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
    >
      <Eye className="w-4 h-4 shrink-0" />
      View Solution
    </button>
  ) : null;

  const initialSavedPuzzleState = useMemo(() => {
    const effectiveMode: CampaignRoomLaunchMode =
      resetSeed > 0 && resetSeedRoomIdRef.current === room.id ? 'replay' : launchMode;
    if (effectiveMode === 'replay') return null;
    const slots = loadCampaignRoomDraftSlots(room.id, uidScope);
    if (effectiveMode === 'review') {
      return pickLatestCampaignRoomDraft(slots)?.puzzleState ?? null;
    }
    const prior =
      Boolean(completedInCurrentMountRef.current[room.id]) ||
      (user
        ? Boolean(existingCompletion?.verified === true)
        : Boolean(existingCompletion || isRoomCompletedPreviously));
    if (effectiveMode === 'resume-replay' || prior) {
      return slots.replayDraft && slots.replayDraft.completed !== true
        ? slots.replayDraft.puzzleState
        : null;
    }
    return slots.officialDraft && slots.officialDraft.completed !== true
      ? slots.officialDraft.puzzleState
      : null;
  }, [room.id, uidScope, resetSeed, hydrationSeed, launchMode, user, existingCompletion, isRoomCompletedPreviously]);

  const attemptsRemaining = Math.max(0, MAX_ROOM_ATTEMPTS - attemptsUsed);

  const renderPuzzle = () => {
    const key = puzzleRenderKey;
    const verifyProps = {
      onMistake: handlePuzzleMistake,
      onVerifySolution: handleVerifySolution,
      saveProgressControl,
      viewSolutionControl,
      readOnly: isPuzzleReadOnly,
      initialSavedState: initialSavedPuzzleState,
      onDraftChange: handlePuzzleDraftChange,
      attemptsRemaining,
      maxAttempts: MAX_ROOM_ATTEMPTS,
      isReplay: isReplayMode,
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

  const isAssistantSolutionUnlocked = Boolean(
    finalizedSummary || hasPriorCompletion || completedInCurrentMountRef.current[room.id]
  );
  const campaignCompletionProof = useMemo(
    () =>
      isAssistantSolutionUnlocked
        ? guestSolutionProof ??
          finalizedSummary?.solutionProof ??
          existingCompletion?.solutionProof ??
          null
        : null,
    [
      isAssistantSolutionUnlocked,
      guestSolutionProof,
      finalizedSummary?.solutionProof,
      existingCompletion?.solutionProof,
    ]
  );
  const campaignSolvedProof = useMemo(
    () =>
      isAssistantSolutionUnlocked
        ? {
            campaignCompleted: true,
            ...(campaignCompletionProof ? { solutionProof: campaignCompletionProof } : {}),
          }
        : undefined,
    [isAssistantSolutionUnlocked, campaignCompletionProof]
  );

  const revealedHintList = useMemo(
    () => revealedHints.slice(0, hintsRevealed),
    [revealedHints, hintsRevealed]
  );
  const hintPenaltyNotice =
    isReplaySession || hasPriorCompletion
      ? 'Educational Replay — revealing hints carries no official score penalty.'
      : 'Revealing a new hint deducts 75 pts from this room score (minimum score floor: 250 pts).';
  const currentDeductionNotice =
    !isReplaySession && !hasPriorCompletion && hintsRevealed > 0
      ? `Current deduction applied: -${hintsRevealed * 75} pts`
      : null;

  const revealHintRef = useRef<() => void>(() => {});
  revealHintRef.current = handleRevealHint;

  const isGuestRestricted = isCampaignRoomGuestLocked(Boolean(user), room.id);

  useEffect(() => {
    if (!isGlobalHostActive) return;
    if (roomLockedOnServer || isGuestRestricted) {
      assistantActions.setChallengeContext('campaign', null);
      assistantActions.setHintConfig('campaign', null);
      return;
    }
    assistantActions.setChallengeContext('campaign', {
      contextIdentity: `campaign:room-${room.id}:${uidScope ?? 'guest'}`,
      challengeType: 'campaign',
      challengeTitle: `Room ${String(room.id).padStart(2, '0')} · ${room.title}`,
      domain: room.domain,
      difficulty: room.difficulty,
      roomId: room.id,
      isCompleted: isAssistantSolutionUnlocked,
      solvedProof: campaignSolvedProof,
      completionProof: campaignCompletionProof,
      revealedHintsCount: hintsRevealed,
      attemptsUsed,
    });
    assistantActions.setHintConfig('campaign', {
      hintsRevealed,
      hintsTotal: 3,
      revealedHints: revealedHintList,
      revealCooldownActive: hintCooldownActive,
      revealDisabled: Boolean(finalizedSummary),
      hintPenaltyNotice,
      currentDeductionNotice,
      onRevealHint: () => revealHintRef.current(),
    });
  }, [
    isGlobalHostActive,
    assistantActions,
    roomLockedOnServer,
    isGuestRestricted,
    room.id,
    room.title,
    room.domain,
    room.difficulty,
    uidScope,
    isAssistantSolutionUnlocked,
    campaignSolvedProof,
    campaignCompletionProof,
    hintsRevealed,
    attemptsUsed,
    revealedHintList,
    hintCooldownActive,
    finalizedSummary,
    hintPenaltyNotice,
    currentDeductionNotice,
  ]);

  useEffect(() => {
    if (!isGlobalHostActive) return;
    return () => {
      assistantActions.setChallengeContext('campaign', null);
      assistantActions.setHintConfig('campaign', null);
    };
  }, [isGlobalHostActive, assistantActions]);

  if (isGuestRestricted) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-xs dark:shadow-none max-w-2xl mx-auto">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400">
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Room {String(room.id).padStart(2, '0')} Locked</span>
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {room.title}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Rooms 01–02 are open to guests. Create an account to access Rooms 03–10.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {onRequestSignIn && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onRequestSignIn();
              }}
              className={`inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 ${LOCKED_CTA_BUTTON_CLASS}`}
            >
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{SIGN_UP_TO_UNLOCK_LABEL}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Campaign Rooms
          </button>
        </div>
      </div>
    );
  }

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

  const finalizedAttemptsLeft = finalizedSummary
    ? finalizedSummary.forfeited
      ? 0
      : Math.max(0, MAX_ROOM_ATTEMPTS - finalizedSummary.evaluatedAttempts)
    : attemptsRemaining;

  const isRoomReviewMode = Boolean(
    finalizedSummary &&
      !isReplaySession &&
      (activeLaunchModeRef.current === 'review' || launchMode === 'review')
  );

  const hasPendingLocalRoomSaveFailure =
    campaignSaveState === 'saved_local_pending_cloud' ||
    campaignSaveState === 'failed' ||
    notesSyncState === 'saved_local_pending_cloud' ||
    notesSyncState === 'failed';
  const isRoomDraftSaving =
    campaignSaveState === 'saving' || notesSyncState === 'saving';
  const effectiveRoomCloudSyncStatus: CloudSyncStatus = !user
    ? 'idle'
    : cloudSyncStatus === 'error'
      ? 'error'
      : cloudSyncStatus === 'syncing' || isRoomDraftSaving
        ? 'syncing'
        : hasPendingLocalRoomSaveFailure
          ? 'error'
          : cloudSyncStatus === 'synced'
            ? 'synced'
            : 'idle';
  const effectiveRoomCloudSyncError =
    cloudSyncStatus === 'error'
      ? cloudSyncError
      : hasPendingLocalRoomSaveFailure
        ? saveError || 'Unable to sync room progress to server.'
        : null;
  const effectiveRoomCloudSyncRetry =
    cloudSyncStatus === 'error'
      ? onRetryCloudSync
      : hasPendingLocalRoomSaveFailure && !finalizedSummary && !progressReadOnly
        ? handleSaveCampaignProgress
        : onRetryCloudSync;

  return (
    <div className="space-y-5 pb-24" data-workspace-mode="campaign">
      <header
        data-workspace-section="header"
        className="pb-4 border-b border-slate-200 dark:border-slate-800/90 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBack();
              }}
              className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Back to Campaign</span>
            </button>
            {onBackHome && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                  ·
                </span>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onBackHome();
                  }}
                  className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
                >
                  <span>Back to Home</span>
                </button>
              </>
            )}
          </div>

          {user && effectiveRoomCloudSyncStatus !== 'idle' && (
            <div className="flex items-center gap-2 text-xs shrink-0">
              <CloudSyncIndicator
                status={effectiveRoomCloudSyncStatus}
                error={effectiveRoomCloudSyncError}
                title={effectiveRoomCloudSyncStatus === 'synced' ? cloudSyncTitle : undefined}
                onRetry={effectiveRoomCloudSyncRetry}
                variant="inline"
              />
            </div>
          )}
        </div>

        <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight leading-snug text-balance break-words">
              {room.title}
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
              <span className="text-sky-700 dark:text-sky-400 font-semibold font-mono tabular-nums">
                Room {String(room.id).padStart(2, '0')}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="font-medium text-slate-800 dark:text-slate-200">{room.domain}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">{room.difficulty}</span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                ·
              </span>
              {finalizedSummary ? (
                <span className="text-slate-700 dark:text-slate-300 font-medium">
                  Finalized · Read-Only
                </span>
              ) : isReplaySession || hasPriorCompletion ? (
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
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 md:justify-end">
            <div ref={overflowMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setShowOverflowMenu((v) => !v)}
                aria-label="Room actions"
                aria-expanded={showOverflowMenu}
                className="min-w-[40px] min-h-[40px] sm:min-w-[38px] sm:min-h-[38px] inline-flex items-center justify-center bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white rounded-lg transition-colors"
              >
                <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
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

                  {(isReplayMode || finalizedSummary) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleStartEducationalReplay();
                        setShowOverflowMenu(false);
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors text-left"
                    >
                      <RotateCcw className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                      {finalizedSummary ? 'Replay Challenge' : 'Reset Replay Workspace'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {isRoomReviewMode && finalizedSummary && (
        <div
          role="status"
          data-testid="campaign-review-banner"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-900 dark:text-emerald-100"
        >
          <span className="font-medium text-emerald-800 dark:text-emerald-200 inline-flex flex-wrap items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              Completed Investigation Review · Official Score:{' '}
              {(finalizedSummary.officialScore ?? finalizedSummary.score).toLocaleString()} pts
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="campaign-top-replay-room-btn"
              disabled={progressReadOnly}
              onClick={handleStartEducationalReplay}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 rounded-md transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Replay Room
            </button>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBack();
              }}
              className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Back to Campaign
            </button>
          </div>
        </div>
      )}

      {/* Sections 2 & 3: Incident Briefing & Investigation Objective */}
      <ChallengeBriefingAndObjective
        briefing={room.briefing}
        objective={room.objective}
        severity={room.threatIntel.severity}
        maxScore={room.basePoints}
      />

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
      {isReplayMode && !finalizedSummary && (existingCompletion || lockedOfficialRecordRef.current[room.id]) && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-xs text-slate-700 dark:text-slate-300 shadow-xs dark:shadow-none">
          <span>
            Educational Replay · Official competitive result (
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {existingCompletion
                ? isSolvedRoomCompletion(existingCompletion)
                  ? `Solved · ${existingCompletion.bestScore.toLocaleString()} pts`
                  : 'Unsuccessful · 0 pts'
                : lockedOfficialRecordRef.current[room.id]?.outcome === 'solved'
                  ? `Solved · ${lockedOfficialRecordRef.current[room.id].bestScore.toLocaleString()} pts`
                  : 'Unsuccessful · 0 pts'}
            </span>
            ) is permanently locked and will not change.
          </span>
        </div>
      )}

      <div className="min-w-0 space-y-5">
        <div
          data-testid="campaign-puzzle-workspace"
          data-readonly={isPuzzleReadOnly ? 'true' : 'false'}
          className="min-w-0"
        >
          {renderPuzzle()}
        </div>

        <InvestigationNotebookSection
          inputId={`campaign-room-notes-${room.id}`}
          value={investigationNotes}
          onChange={handleInvestigationNotesChange}
          syncState={notesSyncState}
          syncError={saveError}
          onRetrySave={!isPuzzleReadOnly ? handleSaveCampaignProgress : undefined}
          disabled={isPuzzleReadOnly}
          helperText="Private scratchpad — not graded. Automatically saved with your answers and preserved across refreshes, replays, and solution reviews."
        />

        {/* Inline View Solution Confirmation (No browser alert/confirm) */}
        {showForfeitConfirm && canRevealSolution && (
          <div
            ref={forfeitDialogRef}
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
                  {isReplayMode
                    ? 'Reveal Official Solution?'
                    : 'Reveal Solution & Forfeit Competitive Points?'}
                </h2>
                {isReplayMode ? (
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    Revealing the solution ends this educational replay attempt and unlocks the full{' '}
                    <strong className="text-slate-950 dark:text-slate-100">
                      Solution &amp; Analysis
                    </strong>{' '}
                    walkthrough below. Your official competitive result for Room{' '}
                    {String(room.id).padStart(2, '0')} remains permanently locked and unchanged, and
                    you can click{' '}
                    <strong className="text-slate-950 dark:text-slate-100">Replay Challenge</strong>{' '}
                    again afterward.
                  </p>
                ) : (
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
                )}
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
                className={`px-4 py-2 min-h-[38px] text-xs font-semibold disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isReplayMode
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : 'bg-rose-500 hover:bg-rose-400 text-slate-950'
                }`}
              >
                {forfeiting
                  ? 'Revealing Solution...'
                  : isReplayMode
                    ? 'Confirm & View Solution'
                    : 'Confirm & Reveal Solution (0 pts)'}
              </button>
            </div>
          </div>
        )}

        {finalizedSummary && (
          <section
            ref={finalizedSectionRef}
            data-workspace-section="evaluation-feedback"
            aria-labelledby={`campaign-eval-heading-${room.id}`}
            className={`bg-white dark:bg-slate-900 border rounded-xl p-5 sm:p-7 space-y-5 shadow-xs dark:shadow-none ${
              finalizedSummary.outcome === 'solved'
                ? 'border-emerald-300 dark:border-emerald-700/60'
                : 'border-amber-300 dark:border-amber-700/60'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
                <h2
                  id={`campaign-eval-heading-${room.id}`}
                  className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400"
                >
                  Evaluation Feedback
                </h2>
              </div>
              <span
                data-testid="campaign-finalized-attempts-left"
                className="text-xs font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums"
              >
                {finalizedSummary.isReplay
                  ? 'Unlimited replay attempts'
                  : finalizedSummary.forfeited
                    ? '0 attempts left (Solution Revealed)'
                    : `Attempt ${finalizedSummary.evaluatedAttempts} of ${MAX_ROOM_ATTEMPTS} · ${finalizedAttemptsLeft} ${
                        finalizedAttemptsLeft === 1 ? 'attempt' : 'attempts'
                      } left`}
              </span>
            </div>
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
                    ? finalizedSummary.forfeited
                      ? `Room ${String(room.id).padStart(2, '0')} Educational Replay · Solution Revealed`
                      : `Room ${String(room.id).padStart(2, '0')} Educational Replay Complete`
                    : finalizedSummary.outcome === 'solved'
                    ? `Room ${String(room.id).padStart(2, '0')} Solved`
                    : finalizedSummary.forfeited
                    ? `Room ${String(room.id).padStart(2, '0')} Finalized · Solution Revealed`
                    : `Room ${String(room.id).padStart(2, '0')} Finalized · 3 Attempts Used`}
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                  {finalizedSummary.outcome === 'solved'
                    ? `${room.title} Contained`
                    : finalizedSummary.isReplay
                    ? `${room.title} — Solution Revealed`
                    : `${room.title} — Recorded as Unsuccessful (0 pts)`}
                </h2>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  {finalizedSummary.isReplay
                    ? finalizedSummary.forfeited
                      ? 'Official solution revealed for this educational replay. Your original finalized competitive outcome remains permanently locked and unchanged.'
                      : 'Educational replay completed. Your original finalized competitive outcome remains preserved.'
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
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {finalizedSummary.isReplay ? 'Replay Attempts' : 'Evaluated Attempts'}
                </p>
                <p className="text-xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {finalizedSummary.isReplay
                    ? finalizedSummary.evaluatedAttempts
                    : `${finalizedSummary.evaluatedAttempts} / ${MAX_ROOM_ATTEMPTS}`}
                </p>
                <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {finalizedSummary.isReplay
                    ? 'Unlimited replay attempts'
                    : `${finalizedAttemptsLeft} ${finalizedAttemptsLeft === 1 ? 'attempt' : 'attempts'} left`}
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

            {solutionAnalysis ? (
              <SolutionAndAnalysisSection
                analysis={solutionAnalysis}
                variant="standalone"
              />
            ) : loadingSolution ? (
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-400">
                Loading official Solution &amp; Analysis...
              </div>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
              <div>
                {!isRoomReviewMode && (
                  <button
                    type="button"
                    disabled={progressReadOnly}
                    onClick={handleStartEducationalReplay}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                    Replay Challenge
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onOpenLeaderboard}
                  className="min-h-[40px] px-4 py-2 text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-transparent text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Campaign Leaderboard
                </button>
                {room.id < 10 &&
                  (canAccessCampaignRoom({ isAuthenticated: Boolean(user), roomId: room.id + 1 }) ? (
                    <button
                      type="button"
                      onClick={() => onGoNextRoom(room.id + 1)}
                      className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      Next Room
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    onRequestSignIn && (
                      <button
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          onRequestSignIn();
                        }}
                        className={`min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs sm:text-sm font-semibold rounded-lg whitespace-nowrap shrink-0 ${LOCKED_CTA_BUTTON_CLASS}`}
                      >
                        <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{SIGN_UP_TO_UNLOCK_LABEL}</span>
                      </button>
                    )
                  ))}
              </div>
            </div>
          </section>
        )}

      </div>

      {/* Persistent Floating Hint & AI Assistant Controls (Standalone fallback when rendered without global provider) */}
      {!isGlobalHostActive && (
        <>
          <FloatingWorkspaceActions
            hint={{
              hintsRevealed,
              hintsTotal: 3,
              revealedHints: revealedHintList,
              revealCooldownActive: hintCooldownActive,
              revealDisabled: Boolean(finalizedSummary),
              hintPenaltyNotice,
              currentDeductionNotice,
              onRevealHint: handleRevealHint,
            }}
            askGemini={{
              open: showStandaloneAssistant,
              onClick: () => {
                soundFX.click();
                setHasOpenedStandaloneAssistant(true);
                setShowStandaloneAssistant((prev) => !prev);
              },
              controlsId: 'ai-assistant-drawer',
              label: 'AI Assistant',
            }}
          />

          {(hasOpenedStandaloneAssistant || showStandaloneAssistant) && (
            <Suspense fallback={null}>
              <AskGeminiPanel
                key={`campaign-assistant:${room.id}:${uidScope ?? 'guest'}`}
                open={showStandaloneAssistant}
                presentation="drawer"
                challengeType="campaign"
                threadKey={buildCampaignTutorThreadKey(room.id)}
                challengeTitle={`Room ${String(room.id).padStart(2, '0')} · ${room.title}`}
                domain={room.domain}
                difficulty={room.difficulty}
                roomId={room.id}
                isCompleted={isAssistantSolutionUnlocked}
                solvedProof={campaignSolvedProof}
                completionProof={campaignCompletionProof}
                revealedHintsCount={hintsRevealed}
                attemptsUsed={attemptsUsed}
                quota={standaloneQuota}
                onQuotaUpdate={setStandaloneQuota}
                onRequestSignIn={onRequestSignIn}
                onClose={() => setShowStandaloneAssistant(false)}
              />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}
