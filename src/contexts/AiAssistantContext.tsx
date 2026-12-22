import React, {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  FloatingWorkspaceActions,
  type FloatingHintConfig,
} from '../components/workspace/FloatingWorkspaceActions';
import type {
  ClientRehydrationSnapshot,
  TutorChallengeType,
  TutorCitationTarget,
  TutorQuotaSummary,
  TutorSelectedEvidence,
} from '../types/game';
import { subscribeAccountSignOut } from '../utils/accountSessionCleanup';
import { fetchAccountEntitlements } from '../utils/dynamicChallenges';
import { soundFX } from '../utils/sound';
import { GLOBAL_ASSISTANT_THREAD_KEY } from '../utils/tutorStorage';
import { useAuth } from './AuthContext';

const AskGeminiPanel = lazy(() =>
  import('../components/AskGeminiPanel').then((m) => ({ default: m.AskGeminiPanel }))
);

export type AssistantOwnerId = 'campaign' | 'academy' | 'dynamic';

export interface ActiveAssistantChallengeContext {
  contextIdentity: string;
  challengeType: Exclude<TutorChallengeType, 'general'>;
  challengeTitle: string;
  domain: string;
  difficulty: string;
  sessionId?: string;
  challengeId?: string;
  roomId?: number;
  isCompleted: boolean;
  solvedProof?: Record<string, unknown>;
  sealedScenario?: string | null;
  completionProof?: string | null;
  clientSnapshot?: ClientRehydrationSnapshot;
  revealedHintsCount?: number;
  attemptsUsed?: number;
  knownArtifactIds?: string[];
  onCiteEvidence?: (target: TutorCitationTarget) => void;
}

export interface AiAssistantActions {
  isGlobalHostActive: boolean;
  setChallengeContext: (
    owner: AssistantOwnerId,
    ctx: ActiveAssistantChallengeContext | null
  ) => void;
  setHintConfig: (owner: AssistantOwnerId, config: FloatingHintConfig | null) => void;
  openAssistantWithEvidence: (evidence: TutorSelectedEvidence) => void;
  clearSelectedEvidence: () => void;
  updateQuota: (quota: TutorQuotaSummary) => void;
  setOpen: (next: boolean) => void;
  toggleOpen: () => void;
}

interface HintRegistration {
  owner: AssistantOwnerId;
  config: Omit<FloatingHintConfig, 'onRevealHint' | 'onOpenChange'>;
}

interface ChallengeRegistration {
  owner: AssistantOwnerId;
  context: Omit<ActiveAssistantChallengeContext, 'onCiteEvidence'>;
}

interface HostReactiveState {
  scopeKey: string;
  open: boolean;
  hasOpened: boolean;
  selectedEvidence: TutorSelectedEvidence | null;
  quota: TutorQuotaSummary | null;
  challengeReg: ChallengeRegistration | null;
  hintReg: HintRegistration | null;
}

const NOOP_ACTIONS: AiAssistantActions = {
  isGlobalHostActive: false,
  setChallengeContext: () => {},
  setHintConfig: () => {},
  openAssistantWithEvidence: () => {},
  clearSelectedEvidence: () => {},
  updateQuota: () => {},
  setOpen: () => {},
  toggleOpen: () => {},
};

const AiAssistantActionsContext = createContext<AiAssistantActions>(NOOP_ACTIONS);
const AiAssistantHostStateContext = createContext<HostReactiveState | null>(null);
const AiAssistantCallbacksContext = createContext<{
  citeEvidenceRef: React.MutableRefObject<((target: TutorCitationTarget) => void) | undefined>;
  revealHintRef: React.MutableRefObject<(() => void) | undefined>;
  hintOpenChangeRef: React.MutableRefObject<((open: boolean) => void) | undefined>;
  onRequestSignInRef: React.MutableRefObject<(() => void) | undefined>;
} | null>(null);

function arraysEqual(a?: string[], b?: string[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function shallowProofEqual(
  a?: Record<string, unknown>,
  b?: Record<string, unknown>
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

function areChallengeContextsEqual(
  prev: ChallengeRegistration | null,
  owner: AssistantOwnerId,
  next: Omit<ActiveAssistantChallengeContext, 'onCiteEvidence'> | null
): boolean {
  if (!prev && !next) return true;
  if (!prev || !next) return false;
  if (prev.owner !== owner) return false;
  const a = prev.context;
  return (
    a.contextIdentity === next.contextIdentity &&
    a.challengeType === next.challengeType &&
    a.challengeTitle === next.challengeTitle &&
    a.domain === next.domain &&
    a.difficulty === next.difficulty &&
    a.sessionId === next.sessionId &&
    a.challengeId === next.challengeId &&
    a.roomId === next.roomId &&
    a.isCompleted === next.isCompleted &&
    a.sealedScenario === next.sealedScenario &&
    a.completionProof === next.completionProof &&
    a.clientSnapshot === next.clientSnapshot &&
    a.revealedHintsCount === next.revealedHintsCount &&
    a.attemptsUsed === next.attemptsUsed &&
    shallowProofEqual(a.solvedProof, next.solvedProof) &&
    arraysEqual(a.knownArtifactIds, next.knownArtifactIds)
  );
}

function areHintConfigsEqual(
  prev: HintRegistration | null,
  owner: AssistantOwnerId,
  next: Omit<FloatingHintConfig, 'onRevealHint' | 'onOpenChange'> | null
): boolean {
  if (!prev && !next) return true;
  if (!prev || !next) return false;
  if (prev.owner !== owner) return false;
  const a = prev.config;
  return (
    a.hintsRevealed === next.hintsRevealed &&
    a.hintsTotal === next.hintsTotal &&
    a.revealingHint === next.revealingHint &&
    a.revealCooldownActive === next.revealCooldownActive &&
    a.revealDisabled === next.revealDisabled &&
    a.hintError === next.hintError &&
    a.hintPenaltyNotice === next.hintPenaltyNotice &&
    a.currentDeductionNotice === next.currentDeductionNotice &&
    a.open === next.open &&
    arraysEqual(a.revealedHints, next.revealedHints)
  );
}

export interface AiAssistantProviderProps {
  children: React.ReactNode;
  onRequestSignIn?: () => void;
  enabled?: boolean;
}

export function AiAssistantProvider({
  children,
  onRequestSignIn,
  enabled = true,
}: AiAssistantProviderProps) {
  const { user, getFreshToken } = useAuth();
  const scopeUid = user?.uid ?? null;

  const [open, setOpenState] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [selectedEvidence, setSelectedEvidence] = useState<TutorSelectedEvidence | null>(null);
  const [quota, setQuota] = useState<TutorQuotaSummary | null>(null);
  const [challengeReg, setChallengeReg] = useState<ChallengeRegistration | null>(null);
  const [hintReg, setHintReg] = useState<HintRegistration | null>(null);

  const citeEvidenceRef = useRef<((target: TutorCitationTarget) => void) | undefined>(undefined);
  const revealHintRef = useRef<(() => void) | undefined>(undefined);
  const hintOpenChangeRef = useRef<((open: boolean) => void) | undefined>(undefined);
  const onRequestSignInRef = useRef<(() => void) | undefined>(onRequestSignIn);
  onRequestSignInRef.current = onRequestSignIn;

  const getFreshTokenRef = useRef(getFreshToken);
  getFreshTokenRef.current = getFreshToken;
  const userRef = useRef(user);
  userRef.current = user;

  // Reset AI Assistant drawer, cached panel instance, evidence chip, and quota on sign-out or account switch
  const lastScopeRef = useRef(scopeUid);
  useEffect(() => {
    if (lastScopeRef.current !== scopeUid) {
      lastScopeRef.current = scopeUid;
      setOpenState(false);
      setHasOpened(false);
      setSelectedEvidence(null);
      setQuota(null);
      setChallengeReg(null);
      setHintReg(null);
      citeEvidenceRef.current = undefined;
      revealHintRef.current = undefined;
      hintOpenChangeRef.current = undefined;
    }
  }, [scopeUid]);

  // Synchronously close & clear host UI state on centralized sign-out signal
  useEffect(() => {
    return subscribeAccountSignOut(() => {
      setOpenState(false);
      setHasOpened(false);
      setSelectedEvidence(null);
      setQuota(null);
      setChallengeReg(null);
      setHintReg(null);
      citeEvidenceRef.current = undefined;
      revealHintRef.current = undefined;
      hintOpenChangeRef.current = undefined;
    });
  }, []);

  // Clear selected evidence chip when switching challenges
  const contextIdentity = challengeReg?.context.contextIdentity ?? 'general';
  const lastIdentityRef = useRef(contextIdentity);
  useEffect(() => {
    if (lastIdentityRef.current !== contextIdentity) {
      lastIdentityRef.current = contextIdentity;
      setSelectedEvidence(null);
    }
  }, [contextIdentity]);

  // Ensure drawer closes and stays inaccessible when disabled (e.g. prior to Terms/Age acceptance)
  useEffect(() => {
    if (!enabled) {
      setOpenState(false);
    }
  }, [enabled]);

  // Lazily fetch AI Assistant quota only when drawer opens
  useEffect(() => {
    if (!enabled || !open) return;
    setHasOpened(true);
    let cancelled = false;
    const controller = new AbortController();
    void (async () => {
      try {
        const curUser = userRef.current;
        const token =
          curUser && curUser.emailVerified
            ? await getFreshTokenRef.current().catch(() => null)
            : null;
        if (cancelled) return;
        const ent = await fetchAccountEntitlements(token, controller.signal);
        if (!cancelled && ent?.tutorQuota) {
          setQuota(ent.tutorQuota);
        }
      } catch {
        // Non-blocking: AI Assistant works even if entitlement prefetch fails.
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [enabled, open, scopeUid]);

  const setOpen = useCallback(
    (next: boolean) => {
      if (!enabled && next) return;
      setOpenState(next);
      if (next) setHasOpened(true);
    },
    [enabled]
  );

  const toggleOpen = useCallback(() => {
    if (!enabled) return;
    setOpenState((prev) => {
      const next = !prev;
      if (next) setHasOpened(true);
      return next;
    });
  }, [enabled]);

  const setChallengeContext = useCallback(
    (owner: AssistantOwnerId, ctx: ActiveAssistantChallengeContext | null) => {
      if (ctx) {
        citeEvidenceRef.current = ctx.onCiteEvidence;
      }
      setChallengeReg((prev) => {
        if (!ctx) {
          if (!prev || prev.owner !== owner) return prev;
          citeEvidenceRef.current = undefined;
          return null;
        }
        const { onCiteEvidence: _cb, ...rest } = ctx;
        if (areChallengeContextsEqual(prev, owner, rest)) {
          return prev;
        }
        return { owner, context: rest };
      });
    },
    []
  );

  const setHintConfig = useCallback(
    (owner: AssistantOwnerId, config: FloatingHintConfig | null) => {
      if (config) {
        revealHintRef.current = config.onRevealHint;
        hintOpenChangeRef.current = config.onOpenChange;
      }
      setHintReg((prev) => {
        if (!config) {
          if (!prev || prev.owner !== owner) return prev;
          revealHintRef.current = undefined;
          hintOpenChangeRef.current = undefined;
          return null;
        }
        const { onRevealHint: _r, onOpenChange: _o, ...rest } = config;
        if (areHintConfigsEqual(prev, owner, rest)) {
          return prev;
        }
        return { owner, config: rest };
      });
    },
    []
  );

  const openAssistantWithEvidence = useCallback(
    (evidence: TutorSelectedEvidence) => {
      if (!enabled) return;
      setSelectedEvidence(evidence);
      setHasOpened(true);
      setOpenState(true);
    },
    [enabled]
  );

  const clearSelectedEvidence = useCallback(() => {
    setSelectedEvidence(null);
  }, []);

  const updateQuota = useCallback((nextQuota: TutorQuotaSummary) => {
    setQuota(nextQuota);
  }, []);

  // Actions context value NEVER changes identity so registering workspaces never re-render
  const actionsValue = useMemo<AiAssistantActions>(
    () => ({
      isGlobalHostActive: enabled,
      setChallengeContext,
      setHintConfig,
      openAssistantWithEvidence,
      clearSelectedEvidence,
      updateQuota,
      setOpen,
      toggleOpen,
    }),
    [
      enabled,
      setChallengeContext,
      setHintConfig,
      openAssistantWithEvidence,
      clearSelectedEvidence,
      updateQuota,
      setOpen,
      toggleOpen,
    ]
  );

  const callbacksValue = useMemo(
    () => ({
      citeEvidenceRef,
      revealHintRef,
      hintOpenChangeRef,
      onRequestSignInRef,
    }),
    []
  );

  const scopeKey = scopeUid ?? 'guest';

  const hostState = useMemo<HostReactiveState>(
    () => ({
      scopeKey,
      open,
      hasOpened,
      selectedEvidence,
      quota,
      challengeReg,
      hintReg,
    }),
    [scopeKey, open, hasOpened, selectedEvidence, quota, challengeReg, hintReg]
  );

  return (
    <AiAssistantActionsContext.Provider value={actionsValue}>
      {children}
      {enabled && (
        <AiAssistantCallbacksContext.Provider value={callbacksValue}>
          <AiAssistantHostStateContext.Provider value={hostState}>
            <AiAssistantHostUI />
          </AiAssistantHostStateContext.Provider>
        </AiAssistantCallbacksContext.Provider>
      )}
    </AiAssistantActionsContext.Provider>
  );
}

function AiAssistantHostUI() {
  const actions = useContext(AiAssistantActionsContext);
  const hostState = useContext(AiAssistantHostStateContext);
  const callbacks = useContext(AiAssistantCallbacksContext);

  const handleToggle = useCallback(() => {
    soundFX.click();
    actions.toggleOpen();
  }, [actions]);

  const handleClose = useCallback(() => {
    actions.setOpen(false);
  }, [actions]);

  const handleCite = useCallback(
    (target: TutorCitationTarget) => {
      callbacks?.citeEvidenceRef.current?.(target);
    },
    [callbacks]
  );

  const handleRequestSignIn = useCallback(() => {
    callbacks?.onRequestSignInRef.current?.();
  }, [callbacks]);

  if (!hostState || !callbacks) return null;

  const { open, hasOpened, selectedEvidence, quota, challengeReg, hintReg } = hostState;
  const activeChallenge = challengeReg?.context ?? null;

  const hintConfig: FloatingHintConfig | undefined = hintReg
    ? {
        ...hintReg.config,
        onRevealHint: () => callbacks.revealHintRef.current?.(),
        ...(callbacks.hintOpenChangeRef.current
          ? { onOpenChange: (next: boolean) => callbacks.hintOpenChangeRef.current?.(next) }
          : {}),
      }
    : undefined;

  return (
    <>
      <FloatingWorkspaceActions
        hint={hintConfig}
        askGemini={{
          open,
          onClick: handleToggle,
          controlsId: 'ai-assistant-drawer',
          label: 'AI Assistant',
        }}
      />

      {(hasOpened || open) && (
        <Suspense fallback={null}>
          <AskGeminiPanel
            key={hostState.scopeKey}
            open={open}
            presentation="drawer"
            challengeType={activeChallenge ? activeChallenge.challengeType : 'general'}
            threadKey={GLOBAL_ASSISTANT_THREAD_KEY}
            challengeTitle={activeChallenge ? activeChallenge.challengeTitle : 'AI Assistant'}
            domain={activeChallenge ? activeChallenge.domain : 'General'}
            difficulty={activeChallenge ? activeChallenge.difficulty : 'General'}
            sessionId={activeChallenge?.sessionId}
            challengeId={activeChallenge?.challengeId}
            roomId={activeChallenge?.roomId}
            isCompleted={activeChallenge ? activeChallenge.isCompleted : false}
            solvedProof={activeChallenge?.solvedProof}
            sealedScenario={activeChallenge?.sealedScenario}
            completionProof={activeChallenge?.completionProof}
            clientSnapshot={activeChallenge?.clientSnapshot}
            revealedHintsCount={activeChallenge?.revealedHintsCount}
            attemptsUsed={activeChallenge?.attemptsUsed}
            knownArtifactIds={activeChallenge?.knownArtifactIds}
            selectedEvidence={activeChallenge ? selectedEvidence : null}
            onClearSelectedEvidence={actions.clearSelectedEvidence}
            onCiteEvidence={activeChallenge ? handleCite : undefined}
            quota={quota}
            onQuotaUpdate={actions.updateQuota}
            onRequestSignIn={handleRequestSignIn}
            onClose={handleClose}
          />
        </Suspense>
      )}
    </>
  );
}

export function useAiAssistantActionsOptional(): AiAssistantActions {
  return useContext(AiAssistantActionsContext);
}

export function useAiAssistant(): AiAssistantActions {
  return useContext(AiAssistantActionsContext);
}
