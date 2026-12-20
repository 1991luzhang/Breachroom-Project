import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  FolderArchive,
  Loader2,
  MoreHorizontal,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { useAiAssistantActionsOptional } from '../contexts/AiAssistantContext';
import { useAuth } from '../contexts/AuthContext';
import {
  DYNAMIC_DOMAIN_CATEGORIES,
  getCategoryForDomain,
  pickRandomDynamicDomain,
} from '../data/dynamicDomains';
import type {
  AccountEntitlement,
  ClientRehydrationSnapshot,
  CloudSyncStatus,
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengeStats,
  DynamicInvestigationField,
  DynamicSessionDraft,
  EvaluationResultStatus,
  GenerationProgressEvent,
  ReplayChallengeResponse,
  ResumeChallengeResponse,
  ReviewChallengeResponse,
  SavedChallengeAttemptRecord,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  SavedInvestigationDraft,
  TutorCitationTarget,
  TutorSelectedEvidence,
} from '../types/game';
import {
  resolveChallengeOptionOrders,
  sanitizeSelectionAnswers,
} from '../utils/academyOptionOrder';
import {
  type ClassifiedDynamicGenerationUiError,
  classifyDynamicGenerationError,
  deleteSavedChallengeFromServer,
  DynamicChallengeApiError,
  EMPTY_DYNAMIC_STATS,
  fetchAccountEntitlements,
  fetchChallengeLibrary,
  fetchDynamicStats,
  fetchMissingScenarioSeals,
  GenerateChallengeError,
  generateDynamicChallengeStream,
  getDynamicDeletedIdsStorageKey,
  giveUpDynamicChallenge,
  isChallengeDeletedError,
  isDraftConflictError,
  isRecoverableDynamicSessionError,
  isValidDynamicSessionId,
  loadLocalDeletedChallengeIds,
  loadLocalDynamicStats,
  provisionGuestSampleSession,
  purgeLegacyLocalDynamicState,
  reconcileLocalDynamicStatsFromValidChallenges,
  recordLocalDeletedChallengeIds,
  recordLocalDynamicStats,
  replayDynamicSession,
  replaySavedChallenge,
  resolveSavedBestScorePercent,
  resumeSavedChallenge,
  revealDynamicChallengeHint,
  reviewSavedChallenge,
  saveChallengeDraftToServer,
  submitDynamicChallengeAnswer,
  syncSavedChallengeFromServer,
  toggleSavedChallengeFavorite,
} from '../utils/dynamicChallenges';
import {
  canGenerateDynamicChallenge,
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  isGuestSampleDynamicChallengeId,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../../shared/guestEntitlements';
import {
  generateIdempotencyKey,
  isAbortError,
  isTimeoutError,
} from '../utils/fetchWithTimeout';
import { getFirebaseRuntimeIdentity } from '../utils/firebase';
import {
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  prepareEncounterSignaturesForRequest,
  type EncounterScenarioSignature,
} from '../../shared/scenarioFingerprint';
import {
  backfillSavedChallengeSealsInFirestore,
  buildSignatureFromPublicChallenge,
  deleteSavedChallengeFromFirestore,
  deleteTutorThreadFromFirestore,
  extractSavedChallengeHydration,
  filterAndPaginateSavedSummaries,
  type FirestoreWriteResult,
  type FirestoreWriteStatus,
  getSavedChallengeHydrationFromFirestore,
  loadAllSavedChallengesWithTombstonesFromFirestore,
  loadEncounterHistoryFromFirestore,
  recordSavedChallengeReplayInFirestore,
  saveChallengeToFirestore,
  toggleSavedChallengeFavoriteInFirestore,
  updateSavedChallengeDraftInFirestore,
  updateSavedChallengeHintsInFirestore,
} from '../utils/firestoreSync';
import {
  clearLocalDynamicDraft,
  deleteGuestChallenge,
  getGuestChallengeRecord,
  getGuestEncounterHistory,
  isSelectionBasedPublicChallenge,
  listLocalDynamicReplayDraftIds,
  loadLocalDynamicDraft,
  pickNewerSavedInvestigationDraft,
  purgeLegacyGuestLibraryState,
  queryGuestChallengeLibrary,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
  saveLocalDynamicDraft,
  saveLocalDynamicDraftWithStatus,
  toggleGuestChallengeFavorite,
  updateGuestChallengeDraft,
  updateGuestChallengeHints,
} from '../utils/guestChallengeLibrary';
import {
  areDraftContentsEqual,
  computeDynamicDraftContentSignature,
  evaluateLocalReplayDraftValidity,
  getValidDraftRevision,
  reconcileDynamicDrafts,
  selectAuthoritativeSummaryDraftMeta,
  selectNewestCommittedDraft,
} from '../utils/dynamicDraftReconciliation';
import {
  resolveSaveProgressState,
  type SaveProgressState,
} from '../utils/saveStatus';
import { soundFX } from '../utils/sound';
import { scrollToPageTopImmediate } from '../utils/scrollNavigation';
import { buildDynamicTutorThreadKey, clearLocalTutorThread } from '../utils/tutorStorage';
import { useIsolatedPaneScroll } from '../utils/useIsolatedPaneScroll';
import { DynamicChallengeSetup } from './dynamic/DynamicChallengeSetup';
import {
  DYNAMIC_FIELD_STATUS_LABELS,
  formatDynamicSelectionAnswerSummary,
  formatDynamicSelectionLabels,
  getResultMeta,
  getRubricAssessmentStyles,
  getSimpleLoadingStatus,
  hasSelectionAnswerInput,
  INITIAL_DYNAMIC_DRAFT,
  INITIAL_LIBRARY_QUERY,
} from './dynamic/dynamicWorkspaceHelpers';
import {
  buildDynamicSolutionAnalysis,
  replaceRawEvidenceIds,
  SolutionAndAnalysisSection,
  type OptionExplanationGroup,
} from './SolutionAndAnalysisSection';
import {
  ChallengeBriefingAndObjective,
  ChallengeWorkspaceHeader,
  CloudSyncIndicator,
  EvaluationFeedbackSection,
  FloatingWorkspaceActions,
  hasMeaningfulTopology,
  InvestigationNotebookSection,
  InvestigationTaskField,
  InvestigationTasksSection,
  LoadingStateCard,
  StatusBanner,
  SubmissionControlsSection,
  WorkspaceEvidenceTopologySection,
  type ChallengeHeaderMetaItem,
  type EvidenceTopologyView,
} from './workspace';

const AskGeminiPanel = lazy(() =>
  import('./AskGeminiPanel').then((m) => ({ default: m.AskGeminiPanel }))
);
const DynamicChallengeLibrary = lazy(() =>
  import('./DynamicChallengeLibrary').then((m) => ({
    default: m.DynamicChallengeLibrary,
  }))
);

export { INITIAL_DYNAMIC_DRAFT };

type DynamicView = 'generate' | 'library' | 'workspace';

interface Props {
  muted?: boolean;
  onToggleMute?: () => void;
  onBackHome: () => void;
  onSwitchToCampaign?: () => void;
  onRequestSignIn: () => void;
  draft?: DynamicSessionDraft;
  onDraftChange?: React.Dispatch<React.SetStateAction<DynamicSessionDraft>>;
  stats?: DynamicChallengeStats;
  onStatsChange?: (stats: DynamicChallengeStats) => void;
  initialView?: DynamicView;
  openLibraryNonce?: number;
  scrollResetNonce?: number;
  libraryQuery?: SavedChallengeLibraryQuery;
  onLibraryQueryChange?: React.Dispatch<React.SetStateAction<SavedChallengeLibraryQuery>>;
}

export function DynamicChallengeWorkspace({
  onBackHome,
  onRequestSignIn,
  draft,
  onDraftChange,
  stats,
  onStatsChange,
  initialView,
  openLibraryNonce = 0,
  scrollResetNonce = 0,
  libraryQuery: controlledLibraryQuery,
  onLibraryQueryChange,
}: Props) {
  const assistantActions = useAiAssistantActionsOptional();
  const isGlobalHostActive = assistantActions.isGlobalHostActive;
  const { authReady = true, user, getFreshToken } = useAuth();
  const uidScope = user?.uid ?? null;
  const uidScopeRef = useRef<string | null>(uidScope);
  uidScopeRef.current = uidScope;
  const prevUidScopeRef = useRef<string | null>(uidScope);
  const authEpochRef = useRef(0);
  const genAbortRef = useRef<AbortController | null>(null);
  const metadataAbortRef = useRef<AbortController | null>(null);
  const libraryAbortRef = useRef<AbortController | null>(null);

  const [uncontrolledDraft, setUncontrolledDraft] = useState<DynamicSessionDraft>(
    INITIAL_DYNAMIC_DRAFT
  );
  const [, setUncontrolledStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats(uidScope)
  );
  void stats;

  const activeDraft = draft ?? uncontrolledDraft;
  const setActiveDraft = onDraftChange ?? setUncontrolledDraft;
  const setDynamicStats = onStatsChange ?? setUncontrolledStats;

  const {
    difficulty,
    selectedDomain,
    challenge,
    answer,
    evaluation,
  } = activeDraft;
  const hasSelectionTasks = Boolean(
    challenge?.investigationFields &&
      challenge.investigationFields.length > 0 &&
      challenge.investigationFields.every(
        (f) => f && Array.isArray(f.options) && f.options.length >= 2
      )
  );
  const selectedAnswers: Record<string, string | string[]> = activeDraft.selectedAnswers ?? {};
  const notes = activeDraft.notes ?? '';
  const bookmarkedEvidenceIds = activeDraft.bookmarkedEvidenceIds ?? [];
  const markedLines = activeDraft.markedLines ?? {};
  const isReviewMode = Boolean(activeDraft.isReviewMode);
  const attemptHistory = activeDraft.attemptHistory ?? [];

  const effectiveSelectedDomain =
    selectedDomain === 'Random Domain' ? 'Any Domain' : selectedDomain;

  const [activeView, setActiveView] = useState<DynamicView>(() => {
    if (initialView) return initialView;
    return draft?.challenge ? 'workspace' : 'generate';
  });
  const lastHandledLibraryNonceRef = useRef(openLibraryNonce);
  const lastHandledScrollNonceRef = useRef(scrollResetNonce);
  const pendingScrollResetRef = useRef(scrollResetNonce > 0);
  const [uncontrolledLibraryQuery, setUncontrolledLibraryQuery] =
    useState<SavedChallengeLibraryQuery>(INITIAL_LIBRARY_QUERY);
  const libraryQuery = controlledLibraryQuery ?? uncontrolledLibraryQuery;
  const setLibraryQuery = onLibraryQueryChange ?? setUncontrolledLibraryQuery;
  const [libraryData, setLibraryData] = useState<SavedChallengeLibraryResponse | null>(null);
  const [rawLibrarySummaries, setRawLibrarySummaries] = useState<SavedChallengeSummary[] | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [failedDeleteId, setFailedDeleteId] = useState<string | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [busyChallengeId, setBusyChallengeId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'resume' | 'replay' | 'review' | 'delete' | null>(null);
  const [draftSyncState, setDraftSyncState] = useState<SaveProgressState>('idle');
  const [saveButtonState, setSaveButtonState] = useState<SaveProgressState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [draftConflict, setDraftConflict] = useState<{
    challengeId: string;
    latestRevision: number;
    cloudDraft: SavedInvestigationDraft | null;
    message: string;
  } | null>(null);
  const [replayDraftIds, setReplayDraftIds] = useState<Set<string>>(() =>
    listLocalDynamicReplayDraftIds(uidScope)
  );
  const [guestSavedFlag, setGuestSavedFlag] = useState<'saved' | 'full' | null>(null);

  const firebaseIdentity = useMemo(() => getFirebaseRuntimeIdentity(), []);
  const libraryQueryRef = useRef<SavedChallengeLibraryQuery>(libraryQuery);
  libraryQueryRef.current = libraryQuery;
  const deletedIdsRef = useRef<Set<string>>(new Set(loadLocalDeletedChallengeIds(uidScope)));
  const hydrationCacheRef = useRef<
    Map<
      string,
      {
        reviewResponse: ReviewChallengeResponse;
        sealedScenario: string | null;
        completionProof: string | null;
        clientSnapshot: ClientRehydrationSnapshot;
      }
    >
  >(new Map());
  const pendingRetryOpsRef = useRef<Array<{ key?: string; run: () => Promise<void> }>>([]);
  const failedDeleteIdRef = useRef<string | null>(null);
  const deleteInFlightRef = useRef<boolean>(false);
  const updateFailedDeleteId = useCallback((id: string | null) => {
    failedDeleteIdRef.current = id;
    setFailedDeleteId(id);
  }, []);
  const clearPendingRetryOp = useCallback((retryKey: string) => {
    pendingRetryOpsRef.current = pendingRetryOpsRef.current.filter(
      (entry) => entry.key !== retryKey
    );
  }, []);
  const encounterHistoryRef = useRef<{
    uid: string | null;
    loaded: boolean;
    entries: EncounterScenarioSignature[];
  }>({ uid: null, loaded: false, entries: [] });

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    const matched = getCategoryForDomain(effectiveSelectedDomain);
    return matched ? matched.id : 'all';
  });
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(
    challenge?.evidence[0]?.id ?? null
  );
  const [evidenceView, setEvidenceView] = useState<EvidenceTopologyView>('evidence');
  const [favoriteOverrides, setFavoriteOverrides] = useState<Record<string, boolean>>({});
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false
  );

  const [showTutor, setShowTutor] = useState(false);
  const [hasOpenedTutor, setHasOpenedTutor] = useState(false);
  const [tutorSelectedEvidence, setTutorSelectedEvidence] =
    useState<TutorSelectedEvidence | null>(null);
  const [evidenceFocusTarget, setEvidenceFocusTarget] = useState<{
    artifactId: string;
    lineNumber?: number;
    nonce: number;
  } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [genProgressCurrent, setGenProgressCurrent] = useState<GenerationProgressEvent | null>(
    null
  );
  const [genElapsedSec, setGenElapsedSec] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [genErrorCode, setGenErrorCode] = useState<string | null>(null);
  const [genErrorDetails, setGenErrorDetails] =
    useState<ClassifiedDynamicGenerationUiError | null>(null);
  const [revealingHint, setRevealingHint] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewingSolution, setViewingSolution] = useState(false);
  const [confirmViewSolution, setConfirmViewSolution] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [replayingActive, setReplayingActive] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [modifiedAfterEvalIds, setModifiedAfterEvalIds] = useState<string[]>([]);
  const [sessionBestPercentByKey, setSessionBestPercentByKey] = useState<Record<string, number>>(
    {}
  );
  const leftPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const rightPaneScrollRef = useIsolatedPaneScroll<HTMLFormElement>(1024);

  const challengeIdentity = challenge?.challengeId || challenge?.sessionId || null;
  const hydratedLocalDraftKeyRef = useRef<string | null>(null);
  const draftRevisionByChallengeRef = useRef<Map<string, number>>(new Map());
  const computedOrderByChallengeRef = useRef<Record<string, Record<string, string[]>>>({});
  const persistedInitialOrderKeyRef = useRef<string | null>(null);

  const storedOptionOrderSig = useMemo(
    () =>
      activeDraft.optionOrderByField && Object.keys(activeDraft.optionOrderByField).length > 0
        ? JSON.stringify(activeDraft.optionOrderByField)
        : '',
    [activeDraft.optionOrderByField]
  );

  const resolvedOptionOrders = useMemo(() => {
    if (
      !hasSelectionTasks ||
      !challenge?.investigationFields ||
      challenge.investigationFields.length === 0 ||
      !challengeIdentity
    ) {
      return null;
    }
    const orderCacheKey = `${uidScope ?? 'guest'}:${challengeIdentity}:${
      challenge.isReplay ? 'replay' : 'primary'
    }`;
    const storedOrder =
      storedOptionOrderSig && activeDraft.optionOrderByField
        ? activeDraft.optionOrderByField
        : undefined;
    const savedLocalOrder =
      !storedOrder && !computedOrderByChallengeRef.current[orderCacheKey]
        ? (loadLocalDynamicDraft(uidScope, challenge.challengeId)?.draft.optionOrderByField ??
            loadLocalDynamicDraft(uidScope, challenge.sessionId)?.draft.optionOrderByField)
        : undefined;
    const seedOrder =
      storedOrder ?? computedOrderByChallengeRef.current[orderCacheKey] ?? savedLocalOrder;
    const resolved = resolveChallengeOptionOrders(
      challenge.investigationFields,
      seedOrder,
      uidScope,
      challengeIdentity
    );
    computedOrderByChallengeRef.current[orderCacheKey] = resolved.optionOrderByField;
    return resolved;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasSelectionTasks,
    challengeIdentity,
    challenge?.isReplay,
    challenge?.investigationFields,
    uidScope,
    storedOptionOrderSig,
  ]);

  const effectiveOptionOrderByField = useMemo(
    () => resolvedOptionOrders?.optionOrderByField ?? activeDraft.optionOrderByField ?? {},
    [resolvedOptionOrders, activeDraft.optionOrderByField]
  );

  useEffect(() => {
    setModifiedAfterEvalIds([]);
    setReplayError(null);
    setSaveButtonState('idle');
  }, [challengeIdentity]);
  const [entitlement, setEntitlement] = useState<AccountEntitlement | null>(null);

  const generatingRef = useRef(false);
  const submittingRef = useRef(false);
  const revealingHintRef = useRef(false);
  const viewingSolutionRef = useRef(false);
  const genOpIdRef = useRef(0);
  const submitOpIdRef = useRef(0);
  const hintOpIdRef = useRef(0);
  const solutionOpIdRef = useRef(0);
  const libraryActionOpIdRef = useRef(0);
  const pendingGenKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const pendingSubmitKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const pendingHintKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const pendingGiveUpKeyRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const inFlightSessionRecoveryRef = useRef<{
    challengeId: string;
    promise: Promise<string | null>;
  } | null>(null);
  const proactiveRecoveryAttemptedRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const activeSessionIdRef = useRef<string | null>(challenge?.sessionId ?? null);
  activeSessionIdRef.current = challenge?.sessionId ?? null;
  const activeChallengeIdRef = useRef<string | null>(challenge?.challengeId ?? null);
  activeChallengeIdRef.current = challenge?.challengeId ?? null;
  const activeChallengeIdentityRef = useRef<string | null>(challengeIdentity);
  activeChallengeIdentityRef.current = challengeIdentity;
  const evaluationRef = useRef<HTMLElement | null>(null);
  const evidenceSectionRef = useRef<HTMLDivElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const savedScrollYRef = useRef<number>(0);
  const lastSavedDraftRef = useRef<{ challengeKey: string | null; sig: string | null }>({
    challengeKey: null,
    sig: null,
  });

  useEffect(() => {
    if (showTutor) {
      setHasOpenedTutor(true);
    }
  }, [showTutor]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      genOpIdRef.current += 1;
      submitOpIdRef.current += 1;
      hintOpIdRef.current += 1;
      solutionOpIdRef.current += 1;
      libraryActionOpIdRef.current += 1;
      pendingGenKeyRef.current = null;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      inFlightSessionRecoveryRef.current = null;
      proactiveRecoveryAttemptedRef.current = null;
      genAbortRef.current?.abort();
      genAbortRef.current = null;
      metadataAbortRef.current?.abort();
      metadataAbortRef.current = null;
      libraryAbortRef.current?.abort();
      libraryAbortRef.current = null;
      generatingRef.current = false;
      submittingRef.current = false;
      revealingHintRef.current = false;
      viewingSolutionRef.current = false;
      deleteInFlightRef.current = false;
    };
  }, []);

  const isCompleted = Boolean(
    isReviewMode ||
      (evaluation &&
        (evaluation.completed || evaluation.gaveUp || evaluation.canRetry === false))
  );
  const isCompletedRef = useRef(isCompleted);
  isCompletedRef.current = isCompleted;
  const draftSaveSeqRef = useRef(0);
  const pendingDraftTimerRef = useRef<number | null>(null);

  // Restore saved local draft when entering/remounting an unfinished or replay Dynamic challenge with empty inputs
  useEffect(() => {
    if (prevUidScopeRef.current !== uidScope) {
      return;
    }
    if (!challenge || !challengeIdentity || isReviewMode || isCompleted) {
      return;
    }
    const hydrationKey = `${uidScope ?? 'guest'}:${challengeIdentity}:${challenge.isReplay ? 'replay' : 'primary'}`;
    if (hydratedLocalDraftKeyRef.current === hydrationKey) {
      return;
    }
    hydratedLocalDraftKeyRef.current = hydrationKey;

    if (challenge.challengeId && deletedIdsRef.current.has(challenge.challengeId)) {
      return;
    }

    const savedLocal =
      loadLocalDynamicDraft(uidScope, challenge.challengeId) ??
      loadLocalDynamicDraft(uidScope, challenge.sessionId);

    const hasExistingInput =
      hasSelectionAnswerInput(activeDraft.selectedAnswers) ||
      Boolean(activeDraft.answer && activeDraft.answer.trim().length > 0) ||
      Boolean(activeDraft.notes && activeDraft.notes.trim().length > 0) ||
      (activeDraft.bookmarkedEvidenceIds?.length ?? 0) > 0 ||
      Object.keys(activeDraft.markedLines ?? {}).length > 0;
    if (hasExistingInput) {
      if (
        challenge.challengeId &&
        !draftRevisionByChallengeRef.current.has(challenge.challengeId) &&
        savedLocal &&
        savedLocal.isReplay === Boolean(challenge.isReplay)
      ) {
        const currentSnapshot: SavedInvestigationDraft = {
          answer: activeDraft.answer ?? '',
          answerFormat: 'selection',
          selectedAnswers: activeDraft.selectedAnswers ?? {},
          ...(activeDraft.optionOrderByField
            ? { optionOrderByField: activeDraft.optionOrderByField }
            : {}),
          notes: activeDraft.notes ?? '',
          bookmarkedEvidenceIds: activeDraft.bookmarkedEvidenceIds ?? [],
          markedLines: activeDraft.markedLines ?? {},
          updatedAt: savedLocal.draft.updatedAt,
        };
        const localHydratedRev =
          savedLocal.baseRevision ?? getValidDraftRevision(savedLocal.draft) ?? undefined;
        if (
          localHydratedRev !== undefined &&
          areDraftContentsEqual(savedLocal.draft, currentSnapshot)
        ) {
          draftRevisionByChallengeRef.current.set(challenge.challengeId, localHydratedRev);
        }
      }
      return;
    }

    if (!savedLocal || savedLocal.isReplay !== Boolean(challenge.isReplay)) {
      return;
    }
    const localHydratedRev =
      savedLocal.baseRevision ?? getValidDraftRevision(savedLocal.draft) ?? undefined;
    if (challenge.challengeId && localHydratedRev !== undefined) {
      draftRevisionByChallengeRef.current.set(challenge.challengeId, localHydratedRev);
    }
    const restoredSelections =
      hasSelectionTasks && challenge.investigationFields && savedLocal.draft.selectedAnswers
        ? sanitizeSelectionAnswers(challenge.investigationFields, savedLocal.draft.selectedAnswers)
        : {};
    const restoredOptionOrder =
      savedLocal.draft.optionOrderByField &&
      typeof savedLocal.draft.optionOrderByField === 'object'
        ? savedLocal.draft.optionOrderByField
        : undefined;
    setActiveDraft((prev) => {
      if (!prev.challenge) return prev;
      const prevId = prev.challenge.challengeId || prev.challenge.sessionId;
      if (prevId !== challengeIdentity) return prev;
      return {
        ...prev,
        answerFormat: 'selection',
        selectedAnswers: restoredSelections,
        ...(restoredOptionOrder ? { optionOrderByField: restoredOptionOrder } : {}),
        answer: hasSelectionTasks
          ? formatDynamicSelectionAnswerSummary(
              prev.challenge.investigationFields ?? [],
              restoredSelections
            ) || savedLocal.draft.answer
          : savedLocal.draft.answer,
        notes: savedLocal.draft.notes ?? '',
        bookmarkedEvidenceIds: savedLocal.draft.bookmarkedEvidenceIds ?? [],
        markedLines: savedLocal.draft.markedLines ?? {},
      };
    });
  }, [
    uidScope,
    challenge,
    challengeIdentity,
    hasSelectionTasks,
    isReviewMode,
    isCompleted,
    activeDraft.selectedAnswers,
    activeDraft.answer,
    activeDraft.notes,
    activeDraft.bookmarkedEvidenceIds,
    activeDraft.markedLines,
    setActiveDraft,
  ]);

  // Persist initial randomized option order to local draft once per challenge session so zero-edit refreshes keep order
  useEffect(() => {
    if (prevUidScopeRef.current !== uidScope) {
      return;
    }
    if (
      !hasSelectionTasks ||
      !challenge ||
      !challengeIdentity ||
      isReviewMode ||
      isCompleted ||
      !resolvedOptionOrders
    ) {
      return;
    }
    const key = `${uidScope ?? 'guest'}:${challengeIdentity}:${challenge.isReplay ? 'replay' : 'primary'}`;
    if (persistedInitialOrderKeyRef.current === key) {
      return;
    }
    persistedInitialOrderKeyRef.current = key;
    const existingLocal =
      loadLocalDynamicDraft(uidScope, challenge.challengeId) ??
      loadLocalDynamicDraft(uidScope, challenge.sessionId);
    if (existingLocal?.draft.optionOrderByField && Object.keys(existingLocal.draft.optionOrderByField).length > 0) {
      return;
    }
    const seedPayload: SavedInvestigationDraft = {
      answer: hasSelectionTasks
        ? formatDynamicSelectionAnswerSummary(challenge.investigationFields ?? [], selectedAnswers)
        : answer,
      answerFormat: 'selection',
      selectedAnswers,
      optionOrderByField: resolvedOptionOrders.optionOrderByField,
      notes,
      bookmarkedEvidenceIds,
      markedLines,
      updatedAt: new Date().toISOString(),
    };
    saveLocalDynamicDraft(uidScope, challengeIdentity, seedPayload, {
      isReplay: Boolean(challenge.isReplay),
    });
  }, [
    hasSelectionTasks,
    challenge,
    challengeIdentity,
    isReviewMode,
    isCompleted,
    resolvedOptionOrders,
    uidScope,
    selectedAnswers,
    answer,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
  ]);

  const canReplayActiveChallenge = Boolean(
    challenge &&
      ((user && challenge.challengeId) ||
        isGuestSampleDynamicChallengeId(challenge.challengeId) ||
        isValidDynamicSessionId(challenge.sessionId))
  );

  const isLiveServerSessionId = useCallback(
    (sessionId: string | null | undefined, targetChallengeId?: string | null): boolean => {
      if (!isValidDynamicSessionId(sessionId)) return false;
      if (
        isGuestSampleDynamicChallengeId(targetChallengeId) &&
        sessionId!.trim() === GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID
      ) {
        return false;
      }
      return true;
    },
    []
  );

  const hasTopology = hasMeaningfulTopology(challenge?.topology);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Close header overflow menu on outside click or Escape
  useEffect(() => {
    if (!showHeaderMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(event.target as Node)) {
        setShowHeaderMenu(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowHeaderMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showHeaderMenu]);

  useEffect(() => {
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
    setDraftConflict((prev) =>
      prev && challenge?.challengeId && prev.challengeId === challenge.challengeId ? prev : null
    );
    if (challengeIdentity) {
      setEvidenceView('evidence');
    }
  }, [challengeIdentity, challenge?.challengeId]);

  useEffect(() => {
    if (!challenge) {
      setActiveArtifactId(null);
      return;
    }
    const exists = challenge.evidence.some((ev) => ev.id === activeArtifactId);
    if (!exists) {
      setActiveArtifactId(challenge.evidence[0]?.id ?? null);
    }
  }, [challengeIdentity, challenge?.evidence, activeArtifactId]);

  useEffect(() => {
    if (evidenceView === 'topology' && !hasTopology) {
      setEvidenceView('evidence');
    }
  }, [evidenceView, hasTopology]);

  // Honest elapsed-seconds counter while real backend progress streams in
  useEffect(() => {
    if (!generating) {
      setGenElapsedSec(0);
      return;
    }
    const started = Date.now();
    setGenElapsedSec(0);
    const interval = window.setInterval(() => {
      setGenElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [generating]);

  // Immediately abort stale requests & clear account-specific workspace state on user switch / sign-out
  useEffect(() => {
    if (prevUidScopeRef.current === uidScope) {
      return;
    }
    const previousScope = prevUidScopeRef.current;
    prevUidScopeRef.current = uidScope;
    authEpochRef.current += 1;
    genOpIdRef.current += 1;
    submitOpIdRef.current += 1;
    hintOpIdRef.current += 1;
    solutionOpIdRef.current += 1;
    libraryActionOpIdRef.current += 1;
    pendingGenKeyRef.current = null;
    pendingSubmitKeyRef.current = null;
    pendingHintKeyRef.current = null;
    pendingGiveUpKeyRef.current = null;
    inFlightSessionRecoveryRef.current = null;
    proactiveRecoveryAttemptedRef.current = null;
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    metadataAbortRef.current?.abort();
    metadataAbortRef.current = null;
    libraryAbortRef.current?.abort();
    libraryAbortRef.current = null;
    generatingRef.current = false;
    submittingRef.current = false;
    revealingHintRef.current = false;
    viewingSolutionRef.current = false;
    setGenerating(false);
    setGenProgressCurrent(null);
    setGenError(null);
    setGenErrorCode(null);
    setGenErrorDetails(null);
    setHintError(null);
    setSubmitError(null);
    setConfirmViewSolution(false);
    setViewingSolution(false);
    setSubmitting(false);
    setRevealingHint(false);
    setBusyChallengeId(null);
    setBusyAction(null);
    setLibraryData(null);
    setRawLibrarySummaries(null);
    setLibraryError(null);
    failedDeleteIdRef.current = null;
    setFailedDeleteId(null);
    deleteInFlightRef.current = false;
    setLibraryLoading(false);
    setCloudSyncStatus('idle');
    setCloudSyncError(null);
    deletedIdsRef.current = new Set(loadLocalDeletedChallengeIds(uidScope));
    draftRevisionByChallengeRef.current.clear();
    hydrationCacheRef.current.clear();
    encounterHistoryRef.current = { uid: uidScope, loaded: false, entries: [] };
    pendingRetryOpsRef.current = [];
    setEntitlement(null);
    setDraftSyncState('idle');
    setSaveButtonState('idle');
    setSaveError(null);
    setDraftConflict(null);
    setReplayDraftIds(listLocalDynamicReplayDraftIds(uidScope));
    hydratedLocalDraftKeyRef.current = null;
    persistedInitialOrderKeyRef.current = null;
    lastSavedDraftRef.current = { challengeKey: null, sig: null };
    setGuestSavedFlag(null);
    setShowTutor(false);
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
    setBusyChallengeId(null);
    setBusyAction(null);
    setActiveView('generate');
    setFavoriteOverrides({});

    if (!onStatsChange) {
      setUncontrolledStats(uidScope ? EMPTY_DYNAMIC_STATS : loadLocalDynamicStats(null));
    }
    if (!onDraftChange) {
      setUncontrolledDraft(INITIAL_DYNAMIC_DRAFT);
    } else if (previousScope !== null) {
      onDraftChange(INITIAL_DYNAMIC_DRAFT);
    } else if (!uidScope) {
      onDraftChange((prev) =>
        prev.challenge && !isGuestSampleDynamicChallengeId(prev.challenge.challengeId)
          ? INITIAL_DYNAMIC_DRAFT
          : prev
      );
    }
  }, [uidScope, onDraftChange, onStatsChange]);

  const recordCloudSyncFailure = useCallback(
    (
      err: unknown,
      retryOp?: () => Promise<void>,
      expectedEpoch?: number,
      expectedScope?: string | null,
      retryKey?: string
    ) => {
      if (
        expectedEpoch !== undefined &&
        (authEpochRef.current !== expectedEpoch || uidScopeRef.current !== expectedScope)
      ) {
        return;
      }
      const rawMessage =
        err instanceof Error && err.message
          ? err.message
          : 'Cloud synchronization failed. Your local work is preserved—click Retry Sync to try again.';
      const requestId =
        err instanceof DynamicChallengeApiError && err.requestId ? err.requestId : undefined;
      const message =
        requestId && !rawMessage.includes(requestId)
          ? `${rawMessage} (Ref: ${requestId})`
          : rawMessage;
      setCloudSyncStatus('error');
      setCloudSyncError(message);
      if (retryOp) {
        if (retryKey) {
          pendingRetryOpsRef.current = pendingRetryOpsRef.current.filter(
            (entry) => entry.key !== retryKey
          );
        }
        if (pendingRetryOpsRef.current.length >= 20) {
          pendingRetryOpsRef.current.shift();
        }
        pendingRetryOpsRef.current.push({ key: retryKey, run: retryOp });
      }
    },
    []
  );

  const recordDraftRevision = useCallback((challengeId: string | null | undefined, revision: unknown) => {
    if (!challengeId || typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) {
      return;
    }
    const prev = draftRevisionByChallengeRef.current.get(challengeId);
    if (prev === undefined || revision > prev) {
      draftRevisionByChallengeRef.current.set(challengeId, revision);
    }
  }, []);

  /**
   * Binds the workspace's expected revision strictly to the loaded/reconciled draft record.
   * Unlike recordDraftRevision, this never inherits a higher stale revision from an unrelated draft.
   */
  const setBoundDraftRevision = useCallback(
    (challengeId: string | null | undefined, revision: number | undefined) => {
      if (!challengeId) return;
      if (typeof revision === 'number' && Number.isInteger(revision) && revision >= 0) {
        draftRevisionByChallengeRef.current.set(challengeId, revision);
      } else {
        draftRevisionByChallengeRef.current.delete(challengeId);
      }
    },
    []
  );

  const runTrackedFirestoreWriteDetailed = useCallback(
    async (
      op: () => Promise<FirestoreWriteResult | void>,
      expectedEpoch: number,
      expectedScope: string | null
    ): Promise<FirestoreWriteResult> => {
      if (!expectedScope || authEpochRef.current !== expectedEpoch || uidScopeRef.current !== expectedScope) {
        return { ok: false, status: 'auth_changed', message: 'Authentication state changed before saving.' };
      }
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const result = await op();
        const confirmed = Boolean(result && result.ok === true && result.status === 'written');
        if (!confirmed) {
          const status: FirestoreWriteStatus = result?.status ?? 'no_op';
          const message =
            result?.message ||
            (status === 'stale_conflict'
              ? 'A newer draft version exists in cloud storage. Your local edits were preserved.'
              : status === 'metadata_only'
                ? 'Challenge metadata was updated, but your draft changes were not persisted.'
                : status === 'deleted'
                  ? 'This challenge has been permanently deleted.'
                  : status === 'not_found'
                    ? 'Saved challenge record was not found in cloud storage.'
                    : status === 'auth_changed'
                      ? 'Authentication state changed before saving.'
                      : 'Cloud save did not confirm that data was written.');
          if (
            status !== 'auth_changed' &&
            status !== 'deleted' &&
            authEpochRef.current === expectedEpoch &&
            uidScopeRef.current === expectedScope
          ) {
            setCloudSyncStatus('error');
            setCloudSyncError(message);
          }
          return {
            ok: false,
            status,
            ...(typeof result?.draftRevision === 'number' ? { draftRevision: result.draftRevision } : {}),
            ...(typeof result?.draftPersisted === 'boolean' ? { draftPersisted: result.draftPersisted } : {}),
            ...(typeof result?.metadataPersisted === 'boolean'
              ? { metadataPersisted: result.metadataPersisted }
              : {}),
            ...(result?.existingDraft !== undefined ? { existingDraft: result.existingDraft } : {}),
            ...(result?.updatedAt ? { updatedAt: result.updatedAt } : {}),
            message,
          };
        }
        if (authEpochRef.current === expectedEpoch && uidScopeRef.current === expectedScope) {
          if (pendingRetryOpsRef.current.length === 0) {
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          }
        }
        return result as FirestoreWriteResult;
      } catch (err) {
        const retryWrapper = async () => {
          const retryRes = await op();
          if (!retryRes || !retryRes.ok || retryRes.status !== 'written') {
            throw new Error(retryRes?.message || 'Cloud save did not confirm that data was written.');
          }
        };
        recordCloudSyncFailure(err, retryWrapper, expectedEpoch, expectedScope);
        return {
          ok: false,
          status: 'no_op',
          message: err instanceof Error ? err.message : 'Cloud Firestore write failed.',
        };
      }
    },
    [recordCloudSyncFailure]
  );

  const runTrackedFirestoreWrite = useCallback(
    async (
      op: () => Promise<FirestoreWriteResult | void>,
      expectedEpoch: number,
      expectedScope: string | null
    ): Promise<boolean> => {
      const res = await runTrackedFirestoreWriteDetailed(op, expectedEpoch, expectedScope);
      return Boolean(res.ok && res.status === 'written');
    },
    [runTrackedFirestoreWriteDetailed]
  );

  const applyAuthoritativeDeletion = useCallback(
    (
      challengeId: string,
      scope: string | null,
      options?: { notice?: string; closeIfOpen?: boolean }
    ) => {
      if (!challengeId) return;
      if (scope) {
        recordLocalDeletedChallengeIds(scope, [challengeId]);
      }
      purgeLegacyLocalDynamicState(scope, [challengeId]);
      clearLocalDynamicDraft(scope, challengeId);
      clearLocalTutorThread(buildDynamicTutorThreadKey(challengeId), scope);

      if (uidScopeRef.current !== scope) return;

      deletedIdsRef.current.add(challengeId);
      draftRevisionByChallengeRef.current.delete(challengeId);
      hydrationCacheRef.current.delete(challengeId);
      setReplayDraftIds(listLocalDynamicReplayDraftIds(scope));
      setRawLibrarySummaries((prev) => {
        if (!prev) return prev;
        const next = prev.filter((item) => item.challengeId !== challengeId);
        setLibraryData(filterAndPaginateSavedSummaries(next, libraryQueryRef.current));
        return next;
      });
      setFavoriteOverrides((prev) => {
        if (!(challengeId in prev)) return prev;
        const next = { ...prev };
        delete next[challengeId];
        return next;
      });

      if (activeChallengeIdRef.current === challengeId) {
        if (pendingDraftTimerRef.current !== null) {
          window.clearTimeout(pendingDraftTimerRef.current);
          pendingDraftTimerRef.current = null;
        }
        draftSaveSeqRef.current += 1;
        setDraftSyncState('idle');
        setSaveButtonState('idle');
        setSaveError(null);
        setDraftConflict((prev) => (prev?.challengeId === challengeId ? null : prev));
        setActiveDraft((prev) => {
          if (options?.closeIfOpen) {
            return {
              ...INITIAL_DYNAMIC_DRAFT,
              difficulty: prev.difficulty,
              selectedDomain: prev.selectedDomain,
            };
          }
          return {
            ...prev,
            challenge: prev.challenge
              ? { ...prev.challenge, savedToLibrary: false }
              : prev.challenge,
          };
        });
        if (options?.closeIfOpen) {
          setActiveView('library');
        }
        if (options?.notice) {
          setLibraryError(options.notice);
          setSubmitError(options.notice);
        }
      }
    },
    []
  );

  // Cross-tab tombstone synchronization: when another tab deletes a challenge for the same user,
  // immediately remove it from memory/UI and close it if open so it cannot be saved or resumed.
  useEffect(() => {
    if (typeof window === 'undefined' || !uidScope) return;
    const key = getDynamicDeletedIdsStorageKey(uidScope);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue) as unknown;
        if (!Array.isArray(parsed)) return;
        for (const id of parsed) {
          if (typeof id === 'string' && id.trim() && !deletedIdsRef.current.has(id.trim())) {
            applyAuthoritativeDeletion(id.trim(), uidScope, {
              closeIfOpen: true,
              notice: 'This challenge was deleted in another browser tab or device.',
            });
          }
        }
      } catch {
        // Ignore malformed cross-tab storage payloads
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [uidScope, applyAuthoritativeDeletion]);

  const refreshLibrary = useCallback(
    async (queryOverride?: SavedChallengeLibraryQuery) => {
      if (!authReady || deleteInFlightRef.current) return;
      libraryAbortRef.current?.abort();
      const controller = new AbortController();
      libraryAbortRef.current = controller;
      const epoch = authEpochRef.current;
      const scopeAtStart = uidScopeRef.current;

      const effectiveQuery = queryOverride ?? libraryQueryRef.current;
      if (!failedDeleteIdRef.current) {
        setLibraryError(null);
      }
      if (!scopeAtStart) {
        setCloudSyncStatus('idle');
        setCloudSyncError(null);
        const purgedGuest = purgeLegacyGuestLibraryState();
        if (purgedGuest.purgedChallengeIds.length > 0) {
          purgeLegacyLocalDynamicState(null, purgedGuest.purgedChallengeIds);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(null));
          setDynamicStats(
            reconcileLocalDynamicStatsFromValidChallenges(null, purgedGuest.remainingRecords)
          );
        }
        setLibraryData(queryGuestChallengeLibrary(effectiveQuery));
        return;
      }
      setLibraryLoading(true);
      if (!failedDeleteIdRef.current) {
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
      }
      try {
        const token = await getFreshToken();
        if (
          controller.signal.aborted ||
          deleteInFlightRef.current ||
          authEpochRef.current !== epoch ||
          uidScopeRef.current !== scopeAtStart
        ) {
          return;
        }
        if (!token) {
          setLibraryData(null);
          setCloudSyncStatus('idle');
          return;
        }

        const [backendResult, firestoreResult] = await Promise.allSettled([
          fetchChallengeLibrary({ ...INITIAL_LIBRARY_QUERY, pageSize: 100 }, token, controller.signal),
          user ? loadAllSavedChallengesWithTombstonesFromFirestore(user) : Promise.resolve(null),
        ]);
        if (
          controller.signal.aborted ||
          deleteInFlightRef.current ||
          authEpochRef.current !== epoch ||
          uidScopeRef.current !== scopeAtStart
        ) {
          return;
        }

        const backendData = backendResult.status === 'fulfilled' ? backendResult.value : null;
        const backendErr = backendResult.status === 'rejected' ? backendResult.reason : null;
        const firestoreLoaded =
          firestoreResult.status === 'fulfilled' ? firestoreResult.value : null;
        const firestoreErr =
          firestoreResult.status === 'rejected' ? firestoreResult.reason : null;

        if (firestoreErr && !failedDeleteIdRef.current) {
          recordCloudSyncFailure(firestoreErr, undefined, epoch, scopeAtStart);
        }

        // Case 1: Active Firestore connection returned authoritative state
        if (firestoreLoaded) {
          const backendDeletedIds = Array.isArray(backendData?.deletedIds)
            ? backendData.deletedIds
            : [];
          const localDeletedIds = loadLocalDeletedChallengeIds(scopeAtStart);
          const deletedSet = new Set([
            ...firestoreLoaded.deletedIds,
            ...backendDeletedIds,
            ...localDeletedIds,
          ]);
          deletedIdsRef.current = deletedSet;
          if (deletedSet.size > 0) {
            recordLocalDeletedChallengeIds(scopeAtStart, Array.from(deletedSet));
          }

          hydrationCacheRef.current.clear();
          for (const [docId, rawDoc] of Object.entries(firestoreLoaded.rawDocsById)) {
            if (deletedSet.has(docId)) continue;
            const extracted = extractSavedChallengeHydration(rawDoc, docId);
            hydrationCacheRef.current.set(docId, extracted);
            // Background library sync must NEVER silently advance the expected revision of an
            // actively edited draft without adopting its content or obtaining user approval.
            if (
              docId === activeChallengeIdRef.current &&
              !isCompletedRef.current &&
              !latestFlushStateRef.current.isReviewMode
            ) {
              const cloudDraft = extracted.reviewResponse.draftState ?? null;
              const cloudRev = getValidDraftRevision(cloudDraft);
              const activeRev = draftRevisionByChallengeRef.current.get(docId);
              if (cloudDraft && cloudRev !== null && (activeRev === undefined || cloudRev > activeRev)) {
                const currentPayload = latestFlushStateRef.current.buildPayload();
                if (areDraftContentsEqual(cloudDraft, currentPayload)) {
                  recordDraftRevision(docId, cloudRev);
                } else {
                  setDraftConflict({
                    challengeId: docId,
                    latestRevision: cloudRev,
                    cloudDraft,
                    message:
                      'A newer draft version was saved on another device. Your current edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
                  });
                }
              }
            }
          }
          if (Array.isArray(firestoreLoaded.encounterHistory)) {
            const baseEntries =
              encounterHistoryRef.current.uid === scopeAtStart
                ? encounterHistoryRef.current.entries
                : [];
            encounterHistoryRef.current = {
              uid: scopeAtStart,
              loaded: true,
              entries: mergeEncounterSignatures(
                baseEntries,
                firestoreLoaded.encounterHistory,
                MAX_ENCOUNTER_HISTORY_ENTRIES
              ),
            };
          }

          const byId = new Map<string, SavedChallengeSummary>();
          const staleFirestoreDeleteIds: string[] = [];
          for (const s of firestoreLoaded.summaries) {
            if (deletedSet.has(s.challengeId)) {
              staleFirestoreDeleteIds.push(s.challengeId);
              continue;
            }
            byId.set(s.challengeId, s);
          }
          if (
            failedDeleteIdRef.current &&
            deletedSet.has(failedDeleteIdRef.current) &&
            !staleFirestoreDeleteIds.includes(failedDeleteIdRef.current)
          ) {
            clearPendingRetryOp(`delete:${failedDeleteIdRef.current}`);
            updateFailedDeleteId(null);
            setLibraryError(null);
          }

          const reconcileToFirestoreIds: Array<{ id: string; isCompleted: boolean }> = [];
          const staleDeleteIds: string[] = [];

          if (backendData) {
            for (const item of backendData.items) {
              if (deletedSet.has(item.challengeId)) {
                staleDeleteIds.push(item.challengeId);
                continue;
              }
              const existing = byId.get(item.challengeId);
              if (!existing) {
                byId.set(item.challengeId, item);
                reconcileToFirestoreIds.push({
                  id: item.challengeId,
                  isCompleted: item.status === 'completed',
                });
              } else {
                const mergedBestScore = Math.max(existing.bestScore, item.bestScore);
                const mergedBestScorePercent = Math.max(
                  existing.bestScorePercent,
                  item.bestScorePercent
                );
                const mergedStatus: 'unfinished' | 'completed' =
                  existing.status === 'completed' || item.status === 'completed'
                    ? 'completed'
                    : 'unfinished';
                const fsDraftForItem =
                  hydrationCacheRef.current.get(item.challengeId)?.reviewResponse.draftState ?? null;
                const authoritativeDraftMeta = selectAuthoritativeSummaryDraftMeta({
                  firestoreSummary: existing,
                  backendSummary: item,
                  firestoreDraft: fsDraftForItem,
                });
                const backendFresher =
                  (item.status === 'completed' && existing.status !== 'completed') ||
                  item.bestScore > existing.bestScore ||
                  item.bestScorePercent > existing.bestScorePercent;
                const firestoreHasHigherScore =
                  existing.bestScore > item.bestScore ||
                  existing.bestScorePercent > item.bestScorePercent;
                const draftMetaDiffers =
                  Boolean(existing.hasInProgressReplayDraft) !==
                    authoritativeDraftMeta.hasInProgressReplayDraft ||
                  Boolean(existing.hasDraft) !== authoritativeDraftMeta.hasDraft ||
                  (existing.draftRevision ?? null) !== authoritativeDraftMeta.draftRevision ||
                  existing.draftCompleted !== authoritativeDraftMeta.draftCompleted ||
                  item.replayCount > existing.replayCount;
                if (
                  backendFresher ||
                  firestoreHasHigherScore ||
                  draftMetaDiffers ||
                  authoritativeDraftMeta.source === 'backend'
                ) {
                  const base = backendFresher ? item : existing;
                  byId.set(item.challengeId, {
                    ...base,
                    status: mergedStatus,
                    solved: existing.solved || item.solved,
                    gaveUp: existing.gaveUp || item.gaveUp,
                    solutionUnlocked: existing.solutionUnlocked || item.solutionUnlocked,
                    bestScore: mergedBestScore,
                    bestScorePercent: mergedBestScorePercent,
                    attemptsCount: Math.max(existing.attemptsCount, item.attemptsCount),
                    hintsRevealed: Math.max(existing.hintsRevealed, item.hintsRevealed),
                    favorite: existing.favorite || item.favorite,
                    replayCount: Math.max(existing.replayCount, item.replayCount),
                    hasDraft: authoritativeDraftMeta.hasDraft,
                    hasInProgressReplayDraft: authoritativeDraftMeta.hasInProgressReplayDraft,
                    draftRevision: authoritativeDraftMeta.draftRevision,
                    ...(typeof authoritativeDraftMeta.draftCompleted === 'boolean'
                      ? { draftCompleted: authoritativeDraftMeta.draftCompleted }
                      : {}),
                    completedAt: existing.completedAt ?? item.completedAt,
                  });
                  if (backendFresher) {
                    reconcileToFirestoreIds.push({
                      id: item.challengeId,
                      isCompleted: mergedStatus === 'completed',
                    });
                  }
                }
              }
            }
          }

          const mergedList = Array.from(byId.values());
          // Invalidate outdated synchronized local replay drafts superseded by newer completed cloud revisions
          for (const summaryItem of mergedList) {
            const localEntry = loadLocalDynamicDraft(scopeAtStart, summaryItem.challengeId);
            if (!localEntry?.isReplay) continue;
            const fsDraft =
              hydrationCacheRef.current.get(summaryItem.challengeId)?.reviewResponse.draftState ??
              null;
            const replayValidity = evaluateLocalReplayDraftValidity({
              localEntry,
              cloudDraft: fsDraft,
              cloudSummary: summaryItem,
            });
            if (replayValidity.shouldClearLocal) {
              clearLocalDynamicDraft(scopeAtStart, summaryItem.challengeId);
            }
          }
          setRawLibrarySummaries(mergedList);
          setLibraryData(filterAndPaginateSavedSummaries(mergedList, effectiveQuery));

          const purgedOrDeletedIds = Array.from(deletedSet);
          purgeLegacyLocalDynamicState(scopeAtStart, purgedOrDeletedIds);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
          if (
            (firestoreLoaded.purgedLegacyIds?.length ?? 0) > 0 ||
            staleDeleteIds.length > 0 ||
            staleFirestoreDeleteIds.length > 0 ||
            deletedSet.size > 0
          ) {
            reconcileLocalDynamicStatsFromValidChallenges(scopeAtStart, mergedList);
          }

          // Close currently open challenge if another device/tab deleted it
          if (
            activeChallengeIdRef.current &&
            deletedSet.has(activeChallengeIdRef.current)
          ) {
            applyAuthoritativeDeletion(activeChallengeIdRef.current, scopeAtStart, {
              closeIfOpen: true,
              notice: 'This challenge was deleted on another device.',
            });
          }

          // Propagate backend-authoritative tombstones back to Firestore when stale docs remain
          if (user && user.emailVerified && staleFirestoreDeleteIds.length > 0) {
            for (const staleFsId of staleFirestoreDeleteIds) {
              void runTrackedFirestoreWrite(
                async () => {
                  await deleteSavedChallengeFromFirestore(user, staleFsId);
                  await deleteTutorThreadFromFirestore(
                    user,
                    buildDynamicTutorThreadKey(staleFsId)
                  ).catch(() => {});
                  return { ok: true, status: 'written' as const };
                },
                epoch,
                scopeAtStart
              );
            }
          }

          // Enforce Firestore deletion tombstones on stale backend containers (legacy/cross-layer reconciliation)
          for (const staleId of staleDeleteIds) {
            void deleteSavedChallengeFromServer(staleId, token).catch(() => {});
          }

          let syncHadPartialError = false;
          if (backendErr) {
            syncHadPartialError = true;
            recordCloudSyncFailure(backendErr, undefined, epoch, scopeAtStart);
          }

          // Backfill missing seals/proofs & upgrade unfinished seals signed with non-primary keys on Firestore docs
          if (user && backendData) {
            const backendIdSet = new Set(backendData.items.map((i) => i.challengeId));
            const reconcileIdSet = new Set(reconcileToFirestoreIds.map((t) => t.id));
            const sealCheckCandidates = mergedList
              .filter(
                (item) =>
                  Boolean(firestoreLoaded.rawDocsById[item.challengeId]) &&
                  backendIdSet.has(item.challengeId) &&
                  !reconcileIdSet.has(item.challengeId) &&
                  !deletedSet.has(item.challengeId) &&
                  (!firestoreLoaded.hasSealedById[item.challengeId] ||
                    (item.status === 'completed' && !firestoreLoaded.hasCompletionProofById[item.challengeId]) ||
                    item.status === 'unfinished')
              )
              .sort((a, b) => {
                const aMissing =
                  !firestoreLoaded.hasSealedById[a.challengeId] ||
                  (a.status === 'completed' && !firestoreLoaded.hasCompletionProofById[a.challengeId]);
                const bMissing =
                  !firestoreLoaded.hasSealedById[b.challengeId] ||
                  (b.status === 'completed' && !firestoreLoaded.hasCompletionProofById[b.challengeId]);
                if (aMissing !== bMissing) return aMissing ? -1 : 1;
                return 0;
              });
            const targetSealIds = sealCheckCandidates.map((item) => item.challengeId);
            const existingSealsById: Record<string, string> = {};
            for (const item of sealCheckCandidates) {
              if (item.status !== 'unfinished') continue;
              const rawSealed = firestoreLoaded.rawDocsById[item.challengeId]?.sealedScenario;
              if (typeof rawSealed === 'string' && rawSealed.trim().length > 0) {
                existingSealsById[item.challengeId] = rawSealed.trim();
              }
            }

            if (targetSealIds.length > 0) {
              try {
                const sealed = await fetchMissingScenarioSeals(
                  targetSealIds,
                  token,
                  controller.signal,
                  Object.keys(existingSealsById).length > 0 ? existingSealsById : undefined
                );
                if (
                  controller.signal.aborted ||
                  authEpochRef.current !== epoch ||
                  uidScopeRef.current !== scopeAtStart
                ) {
                  return;
                }
                const backfillEntries = targetSealIds
                  .map((id) => {
                    const isUnfinished = firestoreLoaded.rawDocsById[id]?.status === 'unfinished';
                    const returnedSeal = sealed.sealedById[id] ?? null;
                    const shouldWriteSeal =
                      Boolean(returnedSeal) && (!firestoreLoaded.hasSealedById[id] || isUnfinished);
                    return {
                      challengeId: id,
                      sealedScenario: shouldWriteSeal ? returnedSeal : null,
                      completionProof: !firestoreLoaded.hasCompletionProofById[id]
                        ? (sealed.completionProofsById[id] ?? null)
                        : null,
                    };
                  })
                  .filter((e) => e.sealedScenario || e.completionProof);

                if (backfillEntries.length > 0) {
                  await backfillSavedChallengeSealsInFirestore(user, backfillEntries);
                  for (const entry of backfillEntries) {
                    const cached = hydrationCacheRef.current.get(entry.challengeId);
                    if (cached) {
                      hydrationCacheRef.current.set(entry.challengeId, {
                        ...cached,
                        sealedScenario: entry.sealedScenario ?? cached.sealedScenario,
                        completionProof: entry.completionProof ?? cached.completionProof,
                        reviewResponse: {
                          ...cached.reviewResponse,
                          challenge: {
                            ...cached.reviewResponse.challenge,
                            sealedScenario:
                              entry.sealedScenario ?? cached.reviewResponse.challenge.sealedScenario,
                          },
                          ...(entry.completionProof
                            ? { completionProof: entry.completionProof }
                            : {}),
                        },
                      });
                    }
                  }
                }
              } catch (backfillErr) {
                syncHadPartialError = true;
                recordCloudSyncFailure(backfillErr, undefined, epoch, scopeAtStart);
              }
            }
          }

          // Reconcile server-only or newer backend items into Cloud Firestore via strictly read-only /sync
          if (user && reconcileToFirestoreIds.length > 0) {
            for (const target of reconcileToFirestoreIds.slice(0, 15)) {
              if (
                controller.signal.aborted ||
                authEpochRef.current !== epoch ||
                uidScopeRef.current !== scopeAtStart
              ) {
                return;
              }
              try {
                const syncRes = await syncSavedChallengeFromServer(
                  target.id,
                  token,
                  controller.signal
                );
                if (
                  controller.signal.aborted ||
                  authEpochRef.current !== epoch ||
                  uidScopeRef.current !== scopeAtStart
                ) {
                  return;
                }
                const cachedFsDraft =
                  hydrationCacheRef.current.get(target.id)?.reviewResponse.draftState ?? null;
                const committedSelection = selectNewestCommittedDraft(
                  syncRes.draftState,
                  cachedFsDraft
                );
                const shouldPushBackendDraft =
                  Boolean(syncRes.draftState) && committedSelection.source === 'backend';
                const reconcileExpectedRev = shouldPushBackendDraft
                  ? getValidDraftRevision(syncRes.draftState) ?? undefined
                  : undefined;
                const reconcileRes = await saveChallengeToFirestore(user, {
                  challenge: syncRes.challenge,
                  summary: syncRes.entry,
                  ...(shouldPushBackendDraft
                    ? {
                        draftState: syncRes.draftState,
                        expectedDraftRevision: reconcileExpectedRev,
                      }
                    : {}),
                  latestEvaluation: syncRes.latestEvaluation,
                  lastSubmittedAnswer: syncRes.lastSubmittedAnswer,
                  solutionBreakdown: target.isCompleted ? syncRes.solutionBreakdown : null,
                  attemptHistory: syncRes.attemptHistory,
                  completionProof: target.isCompleted ? (syncRes.completionProof ?? null) : null,
                });
                if (
                  reconcileRes.ok &&
                  reconcileRes.status === 'written' &&
                  reconcileRes.draftPersisted !== false &&
                  shouldPushBackendDraft &&
                  syncRes.draftState
                ) {
                  const updatedDraft: SavedInvestigationDraft =
                    typeof reconcileRes.draftRevision === 'number'
                      ? { ...syncRes.draftState, revision: reconcileRes.draftRevision }
                      : syncRes.draftState;
                  const cached = hydrationCacheRef.current.get(target.id);
                  if (cached) {
                    hydrationCacheRef.current.set(target.id, {
                      ...cached,
                      reviewResponse: { ...cached.reviewResponse, draftState: updatedDraft },
                      clientSnapshot: { ...cached.clientSnapshot, draftState: updatedDraft },
                    });
                  }
                  // Never silently advance the revision of an actively edited challenge unless content matches
                  if (
                    target.id === activeChallengeIdRef.current &&
                    !isCompletedRef.current &&
                    !latestFlushStateRef.current.isReviewMode
                  ) {
                    const currentPayload = latestFlushStateRef.current.buildPayload();
                    if (areDraftContentsEqual(updatedDraft, currentPayload)) {
                      recordDraftRevision(target.id, reconcileRes.draftRevision);
                    } else if (typeof reconcileRes.draftRevision === 'number') {
                      const activeRev = draftRevisionByChallengeRef.current.get(target.id);
                      if (activeRev === undefined || reconcileRes.draftRevision > activeRev) {
                        setDraftConflict({
                          challengeId: target.id,
                          latestRevision: reconcileRes.draftRevision,
                          cloudDraft: updatedDraft,
                          message:
                            'A newer draft version was synced from another device. Your current edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
                        });
                      }
                    }
                  }
                }
              } catch (recErr) {
                syncHadPartialError = true;
                recordCloudSyncFailure(recErr, undefined, epoch, scopeAtStart);
              }
            }
          }

          if (
            !firestoreErr &&
            !backendErr &&
            !syncHadPartialError &&
            authEpochRef.current === epoch &&
            uidScopeRef.current === scopeAtStart &&
            pendingRetryOpsRef.current.length === 0
          ) {
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          }
          return;
        }

        // Case 2: Backend data available while Firestore client is absent (unit test mocks) OR Firestore errored
        if (backendData) {
          const backendDeletedIds = Array.isArray(backendData.deletedIds)
            ? backendData.deletedIds
            : [];
          const localDeletedIds = loadLocalDeletedChallengeIds(scopeAtStart);
          for (const id of [...backendDeletedIds, ...localDeletedIds]) {
            deletedIdsRef.current.add(id);
          }
          if (backendDeletedIds.length > 0) {
            recordLocalDeletedChallengeIds(scopeAtStart, backendDeletedIds);
            purgeLegacyLocalDynamicState(scopeAtStart, backendDeletedIds);
          }
          const filteredItems = backendData.items.filter(
            (item) => !deletedIdsRef.current.has(item.challengeId)
          );
          for (const summaryItem of filteredItems) {
            const localEntry = loadLocalDynamicDraft(scopeAtStart, summaryItem.challengeId);
            if (!localEntry?.isReplay) continue;
            const replayValidity = evaluateLocalReplayDraftValidity({
              localEntry,
              cloudSummary: summaryItem,
            });
            if (replayValidity.shouldClearLocal) {
              clearLocalDynamicDraft(scopeAtStart, summaryItem.challengeId);
            }
          }
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
          setRawLibrarySummaries(filteredItems);
          setLibraryData(filterAndPaginateSavedSummaries(filteredItems, effectiveQuery));
          if (
            activeChallengeIdRef.current &&
            deletedIdsRef.current.has(activeChallengeIdRef.current)
          ) {
            applyAuthoritativeDeletion(activeChallengeIdRef.current, scopeAtStart, {
              closeIfOpen: true,
              notice: 'This challenge was deleted on another device.',
            });
          }
          if (!firestoreErr && pendingRetryOpsRef.current.length === 0) {
            setCloudSyncStatus('idle');
          }
          return;
        }

        throw (
          firestoreErr ??
          backendErr ??
          new Error('Unable to load your saved challenges.')
        );
      } catch (err) {
        if (
          controller.signal.aborted ||
          deleteInFlightRef.current ||
          authEpochRef.current !== epoch ||
          uidScopeRef.current !== scopeAtStart
        ) {
          return;
        }
        const rawMessage =
          err instanceof Error ? err.message : 'Unable to load your saved challenges.';
        const requestId =
          err instanceof DynamicChallengeApiError && err.requestId ? err.requestId : undefined;
        const msg =
          requestId && !rawMessage.includes(requestId)
            ? `${rawMessage} (Ref: ${requestId})`
            : rawMessage;
        if (!failedDeleteIdRef.current) {
          setLibraryError(msg);
          setCloudSyncError(msg);
        }
        setCloudSyncStatus('error');
      } finally {
        if (
          !controller.signal.aborted &&
          authEpochRef.current === epoch &&
          uidScopeRef.current === scopeAtStart
        ) {
          setLibraryLoading(false);
        }
      }
    },
    [authReady, getFreshToken, user, recordCloudSyncFailure, clearPendingRetryOp, updateFailedDeleteId]
  );

  const handleRetryCloudSync = useCallback(async () => {
    const epoch = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    if (!scopeAtStart || !user) return;
    const queued = pendingRetryOpsRef.current.splice(0, pendingRetryOpsRef.current.length);
    const hadQueuedDeleteCleanup = queued.some((entry) => entry.key?.startsWith('delete:'));
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    if (!failedDeleteIdRef.current || hadQueuedDeleteCleanup) {
      setLibraryError(null);
    }

    // Force-refresh Firebase Auth user & ID token so any stale verification claim self-heals
    await getFreshToken(true).catch(() => null);
    if (authEpochRef.current !== epoch || uidScopeRef.current !== scopeAtStart) {
      return;
    }

    let failed = false;
    for (let i = 0; i < queued.length; i += 1) {
      const op = queued[i];
      try {
        await op.run();
      } catch (err) {
        failed = true;
        for (let j = i; j < queued.length; j += 1) {
          if (pendingRetryOpsRef.current.length < 20) {
            pendingRetryOpsRef.current.push(queued[j]);
          }
        }
        recordCloudSyncFailure(err, undefined, epoch, scopeAtStart);
        if (op.key?.startsWith('delete:')) {
          const failedId = op.key.slice('delete:'.length);
          const details =
            err instanceof Error ? err.message : 'Cloud library cleanup failed.';
          setLibraryError(
            `Challenge deleted on server, but cloud sync cleanup failed (${details}). Click Retry Delete to finish cleanup.`
          );
          updateFailedDeleteId(failedId);
        }
        break;
      }
    }
    if (!failed && hadQueuedDeleteCleanup && authEpochRef.current === epoch && uidScopeRef.current === scopeAtStart) {
      updateFailedDeleteId(null);
      setLibraryError(null);
    }

    // Reconcile any active workspace challenge/draft that may have missed a cloud save
    if (
      !failed &&
      authEpochRef.current === epoch &&
      uidScopeRef.current === scopeAtStart &&
      user.emailVerified &&
      challenge?.challengeId &&
      !isReviewMode
    ) {
      try {
        if (challenge.isReplay) {
          const bestPct = Math.max(
            evaluation && !evaluation.gaveUp ? evaluation.scorePercent ?? 0 : 0,
            activeDraft.reviewEntry?.bestScorePercent ?? 0,
            sessionBestPercentByKey[challenge.challengeId] ?? 0
          );
          const bestScore = activeDraft.reviewEntry?.bestScore ?? 0;
          await saveChallengeToFirestore(user, {
            challenge,
            ...(activeDraft.reviewEntry
              ? {
                  summary: {
                    ...activeDraft.reviewEntry,
                    bestScore,
                    bestScorePercent: bestPct,
                    lastPlayedAt: new Date().toISOString(),
                  },
                }
              : {}),
            latestEvaluation: evaluation ?? null,
            attemptHistory,
          });
        } else {
          const retryDraftAnswer = hasSelectionTasks
            ? formatDynamicSelectionAnswerSummary(challenge.investigationFields ?? [], selectedAnswers)
            : answer;
          const retryExpectedRev = draftRevisionByChallengeRef.current.get(challenge.challengeId);
          const retryRes = await saveChallengeToFirestore(user, {
            challenge,
            draftState: {
              answer: retryDraftAnswer,
              answerFormat: 'selection',
              selectedAnswers,
              optionOrderByField: effectiveOptionOrderByField,
              notes,
              bookmarkedEvidenceIds,
              markedLines,
              ...(retryExpectedRev !== undefined ? { revision: retryExpectedRev } : {}),
            },
            expectedDraftRevision: retryExpectedRev,
            latestEvaluation: evaluation ?? null,
            lastSubmittedAnswer: retryDraftAnswer.trim() ? retryDraftAnswer : null,
            solutionBreakdown: evaluation?.solutionBreakdown ?? null,
            attemptHistory,
            completionProof: evaluation?.completionProof ?? null,
          });
          if (retryRes.ok && retryRes.status === 'written' && retryRes.draftPersisted !== false) {
            recordDraftRevision(challenge.challengeId, retryRes.draftRevision);
          } else if (retryRes.status === 'stale_conflict') {
            failed = true;
            const latestRev = Math.max(retryRes.draftRevision ?? 0, retryExpectedRev ?? 0);
            const conflictMsg =
              retryRes.message ||
              'A newer draft version exists in cloud storage. Your local edits were preserved.';
            setDraftConflict({
              challengeId: challenge.challengeId,
              latestRevision: latestRev,
              cloudDraft: retryRes.existingDraft ?? null,
              message: conflictMsg,
            });
            setSaveError(conflictMsg);
            setDraftSyncState('failed');
          }
        }
      } catch (err) {
        failed = true;
        recordCloudSyncFailure(err, undefined, epoch, scopeAtStart);
      }
    }

    if (!failed && authEpochRef.current === epoch && uidScopeRef.current === scopeAtStart) {
      await refreshLibrary();
    }
  }, [
    user,
    getFreshToken,
    refreshLibrary,
    recordCloudSyncFailure,
    updateFailedDeleteId,
    challenge,
    isReviewMode,
    hasSelectionTasks,
    selectedAnswers,
    effectiveOptionOrderByField,
    answer,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
    evaluation,
    attemptHistory,
    activeDraft.reviewEntry,
    sessionBestPercentByKey,
  ]);

  const refreshDynamicMetadata = useCallback(async () => {
    if (!authReady) return;
    metadataAbortRef.current?.abort();
    const controller = new AbortController();
    metadataAbortRef.current = controller;
    const epoch = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;

    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (
        controller.signal.aborted ||
        authEpochRef.current !== epoch ||
        uidScopeRef.current !== scopeAtStart
      ) {
        return;
      }
      if (scopeAtStart && !token) {
        return;
      }
      const [ent, stats] = await Promise.all([
        fetchAccountEntitlements(token, controller.signal),
        token && onStatsChange
          ? fetchDynamicStats(token, controller.signal).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (
        controller.signal.aborted ||
        authEpochRef.current !== epoch ||
        uidScopeRef.current !== scopeAtStart
      ) {
        return;
      }
      setEntitlement(ent);
      if (stats && onStatsChange) {
        onStatsChange(stats);
      }
    } catch {
      // Non-blocking quota fetch
    }
  }, [authReady, getFreshToken, onStatsChange]);

  useEffect(() => {
    void refreshDynamicMetadata();
  }, [refreshDynamicMetadata, uidScope]);

  // Initial / account-change authoritative library sync (never re-fetches per search/filter keystroke)
  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary, uidScope]);

  useLayoutEffect(() => {
    if (scrollResetNonce > 0 && lastHandledScrollNonceRef.current !== scrollResetNonce) {
      lastHandledScrollNonceRef.current = scrollResetNonce;
      pendingScrollResetRef.current = true;
    }
  }, [scrollResetNonce]);

  useLayoutEffect(() => {
    if (openLibraryNonce > 0 && lastHandledLibraryNonceRef.current !== openLibraryNonce) {
      lastHandledLibraryNonceRef.current = openLibraryNonce;
      pendingScrollResetRef.current = true;
      setShowHeaderMenu(false);
      setConfirmViewSolution(false);
      if (isCompleted && !isReviewMode) {
        setActiveDraft((prev) => ({ ...prev, isReviewMode: true }));
      }
      setActiveView('library');
      void refreshLibrary();
    }
  }, [openLibraryNonce, refreshLibrary, isCompleted, isReviewMode, setActiveDraft]);

  useLayoutEffect(() => {
    if (pendingScrollResetRef.current && activeView === 'library') {
      pendingScrollResetRef.current = false;
      scrollToPageTopImmediate();
    }
  }, [activeView, scrollResetNonce, openLibraryNonce]);

  // Zero-read local filtering, sorting, and pagination
  useEffect(() => {
    if (!uidScope) {
      setLibraryData(queryGuestChallengeLibrary(libraryQuery));
      return;
    }
    if (rawLibrarySummaries !== null) {
      setLibraryData(filterAndPaginateSavedSummaries(rawLibrarySummaries, libraryQuery));
    }
  }, [uidScope, libraryQuery, rawLibrarySummaries]);

  const buildCurrentDraftPayload = useCallback(
    (nowIso?: string): SavedInvestigationDraft => {
      const effectiveAnswer = hasSelectionTasks
        ? formatDynamicSelectionAnswerSummary(challenge?.investigationFields ?? [], selectedAnswers)
        : answer;
      const knownRevision = challenge?.challengeId
        ? draftRevisionByChallengeRef.current.get(challenge.challengeId)
        : undefined;
      return {
        answer: effectiveAnswer,
        answerFormat: 'selection',
        selectedAnswers,
        ...(Object.keys(effectiveOptionOrderByField).length > 0
          ? { optionOrderByField: effectiveOptionOrderByField }
          : {}),
        notes,
        bookmarkedEvidenceIds,
        markedLines,
        ...(typeof knownRevision === 'number' ? { revision: knownRevision } : {}),
        ...(nowIso ? { updatedAt: nowIso } : {}),
      };
    },
    [
      hasSelectionTasks,
      challenge?.challengeId,
      challenge?.investigationFields,
      selectedAnswers,
      answer,
      effectiveOptionOrderByField,
      notes,
      bookmarkedEvidenceIds,
      markedLines,
    ]
  );

  // Ref-stabilized flush on pagehide / visibilitychange / unmount so selections and option order survive abrupt navigation
  const latestFlushStateRef = useRef<{
    challenge: DynamicSessionDraft['challenge'];
    challengeIdentity: string | null;
    uidScope: string | null;
    isReviewMode: boolean;
    isCompleted: boolean;
    buildPayload: (nowIso?: string) => SavedInvestigationDraft;
  }>({
    challenge,
    challengeIdentity,
    uidScope,
    isReviewMode,
    isCompleted,
    buildPayload: buildCurrentDraftPayload,
  });
  latestFlushStateRef.current = {
    challenge,
    challengeIdentity,
    uidScope,
    isReviewMode,
    isCompleted,
    buildPayload: buildCurrentDraftPayload,
  };

  useEffect(() => {
    const flushLocalDraftNow = () => {
      const st = latestFlushStateRef.current;
      if (prevUidScopeRef.current !== st.uidScope) {
        return;
      }
      if (!st.challenge || !st.challengeIdentity || st.isReviewMode || st.isCompleted) {
        return;
      }
      const nowIso = new Date().toISOString();
      const payload = st.buildPayload(nowIso);
      const hasContent =
        hasSelectionAnswerInput(payload.selectedAnswers) ||
        payload.answer.trim().length > 0 ||
        payload.notes.trim().length > 0 ||
        payload.bookmarkedEvidenceIds.length > 0 ||
        Object.keys(payload.markedLines ?? {}).length > 0 ||
        Object.keys(payload.optionOrderByField ?? {}).length > 0;
      if (!hasContent) return;
      const payloadSig = computeDynamicDraftContentSignature({
        answer: payload.answer,
        selectedAnswers: payload.selectedAnswers ?? {},
        optionOrderByField: payload.optionOrderByField ?? {},
        notes: payload.notes ?? '',
        bookmarkedEvidenceIds: payload.bookmarkedEvidenceIds ?? [],
        markedLines: payload.markedLines ?? {},
      });
      const isCleanlySynced =
        lastSavedDraftRef.current.challengeKey === st.challengeIdentity &&
        lastSavedDraftRef.current.sig === payloadSig;
      const localBaseRev = getValidDraftRevision(payload) ?? undefined;
      saveLocalDynamicDraft(st.uidScope, st.challengeIdentity, payload, {
        isReplay: Boolean(st.challenge.isReplay),
        unsynced: Boolean(st.uidScope) && !isCleanlySynced,
        baseRevision: localBaseRev,
        force: !isCleanlySynced,
      });
      if (
        st.challenge.challengeId &&
        st.challenge.sessionId &&
        st.challenge.challengeId !== st.challenge.sessionId
      ) {
        saveLocalDynamicDraft(st.uidScope, st.challenge.sessionId, payload, {
          isReplay: Boolean(st.challenge.isReplay),
          unsynced: Boolean(st.uidScope) && !isCleanlySynced,
          baseRevision: localBaseRev,
          force: !isCleanlySynced,
        });
      }
      if (!st.uidScope) {
        updateGuestChallengeDraft(st.challengeIdentity, payload);
      }
    };
    const onVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushLocalDraftNow();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flushLocalDraftNow);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('pagehide', flushLocalDraftNow);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      flushLocalDraftNow();
    };
  }, []);

  // Debounced auto-save for investigation drafts (works even when Gemini quota is exhausted)
  const draftSignature = useMemo(() => {
    if (!challenge || isReviewMode || isCompleted) return null;
    return computeDynamicDraftContentSignature({
      answer,
      selectedAnswers,
      optionOrderByField: effectiveOptionOrderByField,
      notes,
      bookmarkedEvidenceIds,
      markedLines,
    });
  }, [
    challengeIdentity,
    isReviewMode,
    isCompleted,
    answer,
    selectedAnswers,
    effectiveOptionOrderByField,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
  ]);

  useEffect(() => {
    if (prevUidScopeRef.current !== uidScope) {
      return;
    }
    if (!authReady || !challenge || !draftSignature || isReviewMode || isCompleted) {
      if (!challengeIdentity) {
        lastSavedDraftRef.current = { challengeKey: null, sig: null };
      }
      return;
    }
    if (lastSavedDraftRef.current.challengeKey !== challengeIdentity) {
      lastSavedDraftRef.current = { challengeKey: challengeIdentity, sig: draftSignature };
      return;
    }
    if (lastSavedDraftRef.current.sig === draftSignature) {
      return;
    }
    const scopeAtEffect = uidScope;
    const epochAtEffect = authEpochRef.current;
    const challengeKeyAtEffect = challengeIdentity;
    const challengeIdAtEffect = challenge.challengeId ?? null;
    const isReplayAtEffect = Boolean(challenge.isReplay);
    const signatureAtEffect = draftSignature;
    const timer = window.setTimeout(() => {
      pendingDraftTimerRef.current = null;
      if (
        !isMountedRef.current ||
        isCompletedRef.current ||
        authEpochRef.current !== epochAtEffect ||
        uidScopeRef.current !== scopeAtEffect ||
        activeChallengeIdentityRef.current !== challengeKeyAtEffect ||
        (challengeIdAtEffect && deletedIdsRef.current.has(challengeIdAtEffect))
      ) {
        return;
      }
      const saveSeqAtStart = ++draftSaveSeqRef.current;
      const payload = buildCurrentDraftPayload(new Date().toISOString());
      const autosaveBaseRev = challengeIdAtEffect
        ? draftRevisionByChallengeRef.current.get(challengeIdAtEffect)
        : undefined;
      let localOk = false;
      let localError: string | undefined;
      if (challengeKeyAtEffect) {
        const localRes = saveLocalDynamicDraftWithStatus(scopeAtEffect, challengeKeyAtEffect, payload, {
          isReplay: isReplayAtEffect,
          unsynced: Boolean(scopeAtEffect),
          baseRevision: autosaveBaseRev,
          force: true,
        });
        localOk = localRes.ok;
        localError = localRes.error;
      }
      if (isReplayAtEffect && localOk) {
        setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtEffect));
      }
      if (scopeAtEffect && challengeIdAtEffect && challenge.savedToLibrary !== false) {
        setDraftSyncState('saving');
        setSaveError(null);
        const opUser = user;
        const requiresVerifiedFirestore = Boolean(opUser && opUser.emailVerified);
        const targetChallengeId = challengeIdAtEffect;
        void (async () => {
          const expectedRevision = draftRevisionByChallengeRef.current.get(targetChallengeId);
          let firestoreRes: FirestoreWriteResult = {
            ok: false,
            status: 'skipped_invalid',
          };
          if (requiresVerifiedFirestore && opUser) {
            try {
              firestoreRes = await runTrackedFirestoreWriteDetailed(
                () =>
                  updateSavedChallengeDraftInFirestore(opUser, targetChallengeId, payload, {
                    expectedRevision,
                  }),
                epochAtEffect,
                scopeAtEffect
              );
              if (firestoreRes.status === 'deleted') {
                applyAuthoritativeDeletion(targetChallengeId, scopeAtEffect, {
                  closeIfOpen: true,
                  notice: 'This challenge was deleted on another device or tab.',
                });
                return;
              }
              if (firestoreRes.status === 'auth_changed') {
                return;
              }
              if (firestoreRes.ok && firestoreRes.status === 'written') {
                recordDraftRevision(targetChallengeId, firestoreRes.draftRevision);
              }
            } catch (err) {
              firestoreRes = {
                ok: false,
                status: 'no_op',
                message: err instanceof Error ? err.message : 'Cloud Firestore draft sync failed.',
              };
            }
          }
          let serverOk = false;
          let serverConflict = false;
          let serverConflictRevision: number | undefined;
          let serverConflictDraft: SavedInvestigationDraft | null = null;
          let serverError: string | null = null;
          let confirmedRevision: number | undefined =
            firestoreRes.ok && firestoreRes.status === 'written' && firestoreRes.draftPersisted !== false
              ? firestoreRes.draftRevision
              : undefined;
          try {
            const token = await getFreshToken();
            if (
              token &&
              isMountedRef.current &&
              !isCompletedRef.current &&
              !deletedIdsRef.current.has(targetChallengeId) &&
              draftSaveSeqRef.current === saveSeqAtStart &&
              authEpochRef.current === epochAtEffect &&
              uidScopeRef.current === scopeAtEffect &&
              activeChallengeIdRef.current === targetChallengeId
            ) {
              const serverRes = await saveChallengeDraftToServer(
                targetChallengeId,
                payload,
                token,
                undefined,
                undefined,
                expectedRevision
              );
              serverOk = Boolean(serverRes?.ok && serverRes.status === 'written');
              if (serverOk && typeof serverRes.revision === 'number') {
                recordDraftRevision(targetChallengeId, serverRes.revision);
                confirmedRevision =
                  confirmedRevision !== undefined
                    ? Math.max(confirmedRevision, serverRes.revision)
                    : serverRes.revision;
              }
            }
          } catch (err) {
            if (isChallengeDeletedError(err)) {
              applyAuthoritativeDeletion(targetChallengeId, scopeAtEffect, {
                closeIfOpen: true,
                notice: 'This challenge was deleted on another device or tab.',
              });
              return;
            }
            if (isDraftConflictError(err)) {
              serverConflict = true;
              if (err instanceof DynamicChallengeApiError) {
                serverConflictRevision = err.conflictRevision;
                serverConflictDraft = err.existingDraft ?? null;
              }
            }
            serverError = err instanceof Error ? err.message : 'Backend draft save failed.';
          }
          if (
            isMountedRef.current &&
            !deletedIdsRef.current.has(targetChallengeId) &&
            draftSaveSeqRef.current === saveSeqAtStart &&
            authEpochRef.current === epochAtEffect &&
            uidScopeRef.current === scopeAtEffect &&
            activeChallengeIdentityRef.current === challengeKeyAtEffect
          ) {
            const firestoreOk = Boolean(
              firestoreRes.ok &&
                firestoreRes.status === 'written' &&
                firestoreRes.draftPersisted !== false
            );
            const isConflict = firestoreRes.status === 'stale_conflict' || serverConflict;
            const isNotFound = firestoreRes.status === 'not_found';
            const cloudOk =
              !isConflict && !isNotFound && (requiresVerifiedFirestore ? firestoreOk : serverOk);
            const nextState =
              isConflict || isNotFound
                ? 'failed'
                : resolveSaveProgressState({
                    requiresCloud: true,
                    localOk,
                    cloudOk,
                  });
            if (cloudOk) {
              const confirmedDraft =
                confirmedRevision !== undefined ? { ...payload, revision: confirmedRevision } : payload;
              if (challengeKeyAtEffect) {
                saveLocalDynamicDraftWithStatus(scopeAtEffect, challengeKeyAtEffect, confirmedDraft, {
                  isReplay: isReplayAtEffect,
                  unsynced: false,
                  baseRevision: confirmedRevision,
                  force: true,
                });
              }
              const cachedHydration = hydrationCacheRef.current.get(targetChallengeId);
              if (cachedHydration) {
                hydrationCacheRef.current.set(targetChallengeId, {
                  ...cachedHydration,
                  reviewResponse: {
                    ...cachedHydration.reviewResponse,
                    draftState: confirmedDraft,
                  },
                  clientSnapshot: {
                    ...cachedHydration.clientSnapshot,
                    draftState: confirmedDraft,
                  },
                });
              }
              lastSavedDraftRef.current = { challengeKey: challengeKeyAtEffect, sig: signatureAtEffect };
              setDraftConflict((prev) => (prev?.challengeId === targetChallengeId ? null : prev));
              setSaveError(null);
            } else {
              const details = [
                localError,
                !firestoreOk ? firestoreRes.message : null,
                serverError,
              ]
                .filter(Boolean)
                .join(' ');
              const errorMessage =
                details ||
                (isConflict
                  ? 'A newer draft version already exists. Your local edits were preserved.'
                  : isNotFound
                    ? 'Saved challenge record was not found in cloud storage.'
                    : 'Unable to save draft to cloud storage.');
              setSaveError(errorMessage);
              if (isConflict) {
                const latestRevision = Math.max(
                  firestoreRes.draftRevision ?? 0,
                  serverConflictRevision ?? 0,
                  expectedRevision ?? 0
                );
                const cloudDraft = firestoreRes.existingDraft ?? serverConflictDraft ?? null;
                setDraftConflict({
                  challengeId: targetChallengeId,
                  latestRevision,
                  cloudDraft,
                  message: errorMessage,
                });
              }
            }
            setDraftSyncState(nextState);
          }
        })();
      } else if (!scopeAtEffect) {
        const localId = challengeIdAtEffect || challengeKeyAtEffect || challenge.sessionId;
        const guestOk = updateGuestChallengeDraft(localId, payload);
        const effectiveLocalOk = localOk && guestOk;
        if (effectiveLocalOk) {
          lastSavedDraftRef.current = { challengeKey: challengeKeyAtEffect, sig: signatureAtEffect };
          setSaveError(null);
          setDraftSyncState('saved');
        } else {
          setSaveError(localError || 'Unable to save progress in browser storage.');
          setDraftSyncState('failed');
        }
      } else {
        if (localOk) {
          lastSavedDraftRef.current = { challengeKey: challengeKeyAtEffect, sig: signatureAtEffect };
          setSaveError(null);
          setDraftSyncState('saved');
        } else {
          setSaveError(localError || 'Unable to save progress in browser storage.');
          setDraftSyncState('failed');
        }
      }
    }, 1000);
    pendingDraftTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (pendingDraftTimerRef.current === timer) {
        pendingDraftTimerRef.current = null;
      }
    };
  }, [
    authReady,
    draftSignature,
    challenge,
    challengeIdentity,
    isReviewMode,
    isCompleted,
    uidScope,
    user,
    getFreshToken,
    runTrackedFirestoreWrite,
    buildCurrentDraftPayload,
  ]);

  const handleSaveProgress = async (options?: { expectedRevisionOverride?: number }) => {
    if (
      !challenge ||
      isCompleted ||
      isReviewMode ||
      !hasSelectionTasks ||
      submittingRef.current ||
      viewingSolutionRef.current ||
      (challenge.challengeId && deletedIdsRef.current.has(challenge.challengeId))
    ) {
      return;
    }
    soundFX.click();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    const saveSeqAtStart = ++draftSaveSeqRef.current;
    const scopeAtSave = uidScopeRef.current;
    const epochAtSave = authEpochRef.current;
    const challengeKey = challenge.challengeId || challenge.sessionId;
    const nowIso = new Date().toISOString();
    const basePayload = buildCurrentDraftPayload(nowIso);
    const payload: SavedInvestigationDraft =
      typeof options?.expectedRevisionOverride === 'number'
        ? { ...basePayload, revision: options.expectedRevisionOverride }
        : basePayload;
    const effectiveAnswer = payload.answer;

    const manualBaseRev = challenge.challengeId
      ? draftRevisionByChallengeRef.current.get(challenge.challengeId)
      : undefined;
    const localPrimary = saveLocalDynamicDraftWithStatus(scopeAtSave, challengeKey, payload, {
      isReplay: Boolean(challenge.isReplay),
      unsynced: Boolean(scopeAtSave),
      baseRevision: manualBaseRev,
      force: true,
    });
    let localOk = localPrimary.ok;
    let localError = localPrimary.error;
    if (challenge.challengeId && challenge.sessionId && challenge.challengeId !== challenge.sessionId) {
      const localSecondary = saveLocalDynamicDraftWithStatus(scopeAtSave, challenge.sessionId, payload, {
        isReplay: Boolean(challenge.isReplay),
        unsynced: Boolean(scopeAtSave),
        baseRevision: manualBaseRev,
        force: true,
      });
      if (!localSecondary.ok) {
        localOk = false;
        localError = localError || localSecondary.error;
      }
    }
    if (localOk) {
      setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtSave));
    }

    if (!scopeAtSave) {
      const guestOk = updateGuestChallengeDraft(challengeKey, payload);
      const effectiveLocalOk = localOk && guestOk;
      if (effectiveLocalOk) {
        if (draftSignature) {
          lastSavedDraftRef.current = { challengeKey: challengeIdentity, sig: draftSignature };
        }
        setLibraryData(queryGuestChallengeLibrary(libraryQueryRef.current));
        setSaveError(null);
        setDraftConflict(null);
        setDraftSyncState('saved');
        setSaveButtonState('saved');
      } else {
        setSaveError(localError || 'Unable to save progress in browser storage. Please retry.');
        setDraftSyncState('failed');
        setSaveButtonState('failed');
      }
      return;
    }

    if (!challenge.challengeId || challenge.savedToLibrary === false) {
      if (localOk) {
        if (draftSignature) {
          lastSavedDraftRef.current = { challengeKey: challengeIdentity, sig: draftSignature };
        }
        setSaveError(null);
        setDraftConflict(null);
        setDraftSyncState('saved');
        setSaveButtonState('saved');
      } else {
        setSaveError(localError || 'Unable to save progress in browser storage. Please retry.');
        setDraftSyncState('failed');
        setSaveButtonState('failed');
      }
      return;
    }

    const targetChallengeId = challenge.challengeId;
    const hasMeaningfulContent =
      hasSelectionAnswerInput(payload.selectedAnswers) ||
      effectiveAnswer.trim().length > 0 ||
      notes.trim().length > 0 ||
      bookmarkedEvidenceIds.length > 0 ||
      Object.values(markedLines).some((lines) => lines.length > 0);

    if (localOk) {
      setRawLibrarySummaries((prev) =>
        prev
          ? prev.map((item) =>
              item.challengeId === targetChallengeId
                ? {
                    ...item,
                    hasDraft: hasMeaningfulContent,
                    hasInProgressReplayDraft: Boolean(
                      item.status === 'completed' && hasMeaningfulContent
                    ),
                    lastPlayedAt: nowIso,
                  }
                : item
            )
          : prev
      );
    }

    setDraftSyncState('saving');
    setSaveButtonState('saving');
    setSaveError(null);
    const opUser = user;
    const requiresVerifiedFirestore = Boolean(opUser && opUser.emailVerified);
    const expectedRevision =
      options?.expectedRevisionOverride ?? draftRevisionByChallengeRef.current.get(targetChallengeId);
    let firestoreRes: FirestoreWriteResult = {
      ok: false,
      status: 'skipped_invalid',
    };
    if (requiresVerifiedFirestore && opUser) {
      try {
        firestoreRes = await runTrackedFirestoreWriteDetailed(
          () =>
            updateSavedChallengeDraftInFirestore(opUser, targetChallengeId, payload, {
              expectedRevision,
            }),
          epochAtSave,
          scopeAtSave
        );
        if (firestoreRes.status === 'deleted') {
          applyAuthoritativeDeletion(targetChallengeId, scopeAtSave, {
            closeIfOpen: true,
            notice: 'This challenge was deleted on another device or tab.',
          });
          return;
        }
        if (firestoreRes.status === 'auth_changed') {
          return;
        }
        if (firestoreRes.ok && firestoreRes.status === 'written' && firestoreRes.draftPersisted !== false) {
          recordDraftRevision(targetChallengeId, firestoreRes.draftRevision);
        }
      } catch (err) {
        firestoreRes = {
          ok: false,
          status: 'no_op',
          message: err instanceof Error ? err.message : 'Cloud Firestore save failed.',
        };
      }
    }
    let serverOk = false;
    let serverConflict = false;
    let serverConflictRevision: number | undefined;
    let serverConflictDraft: SavedInvestigationDraft | null = null;
    let serverError: string | null = null;
    let confirmedRevision: number | undefined =
      firestoreRes.ok && firestoreRes.status === 'written' && firestoreRes.draftPersisted !== false
        ? firestoreRes.draftRevision
        : undefined;
    try {
      const token = await getFreshToken();
      if (
        token &&
        isMountedRef.current &&
        !isCompletedRef.current &&
        !deletedIdsRef.current.has(targetChallengeId) &&
        draftSaveSeqRef.current === saveSeqAtStart &&
        authEpochRef.current === epochAtSave &&
        uidScopeRef.current === scopeAtSave &&
        activeChallengeIdRef.current === targetChallengeId
      ) {
        const serverRes = await saveChallengeDraftToServer(
          targetChallengeId,
          payload,
          token,
          undefined,
          undefined,
          expectedRevision
        );
        serverOk = Boolean(serverRes?.ok && serverRes.status === 'written');
        if (serverOk && typeof serverRes.revision === 'number') {
          recordDraftRevision(targetChallengeId, serverRes.revision);
          confirmedRevision =
            confirmedRevision !== undefined
              ? Math.max(confirmedRevision, serverRes.revision)
              : serverRes.revision;
        }
      }
    } catch (err) {
      if (isChallengeDeletedError(err)) {
        applyAuthoritativeDeletion(targetChallengeId, scopeAtSave, {
          closeIfOpen: true,
          notice: 'This challenge was deleted on another device or tab.',
        });
        return;
      }
      if (isDraftConflictError(err)) {
        serverConflict = true;
        if (err instanceof DynamicChallengeApiError) {
          serverConflictRevision = err.conflictRevision;
          serverConflictDraft = err.existingDraft ?? null;
        }
      }
      serverError = err instanceof Error ? err.message : 'Backend draft save failed.';
    }
    if (
      isMountedRef.current &&
      !deletedIdsRef.current.has(targetChallengeId) &&
      draftSaveSeqRef.current === saveSeqAtStart &&
      authEpochRef.current === epochAtSave &&
      uidScopeRef.current === scopeAtSave &&
      activeChallengeIdentityRef.current === challengeKey
    ) {
      const firestoreOk = Boolean(
        firestoreRes.ok &&
          firestoreRes.status === 'written' &&
          firestoreRes.draftPersisted !== false
      );
      const isConflict = firestoreRes.status === 'stale_conflict' || serverConflict;
      const isNotFound = firestoreRes.status === 'not_found';
      const cloudOk =
        !isConflict && !isNotFound && (requiresVerifiedFirestore ? firestoreOk : serverOk);
      const nextState =
        isConflict || isNotFound
          ? 'failed'
          : resolveSaveProgressState({
              requiresCloud: true,
              localOk,
              cloudOk,
            });
      if (cloudOk) {
        const confirmedDraft =
          confirmedRevision !== undefined ? { ...payload, revision: confirmedRevision } : payload;
        saveLocalDynamicDraftWithStatus(scopeAtSave, challengeKey, confirmedDraft, {
          isReplay: Boolean(challenge.isReplay),
          unsynced: false,
          baseRevision: confirmedRevision,
          force: true,
        });
        if (challenge.challengeId && challenge.sessionId && challenge.challengeId !== challenge.sessionId) {
          saveLocalDynamicDraftWithStatus(scopeAtSave, challenge.sessionId, confirmedDraft, {
            isReplay: Boolean(challenge.isReplay),
            unsynced: false,
            baseRevision: confirmedRevision,
            force: true,
          });
        }
        if (draftSignature) {
          lastSavedDraftRef.current = { challengeKey: challengeIdentity, sig: draftSignature };
        }
        const cachedHydration = hydrationCacheRef.current.get(targetChallengeId);
        if (cachedHydration) {
          hydrationCacheRef.current.set(targetChallengeId, {
            ...cachedHydration,
            reviewResponse: {
              ...cachedHydration.reviewResponse,
              draftState: confirmedDraft,
            },
            clientSnapshot: {
              ...cachedHydration.clientSnapshot,
              draftState: confirmedDraft,
            },
          });
        }
        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === targetChallengeId
                  ? {
                      ...item,
                      hasDraft: hasMeaningfulContent,
                      hasInProgressReplayDraft: Boolean(
                        item.status === 'completed' && hasMeaningfulContent
                      ),
                      lastPlayedAt: nowIso,
                    }
                  : item
              )
            : prev
        );
        setDraftConflict((prev) => (prev?.challengeId === targetChallengeId ? null : prev));
        setSaveError(null);
      } else {
        const details = [
          localError,
          !firestoreOk ? firestoreRes.message : null,
          serverError,
        ]
          .filter(Boolean)
          .join(' ');
        const errorMessage =
          details ||
          (isConflict
            ? 'A newer draft version already exists. Your local edits were preserved.'
            : isNotFound
              ? 'Saved challenge record was not found in cloud storage.'
              : 'Unable to save progress. Please retry.');
        setSaveError(errorMessage);
        if (isConflict) {
          const latestRevision = Math.max(
            firestoreRes.draftRevision ?? 0,
            serverConflictRevision ?? 0,
            expectedRevision ?? 0
          );
          const cloudDraft = firestoreRes.existingDraft ?? serverConflictDraft ?? null;
          setDraftConflict({
            challengeId: targetChallengeId,
            latestRevision,
            cloudDraft,
            message: errorMessage,
          });
        }
      }
      setDraftSyncState(nextState);
      setSaveButtonState(nextState);
    }
  };

  const handleResolveConflictKeepLocal = () => {
    if (!draftConflict || !challenge?.challengeId || draftConflict.challengeId !== challenge.challengeId) {
      return;
    }
    const targetRev = draftConflict.latestRevision;
    // Do NOT advance draftRevisionByChallengeRef before the explicit rebase save actually succeeds.
    setDraftConflict(null);
    void handleSaveProgress({ expectedRevisionOverride: targetRev });
  };

  const handleResolveConflictLoadCloud = async () => {
    if (!draftConflict || !challenge?.challengeId || draftConflict.challengeId !== challenge.challengeId) {
      return;
    }
    const targetId = draftConflict.challengeId;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    let cloudDraft = draftConflict.cloudDraft;
    let latestRevision = draftConflict.latestRevision;

    if (!cloudDraft && scopeAtStart) {
      try {
        const token = await getFreshToken();
        if (
          token &&
          isMountedRef.current &&
          authEpochRef.current === epochAtStart &&
          uidScopeRef.current === scopeAtStart &&
          activeChallengeIdRef.current === targetId
        ) {
          const [backendRes, firestoreRes] = await Promise.allSettled([
            syncSavedChallengeFromServer(targetId, token),
            user?.emailVerified
              ? getSavedChallengeHydrationFromFirestore(user, targetId)
              : Promise.resolve(null),
          ]);
          if (backendRes.status === 'rejected' && isChallengeDeletedError(backendRes.reason)) {
            applyAuthoritativeDeletion(targetId, scopeAtStart, {
              closeIfOpen: true,
              notice: 'This challenge was deleted on another device or tab.',
            });
            return;
          }
          const backendDraft =
            backendRes.status === 'fulfilled' ? (backendRes.value.draftState ?? null) : null;
          const firestoreDraft =
            firestoreRes.status === 'fulfilled'
              ? (firestoreRes.value?.reviewResponse.draftState ?? null)
              : null;
          const selected = selectNewestCommittedDraft(backendDraft, firestoreDraft);
          cloudDraft = selected.draft;
          if (selected.revision !== undefined) {
            latestRevision = Math.max(latestRevision, selected.revision);
          }
        }
      } catch (err) {
        if (isChallengeDeletedError(err)) {
          applyAuthoritativeDeletion(targetId, scopeAtStart, {
            closeIfOpen: true,
            notice: 'This challenge was deleted on another device or tab.',
          });
          return;
        }
        setSaveError(
          err instanceof Error ? err.message : 'Unable to fetch the latest cloud draft. Please try again.'
        );
        return;
      }
    }

    if (
      !isMountedRef.current ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      activeChallengeIdRef.current !== targetId
    ) {
      return;
    }

    if (cloudDraft) {
      const effectiveRevision =
        getValidDraftRevision(cloudDraft) ??
        (Number.isInteger(latestRevision) && latestRevision >= 0 ? latestRevision : undefined);
      setBoundDraftRevision(targetId, effectiveRevision);
      const sanitizedSelections =
        challenge.investigationFields && cloudDraft.selectedAnswers
          ? sanitizeSelectionAnswers(challenge.investigationFields, cloudDraft.selectedAnswers)
          : {};
      const nextAnswer =
        formatDynamicSelectionAnswerSummary(
          challenge.investigationFields ?? [],
          sanitizedSelections
        ) || cloudDraft.answer || '';
      const resolvedDraft: SavedInvestigationDraft = {
        ...cloudDraft,
        answer: nextAnswer,
        selectedAnswers: sanitizedSelections,
        ...(effectiveRevision !== undefined ? { revision: effectiveRevision } : {}),
      };
      if (scopeAtStart) {
        if (challenge.isReplay && resolvedDraft.completed === true) {
          clearLocalDynamicDraft(scopeAtStart, targetId);
          clearLocalDynamicDraft(scopeAtStart, challenge.sessionId);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
          setRawLibrarySummaries((prev) => {
            if (!prev) return prev;
            const next = prev.map((item) =>
              item.challengeId === targetId
                ? {
                    ...item,
                    hasInProgressReplayDraft: false,
                    draftRevision: effectiveRevision ?? item.draftRevision ?? null,
                    draftCompleted: true,
                  }
                : item
            );
            setLibraryData(filterAndPaginateSavedSummaries(next, libraryQueryRef.current));
            return next;
          });
        } else {
          saveLocalDynamicDraftWithStatus(scopeAtStart, targetId, resolvedDraft, {
            isReplay: Boolean(challenge.isReplay),
            unsynced: false,
            baseRevision: effectiveRevision,
            force: true,
          });
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
        }
      }
      const nextOptionOrder = resolvedDraft.optionOrderByField ?? effectiveOptionOrderByField;
      const nextSig = computeDynamicDraftContentSignature({
        answer: nextAnswer,
        selectedAnswers: sanitizedSelections,
        optionOrderByField: nextOptionOrder,
        notes: resolvedDraft.notes ?? '',
        bookmarkedEvidenceIds: resolvedDraft.bookmarkedEvidenceIds ?? [],
        markedLines: resolvedDraft.markedLines ?? {},
      });
      lastSavedDraftRef.current = { challengeKey: challengeIdentity, sig: nextSig };
      setActiveDraft((prev) =>
        prev.challenge?.challengeId === targetId
          ? {
              ...prev,
              answer: nextAnswer,
              selectedAnswers: sanitizedSelections,
              ...(resolvedDraft.optionOrderByField
                ? { optionOrderByField: resolvedDraft.optionOrderByField }
                : {}),
              notes: resolvedDraft.notes ?? '',
              bookmarkedEvidenceIds: resolvedDraft.bookmarkedEvidenceIds ?? [],
              markedLines: resolvedDraft.markedLines ?? {},
            }
          : prev
      );
    } else {
      setSaveError('Unable to load the latest cloud draft. Your local edits were preserved.');
      return;
    }

    setDraftConflict(null);
    setSaveError(null);
    setDraftSyncState('saved');
    setSaveButtonState('saved');
  };

  const scrollToEvaluation = () => {
    window.setTimeout(() => {
      evaluationRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  const isDifficultyAllowed =
    !entitlement ||
    !Array.isArray(entitlement.allowedDifficulties) ||
    entitlement.allowedDifficulties.includes(difficulty);

  const visibleDomainCategories = useMemo(() => {
    if (selectedCategoryId === 'all') return DYNAMIC_DOMAIN_CATEGORIES;
    return DYNAMIC_DOMAIN_CATEGORIES.filter((cat) => cat.id === selectedCategoryId);
  }, [selectedCategoryId]);

  const handleSelectCategory = (categoryId: string) => {
    soundFX.click();
    setSelectedCategoryId(categoryId);
    if (categoryId !== 'all') {
      const cat = DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === categoryId);
      if (
        cat &&
        effectiveSelectedDomain !== 'Any Domain' &&
        !cat.domains.includes(effectiveSelectedDomain)
      ) {
        setActiveDraft((prev) => ({ ...prev, selectedDomain: cat.domains[0] }));
      }
    }
  };

  const handleCancelGeneration = () => {
    soundFX.click();
    genOpIdRef.current += 1;
    pendingGenKeyRef.current = null;
    genAbortRef.current?.abort();
    genAbortRef.current = null;
    generatingRef.current = false;
    setGenerating(false);
    setGenProgressCurrent(null);
    setGenError(null);
    setGenErrorCode(null);
    setGenErrorDetails(null);
  };

  const handleGenerate = async () => {
    if (
      !uidScopeRef.current ||
      !canGenerateDynamicChallenge({
        isAuthenticated: Boolean(uidScopeRef.current),
        policy: entitlement?.modeAccess,
      }) ||
      entitlement?.canGenerateDynamic === false
    ) {
      soundFX.click();
      onRequestSignIn();
      return;
    }
    if (generatingRef.current || !isDifficultyAllowed) {
      return;
    }
    const opId = ++genOpIdRef.current;
    generatingRef.current = true;
    genAbortRef.current?.abort();
    const controller = new AbortController();
    genAbortRef.current = controller;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;

    const isCurrentGenOp = () =>
      isMountedRef.current &&
      genOpIdRef.current === opId &&
      !controller.signal.aborted &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;

    soundFX.click();
    setGenerating(true);
    setGenProgressCurrent(null);
    setGenError(null);
    setGenErrorCode(null);
    setGenErrorDetails(null);
    setHintError(null);
    setSubmitError(null);
    setConfirmViewSolution(false);
    setActiveView('library');

    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (!isCurrentGenOp()) {
        return;
      }
      let domainToRequest =
        effectiveSelectedDomain === 'Any Domain' ? undefined : effectiveSelectedDomain;
      if (effectiveSelectedDomain === 'Any Domain' && selectedCategoryId !== 'all') {
        domainToRequest = pickRandomDynamicDomain(selectedCategoryId);
      }

      const genFingerprint = [
        scopeAtStart ?? 'guest',
        difficulty,
        domainToRequest ?? 'any',
      ].join('|');
      const idempotencyKey =
        pendingGenKeyRef.current?.fingerprint === genFingerprint
          ? pendingGenKeyRef.current.key
          : generateIdempotencyKey('dgen');
      pendingGenKeyRef.current = { fingerprint: genFingerprint, key: idempotencyKey };

      let allEncounteredSignatures: EncounterScenarioSignature[] = [];
      if (!scopeAtStart) {
        allEncounteredSignatures =
          typeof getGuestEncounterHistory === 'function' ? getGuestEncounterHistory() : [];
      } else {
        let baseEntries =
          encounterHistoryRef.current.uid === scopeAtStart
            ? encounterHistoryRef.current.entries
            : [];
        if (
          !encounterHistoryRef.current.loaded &&
          user &&
          user.emailVerified &&
          typeof loadEncounterHistoryFromFirestore === 'function'
        ) {
          const loadedFromFs = await loadEncounterHistoryFromFirestore(user).catch(() => []);
          if (!isCurrentGenOp()) {
            return;
          }
          baseEntries = mergeEncounterSignatures(
            baseEntries,
            loadedFromFs,
            MAX_ENCOUNTER_HISTORY_ENTRIES
          );
          encounterHistoryRef.current = {
            uid: scopeAtStart,
            loaded: true,
            entries: baseEntries,
          };
        }
        const inMemoryHydrated: EncounterScenarioSignature[] = [];
        if (typeof buildSignatureFromPublicChallenge === 'function') {
          if (challenge) {
            inMemoryHydrated.push(
              buildSignatureFromPublicChallenge(challenge, evaluation?.solutionBreakdown ?? null)
            );
          }
          for (const hydrated of hydrationCacheRef.current.values()) {
            if (hydrated?.reviewResponse?.challenge) {
              inMemoryHydrated.push(
                buildSignatureFromPublicChallenge(
                  hydrated.reviewResponse.challenge,
                  hydrated.reviewResponse.solutionBreakdown ?? null
                )
              );
            }
          }
        }
        allEncounteredSignatures =
          inMemoryHydrated.length > 0
            ? mergeEncounterSignatures(baseEntries, inMemoryHydrated, MAX_ENCOUNTER_HISTORY_ENTRIES)
            : baseEntries;
      }

      const preparedEncounterSignatures = prepareEncounterSignaturesForRequest(
        allEncounteredSignatures,
        {
          targetDomain: domainToRequest,
          targetDifficulty: difficulty,
        }
      );

      const runStreamAttempt = () =>
        generateDynamicChallengeStream(
          {
            difficulty,
            domain: domainToRequest,
            preferValidatedPool: true,
            ...(preparedEncounterSignatures.length > 0
              ? { encounteredSignatures: preparedEncounterSignatures }
              : {}),
          },
          token,
          {
            signal: controller.signal,
            idempotencyKey,
            onProgress: (ev) => {
              if (!isCurrentGenOp()) return;
              setGenProgressCurrent(ev);
            },
          }
        );

      let next;
      try {
        next = await runStreamAttempt();
      } catch (streamErr) {
        const isTransientTransportDrop =
          !(streamErr instanceof GenerateChallengeError) &&
          !isAbortError(streamErr) &&
          !isTimeoutError(streamErr);
        if (!isTransientTransportDrop || !isCurrentGenOp()) {
          throw streamErr;
        }
        // Bounded automatic recovery (at most 1 retry with the same idempotencyKey -> 0 extra quota charge)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 800);
          controller.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true }
          );
        });
        if (!isCurrentGenOp()) {
          return;
        }
        next = await runStreamAttempt();
      }
      if (!isCurrentGenOp()) {
        return;
      }
      pendingGenKeyRef.current = null;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      if (!scopeAtStart) {
        const guestSave = saveGuestChallengeToLocalLibrary(next);
        setGuestSavedFlag(guestSave.saved ? 'saved' : guestSave.libraryFull ? 'full' : null);
        setLibraryData(queryGuestChallengeLibrary(libraryQueryRef.current));
      } else {
        setGuestSavedFlag(null);
        if (typeof buildSignatureFromPublicChallenge === 'function') {
          const prevEntries =
            encounterHistoryRef.current.uid === scopeAtStart
              ? encounterHistoryRef.current.entries
              : [];
          encounterHistoryRef.current = {
            uid: scopeAtStart,
            loaded: encounterHistoryRef.current.loaded,
            entries: mergeEncounterSignatures(
              prevEntries,
              [buildSignatureFromPublicChallenge(next)],
              MAX_ENCOUNTER_HISTORY_ENTRIES
            ),
          };
        }
        if (user && user.emailVerified && next.challengeId) {
          void runTrackedFirestoreWrite(
            () =>
              saveChallengeToFirestore(user, {
                challenge: next,
                isNewCreation: true,
              }),
            epochAtStart,
            scopeAtStart
          );
          const createdId = next.challengeId;
          const nowIso = next.generatedAt || new Date().toISOString();
          const newSummary: SavedChallengeSummary = {
            challengeId: createdId,
            incidentId: next.incidentId || `INC-${createdId.slice(0, 6).toUpperCase()}`,
            title: next.title,
            domain: next.domain,
            difficulty: next.difficulty,
            severity: next.severity ?? 'High',
            environment: next.environment ?? 'Enterprise Production Network',
            maxScore: next.maxScore ?? 1000,
            source: next.isOfflinePractice || next.servedFromFallbackPool ? 'offline_practice' : 'live_generated',
            version: next.version ?? 1,
            generatedAt: nowIso,
            status: 'unfinished',
            solved: false,
            gaveUp: false,
            solutionUnlocked: false,
            bestScore: 0,
            bestScorePercent: 0,
            attemptsCount: 0,
            maxAttempts: next.maxAttempts ?? 3,
            replayCount: 0,
            hintsRevealed: 0,
            favorite: false,
            lastPlayedAt: nowIso,
            completedAt: null,
            hasDraft: false,
          };
          setRawLibrarySummaries((prev) =>
            prev ? [newSummary, ...prev.filter((s) => s.challengeId !== createdId)] : [newSummary]
          );
        }
      }
      setDraftSyncState('idle');
      setActiveDraft((prev) => ({
        ...prev,
        selectedDomain:
          prev.selectedDomain === 'Random Domain' ? 'Any Domain' : prev.selectedDomain,
        challenge: next,
        answer: '',
        answerFormat: 'selection',
        selectedAnswers: {},
        optionOrderByField: {},
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        evaluation: null,
        isReviewMode: false,
        reviewEntry: null,
        attemptHistory: [],
      }));
      setActiveArtifactId(next.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setActiveView('workspace');
      setTutorSelectedEvidence(null);
      setEvidenceFocusTarget(null);
      void refreshDynamicMetadata();
      if (!user || !user.emailVerified) {
        void refreshLibrary();
      }
    } catch (err) {
      if (!isCurrentGenOp() || isAbortError(err)) {
        return;
      }
      const classified = classifyDynamicGenerationError(err);
      if (!classified.keepIdempotencyKey) {
        pendingGenKeyRef.current = null;
      }
      soundFX.error();
      setGenError(classified.message);
      setGenErrorCode(classified.errorCode);
      setGenErrorDetails(classified);
      if (classified.errorCode === 'app_quota') {
        void refreshDynamicMetadata();
      }
    } finally {
      if (genAbortRef.current === controller) {
        genAbortRef.current = null;
      }
      // CRITICAL: Only the currently active generation operation may clear generating state/guards
      if (
        isMountedRef.current &&
        genOpIdRef.current === opId &&
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart
      ) {
        generatingRef.current = false;
        setGenerating(false);
      }
    }
  };

  const getLiveRehydrationPayload = useCallback(
    async (
      targetChallengeId: string
    ): Promise<{
      sealedScenario: string;
      completionProof: string | null;
      clientSnapshot: ClientRehydrationSnapshot;
    } | null> => {
      const cached = hydrationCacheRef.current.get(targetChallengeId);
      const fromFs =
        cached ??
        (user && user.emailVerified
          ? await getSavedChallengeHydrationFromFirestore(user, targetChallengeId).catch(() => null)
          : null);
      if (fromFs && !cached) {
        hydrationCacheRef.current.set(targetChallengeId, fromFs);
      }
      const sealed =
        (challenge?.challengeId === targetChallengeId ? challenge.sealedScenario : null) ??
        fromFs?.sealedScenario ??
        null;
      if (!sealed) return null;

      const baseSnap: ClientRehydrationSnapshot = fromFs?.clientSnapshot ?? {
        status: isCompleted ? 'completed' : 'unfinished',
        solved: Boolean(evaluation?.correct),
        gaveUp: Boolean(evaluation?.gaveUp),
        solutionUnlocked: Boolean(evaluation?.solutionBreakdown),
        bestScore: evaluation?.score ?? 0,
        bestScorePercent: evaluation?.scorePercent ?? 0,
        attemptsCount: 0,
        maxAttempts: 3,
        replayCount: activeDraft.reviewEntry?.replayCount ?? 0,
        hintsRevealed: challenge?.hintsRevealed ?? 0,
        favorite: Boolean(activeDraft.reviewEntry?.favorite),
        lastPlayedAt: new Date().toISOString(),
        completedAt: isCompleted ? new Date().toISOString() : null,
        draftState: null,
        latestEvaluation: evaluation,
        lastSubmittedAnswer: null,
        attemptHistory,
      };

      const mergedSnapshot: ClientRehydrationSnapshot =
        challenge?.challengeId === targetChallengeId
          ? {
              ...baseSnap,
              hintsRevealed: Math.max(baseSnap.hintsRevealed, challenge.hintsRevealed ?? 0),
              attemptsCount: baseSnap.attemptsCount,
              draftState: buildCurrentDraftPayload(),
              latestEvaluation: evaluation ?? baseSnap.latestEvaluation,
            }
          : baseSnap;

      const proof =
        (challenge?.challengeId === targetChallengeId ? evaluation?.completionProof : null) ??
        fromFs?.completionProof ??
        null;

      return {
        sealedScenario: sealed,
        completionProof: proof,
        clientSnapshot: mergedSnapshot,
      };
    },
    [
      user,
      challenge,
      isCompleted,
      evaluation,
      activeDraft.reviewEntry,
      attemptHistory,
      buildCurrentDraftPayload,
    ]
  );

  const recoverDynamicSession = useCallback(
    async (
      token: string | null,
      expectedChallengeId: string,
      isStale: () => boolean
    ): Promise<string | null> => {
      const isSampleForGuest = !user && isGuestSampleDynamicChallengeId(expectedChallengeId);
      if (
        !challenge ||
        !challenge.challengeId ||
        challenge.challengeId !== expectedChallengeId ||
        challenge.savedToLibrary === false ||
        (!isSampleForGuest && (!user || !token)) ||
        isStale()
      ) {
        return null;
      }

      const existingInFlight = inFlightSessionRecoveryRef.current;
      if (existingInFlight && existingInFlight.challengeId === expectedChallengeId) {
        const sharedSessionId = await existingInFlight.promise;
        if (isStale() || activeChallengeIdRef.current !== expectedChallengeId) {
          return null;
        }
        return sharedSessionId;
      }

      const isReplayTarget = Boolean(challenge.isReplay);
      const recoveryPromise = (async (): Promise<string | null> => {
        let data: ResumeChallengeResponse | ReplayChallengeResponse | { challenge: typeof challenge };
        if (isSampleForGuest) {
          const sampleChallenge = await provisionGuestSampleSession({
            sessionId: challenge.sessionId,
            replay: isReplayTarget,
            hintsRevealed: challenge.hintsRevealed ?? 0,
          });
          data = { challenge: sampleChallenge };
        } else {
          const authToken = token as string;
          try {
            data = isReplayTarget
              ? await replaySavedChallenge(expectedChallengeId, authToken)
              : await resumeSavedChallenge(expectedChallengeId, authToken);
          } catch (err) {
            if (isStale()) return null;
            if (
              err instanceof DynamicChallengeApiError &&
              (err.status === 404 || err.status === 410)
            ) {
              const rehydrate = await getLiveRehydrationPayload(expectedChallengeId);
              if (isStale() || !rehydrate) throw err;
              data = isReplayTarget
                ? await replaySavedChallenge(expectedChallengeId, authToken, rehydrate)
                : await resumeSavedChallenge(expectedChallengeId, authToken, rehydrate);
            } else {
              throw err;
            }
          }
        }
        if (isStale() || activeChallengeIdRef.current !== expectedChallengeId) {
          return null;
        }
        const freshSessionId = data?.challenge?.sessionId;
        if (!isLiveServerSessionId(freshSessionId, expectedChallengeId)) {
          return null;
        }
        activeSessionIdRef.current = freshSessionId;
        if ('draftState' in data && data.draftState) {
          const recoveredDraft = data.draftState;
          const recoveredRev = getValidDraftRevision(recoveredDraft);
          if (recoveredRev !== null) {
            const activeRev = draftRevisionByChallengeRef.current.get(expectedChallengeId);
            const currentPayload = latestFlushStateRef.current.buildPayload();
            if (areDraftContentsEqual(recoveredDraft, currentPayload)) {
              recordDraftRevision(expectedChallengeId, recoveredRev);
            } else if (activeRev === undefined || recoveredRev > activeRev) {
              // Session recovery must NEVER silently advance expectedRevision past active edits
              setDraftConflict({
                challengeId: expectedChallengeId,
                latestRevision: recoveredRev,
                cloudDraft: recoveredDraft,
                message:
                  'A newer draft version was found during session recovery. Your current edits were preserved—choose whether to keep your edits or load the latest cloud draft.',
              });
            }
          }
        }
        const refreshedSeal = data?.challenge?.sealedScenario;
        if (refreshedSeal) {
          const cachedHydration = hydrationCacheRef.current.get(expectedChallengeId);
          if (cachedHydration) {
            hydrationCacheRef.current.set(expectedChallengeId, {
              ...cachedHydration,
              sealedScenario: refreshedSeal,
            });
          }
        }
        setActiveDraft((prev) => {
          if (!prev.challenge || prev.challenge.challengeId !== expectedChallengeId) {
            return prev;
          }
          const serverHints = Array.isArray(data.challenge.revealedHints)
            ? data.challenge.revealedHints
            : [];
          const prevHints = Array.isArray(prev.challenge.revealedHints)
            ? prev.challenge.revealedHints
            : [];
          const mergedRevealedHints =
            serverHints.length >= prevHints.length ? serverHints : prevHints;
          const mergedHintsRevealed = Math.max(
            prev.challenge.hintsRevealed ?? 0,
            data.challenge.hintsRevealed ?? 0,
            mergedRevealedHints.length
          );
          const nextChallenge = {
            ...prev.challenge,
            sessionId: freshSessionId,
            expiresAt: data.challenge.expiresAt ?? prev.challenge.expiresAt,
            savedToLibrary: true,
            hintsRevealed: mergedHintsRevealed,
            revealedHints: mergedRevealedHints,
            attemptsUsed: 0,
            maxAttempts: 3,
            attemptsRemaining: 0,
            ...(refreshedSeal ? { sealedScenario: refreshedSeal } : {}),
          };
          if (isSampleForGuest) {
            saveGuestChallengeToLocalLibrary(nextChallenge);
          }
          return {
            ...prev,
            challenge: nextChallenge,
          };
        });
        return freshSessionId;
      })();

      inFlightSessionRecoveryRef.current = {
        challengeId: expectedChallengeId,
        promise: recoveryPromise,
      };
      try {
        return await recoveryPromise;
      } finally {
        if (inFlightSessionRecoveryRef.current?.promise === recoveryPromise) {
          inFlightSessionRecoveryRef.current = null;
        }
      }
    },
    [challenge, user, getLiveRehydrationPayload, isLiveServerSessionId, setActiveDraft]
  );

  // Proactively validate & restore a real server gameplay session when an unfinished saved challenge
  // is opened with a missing, synthetic (fs-/review-/sync-), malformed, or already-expired sessionId.
  useEffect(() => {
    const isGuestSampleTarget =
      !user && isGuestSampleDynamicChallengeId(challenge?.challengeId);
    if (
      !authReady ||
      (!user && !isGuestSampleTarget) ||
      !challenge ||
      !challenge.challengeId ||
      challenge.savedToLibrary === false ||
      isReviewMode ||
      isCompleted
    ) {
      return;
    }
    const hasValidSessionFormat = isLiveServerSessionId(
      challenge.sessionId,
      challenge.challengeId
    );
    const expiresAtMs = challenge.expiresAt ? Date.parse(challenge.expiresAt) : NaN;
    const isAlreadyExpired = Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now();
    if (hasValidSessionFormat && !isAlreadyExpired) {
      return;
    }
    const targetChallengeId = challenge.challengeId;
    const attemptKey = `${targetChallengeId}:${challenge.sessionId ?? 'missing'}`;
    if (proactiveRecoveryAttemptedRef.current === attemptKey) {
      return;
    }
    proactiveRecoveryAttemptedRef.current = attemptKey;

    const epochAtEffect = authEpochRef.current;
    const scopeAtEffect = uidScopeRef.current;
    const isStale = () =>
      !isMountedRef.current ||
      authEpochRef.current !== epochAtEffect ||
      uidScopeRef.current !== scopeAtEffect ||
      activeChallengeIdRef.current !== targetChallengeId;

    void (async () => {
      try {
        const token = user ? await getFreshToken() : null;
        if ((user && !token) || isStale()) return;
        await recoverDynamicSession(token, targetChallengeId, isStale);
      } catch {
        // Silent best-effort proactive restore; action-time recovery still retries once on submit/hint/give-up
      }
    })();
  }, [
    authReady,
    user,
    challenge?.challengeId,
    challenge?.sessionId,
    challenge?.expiresAt,
    challenge?.savedToLibrary,
    isReviewMode,
    isCompleted,
    getFreshToken,
    isLiveServerSessionId,
    recoverDynamicSession,
  ]);

  const handleRevealHint = async () => {
    if (
      !challenge ||
      challenge.hintsRevealed >= challenge.hintsTotal ||
      revealingHintRef.current ||
      revealingHint ||
      submittingRef.current ||
      viewingSolutionRef.current ||
      isCompleted
    ) {
      return;
    }
    const opId = ++hintOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const expectedChallengeId = challenge.challengeId ?? null;
    const expectedChallengeKey = expectedChallengeId || challenge.sessionId;
    let expectedSessionId = challenge.sessionId;
    const isChallengeStale = () =>
      !isMountedRef.current ||
      hintOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);
    const isStale = () =>
      isChallengeStale() || activeSessionIdRef.current !== expectedSessionId;

    const hintFingerprint = `${expectedChallengeKey}|${challenge.hintsRevealed}`;
    const idempotencyKey =
      pendingHintKeyRef.current?.fingerprint === hintFingerprint
        ? pendingHintKeyRef.current.key
        : generateIdempotencyKey('dhint');
    pendingHintKeyRef.current = { fingerprint: hintFingerprint, key: idempotencyKey };

    soundFX.click();
    revealingHintRef.current = true;
    setRevealingHint(true);
    setHintError(null);
    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (
        !isChallengeStale() &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId) &&
        isLiveServerSessionId(activeSessionIdRef.current, expectedChallengeId)
      ) {
        expectedSessionId = activeSessionIdRef.current!;
      }
      if (isStale()) return;

      let recoveredBeforeCall = false;
      const canRecoverSampleOrSignedIn = Boolean(
        expectedChallengeId &&
          (token || isGuestSampleDynamicChallengeId(expectedChallengeId)) &&
          challenge.savedToLibrary !== false
      );
      if (
        canRecoverSampleOrSignedIn &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId)
      ) {
        const preflightSessionId = await recoverDynamicSession(
          token,
          expectedChallengeId!,
          isChallengeStale
        ).catch(() => null);
        if (isChallengeStale()) return;
        if (preflightSessionId) {
          expectedSessionId = preflightSessionId;
          activeSessionIdRef.current = preflightSessionId;
          recoveredBeforeCall = true;
        }
      }
      if (isStale()) return;

      let res;
      try {
        res = await revealDynamicChallengeHint(expectedSessionId, token, { idempotencyKey });
      } catch (err) {
        if (isRecoverableDynamicSessionError(err) && !recoveredBeforeCall) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverDynamicSession(
            token,
            expectedChallengeId,
            isChallengeStale
          );
          if (!freshSessionId) throw err;
          if (isChallengeStale()) return;
          expectedSessionId = freshSessionId;
          activeSessionIdRef.current = freshSessionId;
          res = await revealDynamicChallengeHint(freshSessionId, token, { idempotencyKey });
        } else {
          throw err;
        }
      }
      if (isStale()) return;
      pendingHintKeyRef.current = null;
      soundFX.hint();
      if (!scopeAtStart) {
        updateGuestChallengeHints(
          challenge.challengeId || expectedSessionId,
          res.hintsRevealed,
          res.revealedHints
        );
      } else if (user && user.emailVerified && challenge.challengeId) {
        const targetId = challenge.challengeId;
        void runTrackedFirestoreWrite(
          () =>
            updateSavedChallengeHintsInFirestore(
              user,
              targetId,
              res.hintsRevealed,
              res.revealedHints
            ),
          epochAtStart,
          scopeAtStart
        );
        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === targetId
                  ? { ...item, hintsRevealed: res.hintsRevealed, lastPlayedAt: new Date().toISOString() }
                  : item
              )
            : prev
        );
      }
      setActiveDraft((prev) =>
        prev.challenge &&
        prev.challenge.sessionId === expectedSessionId &&
        (!expectedChallengeId || prev.challenge.challengeId === expectedChallengeId)
          ? {
              ...prev,
              challenge: {
                ...prev.challenge,
                sessionId: expectedSessionId,
                hintsRevealed: res.hintsRevealed,
                revealedHints: res.revealedHints,
              },
            }
          : prev
      );
    } catch (err) {
      if (isStale()) return;
      const keepKey =
        isTimeoutError(err) ||
        (err instanceof DynamicChallengeApiError && (err.status === 504 || err.status === 408));
      if (!keepKey) {
        pendingHintKeyRef.current = null;
      }
      soundFX.error();
      setHintError(err instanceof Error ? err.message : 'Unable to reveal hint.');
    } finally {
      if (
        isMountedRef.current &&
        hintOpIdRef.current === opId &&
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart
      ) {
        revealingHintRef.current = false;
        setRevealingHint(false);
      }
    }
  };

  const handleSelectSingleOption = (fieldId: string, optionId: string) => {
    setSaveButtonState('idle');
    setActiveDraft((prev) => {
      const nextSelections = {
        ...(prev.selectedAnswers ?? {}),
        [fieldId]: optionId,
      };
      const fields = prev.challenge?.investigationFields ?? [];
      return {
        ...prev,
        answerFormat: 'selection',
        selectedAnswers: nextSelections,
        ...(Object.keys(effectiveOptionOrderByField).length > 0
          ? { optionOrderByField: effectiveOptionOrderByField }
          : {}),
        answer: formatDynamicSelectionAnswerSummary(fields, nextSelections),
      };
    });
    if (evaluation) {
      setModifiedAfterEvalIds((prev) => (prev.includes(fieldId) ? prev : [...prev, fieldId]));
    }
    if (submitError) setSubmitError(null);
  };

  const handleToggleMultiOption = (fieldId: string, optionId: string) => {
    setSaveButtonState('idle');
    setActiveDraft((prev) => {
      const current = prev.selectedAnswers?.[fieldId];
      const list = Array.isArray(current) ? current : [];
      const nextList = list.includes(optionId)
        ? list.filter((id) => id !== optionId)
        : [...list, optionId];
      const nextSelections = {
        ...(prev.selectedAnswers ?? {}),
        [fieldId]: nextList,
      };
      const fields = prev.challenge?.investigationFields ?? [];
      return {
        ...prev,
        answerFormat: 'selection',
        selectedAnswers: nextSelections,
        ...(Object.keys(effectiveOptionOrderByField).length > 0
          ? { optionOrderByField: effectiveOptionOrderByField }
          : {}),
        answer: formatDynamicSelectionAnswerSummary(fields, nextSelections),
      };
    });
    if (evaluation) {
      setModifiedAfterEvalIds((prev) => (prev.includes(fieldId) ? prev : [...prev, fieldId]));
    }
    if (submitError) setSubmitError(null);
  };

  const getEffectiveSubmissionAnswer = () =>
    hasSelectionTasks
      ? formatDynamicSelectionAnswerSummary(challenge?.investigationFields ?? [], selectedAnswers)
      : '';

  const performSubmit = async () => {
    if (
      !challenge ||
      !hasSelectionTasks ||
      isCompleted ||
      submittingRef.current ||
      submitting ||
      viewingSolutionRef.current ||
      viewingSolution ||
      revealingHintRef.current
    ) {
      return;
    }
    const sanitizedSelections = challenge.investigationFields
      ? sanitizeSelectionAnswers(challenge.investigationFields, selectedAnswers)
      : undefined;
    const trimmed = getEffectiveSubmissionAnswer();
    if (!sanitizedSelections || !hasSelectionAnswerInput(sanitizedSelections)) {
      soundFX.error();
      setSubmitError('Select at least one investigation answer option before submitting.');
      return;
    }

    const opId = ++submitOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const expectedChallengeId = challenge.challengeId ?? null;
    const expectedChallengeKey = expectedChallengeId || challenge.sessionId;
    let expectedSessionId = challenge.sessionId;
    const isChallengeStale = () =>
      !isMountedRef.current ||
      submitOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);
    const isStale = () =>
      isChallengeStale() || activeSessionIdRef.current !== expectedSessionId;

    const submitPayload =
      hasSelectionTasks && sanitizedSelections
        ? { answers: sanitizedSelections, answer: trimmed }
        : { answer: trimmed };
    const submitFingerprint = hasSelectionTasks
      ? `${expectedChallengeKey}|${JSON.stringify(sanitizedSelections ?? {})}`
      : `${expectedChallengeKey}|${trimmed}`;
    const idempotencyKey =
      pendingSubmitKeyRef.current?.fingerprint === submitFingerprint
        ? pendingSubmitKeyRef.current.key
        : generateIdempotencyKey('dsub');
    pendingSubmitKeyRef.current = { fingerprint: submitFingerprint, key: idempotencyKey };

    soundFX.click();
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    setConfirmViewSolution(false);

    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (
        !isChallengeStale() &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId) &&
        isLiveServerSessionId(activeSessionIdRef.current, expectedChallengeId)
      ) {
        expectedSessionId = activeSessionIdRef.current!;
      }
      if (isStale()) return;

      let recoveredBeforeCall = false;
      const canRecoverSampleOrSignedIn = Boolean(
        expectedChallengeId &&
          (token || isGuestSampleDynamicChallengeId(expectedChallengeId)) &&
          challenge.savedToLibrary !== false
      );
      if (
        canRecoverSampleOrSignedIn &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId)
      ) {
        const preflightSessionId = await recoverDynamicSession(
          token,
          expectedChallengeId!,
          isChallengeStale
        ).catch(() => null);
        if (isChallengeStale()) return;
        if (preflightSessionId) {
          expectedSessionId = preflightSessionId;
          activeSessionIdRef.current = preflightSessionId;
          recoveredBeforeCall = true;
        }
      }
      if (isStale()) return;

      let result: DynamicChallengeEvaluation;
      try {
        result = await submitDynamicChallengeAnswer(
          expectedSessionId,
          submitPayload,
          token,
          { idempotencyKey }
        );
      } catch (err) {
        if (isRecoverableDynamicSessionError(err) && !recoveredBeforeCall) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverDynamicSession(
            token,
            expectedChallengeId,
            isChallengeStale
          );
          if (!freshSessionId) throw err;
          if (isChallengeStale()) return;
          expectedSessionId = freshSessionId;
          activeSessionIdRef.current = freshSessionId;
          result = await submitDynamicChallengeAnswer(
            freshSessionId,
            submitPayload,
            token,
            { idempotencyKey }
          );
        } else if (
          (isTimeoutError(err) ||
            (err instanceof DynamicChallengeApiError && (err.status === 504 || err.status === 408))) &&
          token &&
          expectedChallengeId &&
          challenge.savedToLibrary !== false &&
          !challenge.isReplay
        ) {
          // Uncertain timeout outcome: check server-authoritative saved record before failing
          const synced = await syncSavedChallengeFromServer(expectedChallengeId, token).catch(() => null);
          if (isStale()) return;
          if (synced?.latestEvaluation) {
            result = synced.latestEvaluation;
          } else {
            throw err;
          }
        } else {
          throw err;
        }
      }
      if (isStale()) return;
      pendingSubmitKeyRef.current = null;
      setModifiedAfterEvalIds([]);
      const isReplaySubmission = Boolean(
        challenge.isReplay ||
          challenge.unrankedPractice ||
          result.isReplay ||
          result.unrankedPractice
      );
      const nowIso = new Date().toISOString();
      const maxChallengeScore = result.maxScore ?? challenge.maxScore ?? 1000;
      const resolvedEvalScore = !result.gaveUp ? Math.max(0, Math.round(result.score ?? 0)) : 0;
      const resolvedEvalPct = !result.gaveUp
        ? Math.min(
            100,
            Math.max(
              0,
              Math.round(
                typeof result.scorePercent === 'number' && Number.isFinite(result.scorePercent)
                  ? result.scorePercent
                  : resolvedEvalScore > 0 && maxChallengeScore > 0
                  ? (resolvedEvalScore / maxChallengeScore) * 100
                  : 0
              )
            )
          )
        : 0;
      const nextAttemptRecord: SavedChallengeAttemptRecord = {
        attemptId: `local-att-${Date.now()}-${attemptHistory.length + 1}`,
        challengeId: challenge.challengeId || expectedSessionId,
        sessionId: result.sessionId || expectedSessionId,
        uid: user?.uid ?? 'guest',
        runMode: isReplaySubmission ? 'replay' : 'primary',
        attemptNumber: attemptHistory.length + 1,
        submittedAnswer: trimmed,
        evaluation: result,
        createdAt: nowIso,
      };
      const nextAttemptHistory = [...attemptHistory, nextAttemptRecord].slice(-50);

      setActiveDraft((prev) =>
        prev.challenge &&
        prev.challenge.sessionId === expectedSessionId &&
        (!expectedChallengeId || prev.challenge.challengeId === expectedChallengeId)
          ? {
              ...prev,
              evaluation: result,
              reviewEntry:
                prev.reviewEntry &&
                !result.gaveUp &&
                (!prev.challenge.challengeId ||
                  prev.reviewEntry.challengeId === prev.challenge.challengeId)
                  ? {
                      ...prev.reviewEntry,
                      bestScore: Math.max(prev.reviewEntry.bestScore, resolvedEvalScore),
                      bestScorePercent: Math.max(
                        prev.reviewEntry.bestScorePercent,
                        resolvedEvalPct
                      ),
                    }
                  : prev.reviewEntry,
              attemptHistory: [...(prev.attemptHistory ?? []), nextAttemptRecord].slice(-50),
              challenge: {
                ...prev.challenge,
                sessionId: expectedSessionId,
                attemptsUsed: 0,
                maxAttempts: 3,
                attemptsRemaining: 0,
              },
            }
          : prev
      );

      if (!result.gaveUp) {
        setSessionBestPercentByKey((prev) => {
          const next = { ...prev };
          if (challenge.challengeId) {
            next[challenge.challengeId] = Math.max(next[challenge.challengeId] ?? 0, resolvedEvalPct);
          }
          next[expectedSessionId] = Math.max(next[expectedSessionId] ?? 0, resolvedEvalPct);
          return next;
        });
      }

      const completedResultNow = Boolean(
        result.completed || result.gaveUp || result.canRetry === false
      );
      const rawSubmittedDraft = buildCurrentDraftPayload(nowIso);
      const submittedDraftSnapshot: SavedInvestigationDraft = completedResultNow
        ? { ...rawSubmittedDraft, completed: true }
        : rawSubmittedDraft;
      let submitLocalOk = true;
      if (completedResultNow) {
        if (pendingDraftTimerRef.current !== null) {
          window.clearTimeout(pendingDraftTimerRef.current);
          pendingDraftTimerRef.current = null;
        }
        isCompletedRef.current = true;
        draftSaveSeqRef.current += 1;
        if (!user || !challenge.challengeId) {
          submitLocalOk = saveLocalDynamicDraftWithStatus(
            scopeAtStart,
            challenge.challengeId || expectedSessionId,
            submittedDraftSnapshot,
            { isReplay: isReplaySubmission }
          ).ok;
        } else {
          // Keep local draft as safety net until remote persistence succeeds
          submitLocalOk = saveLocalDynamicDraftWithStatus(
            scopeAtStart,
            challenge.challengeId,
            submittedDraftSnapshot,
            { isReplay: isReplaySubmission }
          ).ok;
        }
      } else {
        const draftKey = challenge.challengeId || expectedSessionId;
        submitLocalOk = saveLocalDynamicDraftWithStatus(scopeAtStart, draftKey, submittedDraftSnapshot, {
          isReplay: isReplaySubmission,
        }).ok;
        if (isReplaySubmission && submitLocalOk) {
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
        }
      }

      if (!scopeAtStart) {
        const guestKey = challenge.challengeId || expectedSessionId;
        const guestDraftOk = updateGuestChallengeDraft(guestKey, submittedDraftSnapshot);
        recordGuestChallengeEvaluation(
          guestKey,
          trimmed,
          isReplaySubmission ? { ...result, isReplay: true } : result
        );
        if (completedResultNow && guestDraftOk) {
          clearLocalDynamicDraft(scopeAtStart, challenge.challengeId);
          clearLocalDynamicDraft(scopeAtStart, expectedSessionId);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
        }
        setDraftSyncState(guestDraftOk || submitLocalOk ? 'saved' : 'failed');
        setSaveError(
          guestDraftOk || submitLocalOk ? null : 'Unable to save progress in browser storage.'
        );
      } else if (user && challenge.challengeId) {
        const targetId = challenge.challengeId;
        const cachedHydrationBefore = hydrationCacheRef.current.get(targetId);
        const existingSummary = rawLibrarySummaries?.find((item) => item.challengeId === targetId);
        const updatedChallenge = {
          ...challenge,
          sessionId: expectedSessionId,
          ...(cachedHydrationBefore?.sealedScenario
            ? { sealedScenario: cachedHydrationBefore.sealedScenario }
            : {}),
          attemptsUsed: 0,
          maxAttempts: 3,
          attemptsRemaining: 0,
        };
        const completedNow = Boolean(
          result.completed || result.gaveUp || result.canRetry === false
        );
        const nextBestScore = Math.max(
          existingSummary?.bestScore ?? 0,
          activeDraft.reviewEntry?.bestScore ?? 0,
          cachedHydrationBefore?.clientSnapshot.bestScore ?? 0,
          isReplaySubmission ? 0 : resolvedEvalScore
        );
        const nextBestScorePercent = Math.max(
          existingSummary?.bestScorePercent ?? 0,
          activeDraft.reviewEntry?.bestScorePercent ?? 0,
          cachedHydrationBefore?.clientSnapshot.bestScorePercent ?? 0,
          sessionBestPercentByKey[targetId] ?? 0,
          resolvedEvalPct
        );

        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === targetId
                  ? isReplaySubmission
                    ? {
                        ...item,
                        bestScore: Math.max(item.bestScore, nextBestScore),
                        bestScorePercent: Math.max(item.bestScorePercent, nextBestScorePercent),
                        hasInProgressReplayDraft: !completedNow,
                        lastPlayedAt: nowIso,
                      }
                    : {
                        ...item,
                        status: completedNow ? 'completed' : item.status,
                        solved: item.solved || Boolean(result.correct),
                        gaveUp: item.gaveUp || Boolean(result.gaveUp),
                        solutionUnlocked:
                          item.solutionUnlocked ||
                          Boolean(completedNow && result.solutionBreakdown),
                        bestScore: Math.max(item.bestScore, nextBestScore),
                        bestScorePercent: Math.max(item.bestScorePercent, nextBestScorePercent),
                        lastPlayedAt: nowIso,
                        completedAt: completedNow ? item.completedAt ?? nowIso : item.completedAt,
                      }
                  : item
              )
            : prev
        );
        const cachedHydration = hydrationCacheRef.current.get(targetId);
        if (cachedHydration) {
          hydrationCacheRef.current.set(targetId, {
            ...cachedHydration,
            completionProof:
              !isReplaySubmission && result.completionProof
                ? result.completionProof
                : cachedHydration.completionProof,
            reviewResponse: {
              ...cachedHydration.reviewResponse,
              draftState: submittedDraftSnapshot,
              latestEvaluation:
                !isReplaySubmission || !cachedHydration.reviewResponse.latestEvaluation
                  ? result
                  : cachedHydration.reviewResponse.latestEvaluation,
              attemptHistory: nextAttemptHistory,
            },
            clientSnapshot: {
              ...cachedHydration.clientSnapshot,
              status:
                !isReplaySubmission && completedNow
                  ? 'completed'
                  : cachedHydration.clientSnapshot.status,
              solved:
                cachedHydration.clientSnapshot.solved ||
                (!isReplaySubmission && Boolean(result.correct)),
              gaveUp:
                cachedHydration.clientSnapshot.gaveUp ||
                (!isReplaySubmission && Boolean(result.gaveUp)),
              solutionUnlocked:
                cachedHydration.clientSnapshot.solutionUnlocked ||
                (!isReplaySubmission && Boolean(completedNow && result.solutionBreakdown)),
              bestScore: Math.max(cachedHydration.clientSnapshot.bestScore, nextBestScore),
              bestScorePercent: Math.max(
                cachedHydration.clientSnapshot.bestScorePercent,
                nextBestScorePercent
              ),
              lastPlayedAt: nowIso,
              completedAt:
                !isReplaySubmission && completedNow
                  ? cachedHydration.clientSnapshot.completedAt ?? nowIso
                  : cachedHydration.clientSnapshot.completedAt,
              attemptHistory: nextAttemptHistory,
              draftState: submittedDraftSnapshot,
              ...(!isReplaySubmission || !cachedHydration.clientSnapshot.latestEvaluation
                ? { latestEvaluation: result, lastSubmittedAnswer: trimmed }
                : {}),
            },
          });
        }

        const replaySummaryPatch: SavedChallengeSummary | undefined = isReplaySubmission
          ? {
              ...(existingSummary ??
                activeDraft.reviewEntry ?? {
                  challengeId: targetId,
                  incidentId: challenge.incidentId ?? `INC-${targetId.slice(0, 6).toUpperCase()}`,
                  title: challenge.title,
                  domain: challenge.domain,
                  difficulty: challenge.difficulty,
                  severity: challenge.severity ?? 'High',
                  environment: challenge.environment ?? 'Enterprise Production Network',
                  maxScore: challenge.maxScore ?? 1000,
                  source:
                    challenge.isOfflinePractice || challenge.servedFromFallbackPool
                      ? 'offline_practice'
                      : 'live_generated',
                  version: challenge.version ?? 1,
                  generatedAt: challenge.generatedAt ?? nowIso,
                  status: 'completed',
                  solved: false,
                  gaveUp: false,
                  solutionUnlocked: false,
                  bestScore: nextBestScore,
                  bestScorePercent: nextBestScorePercent,
                  attemptsCount: 0,
                  maxAttempts: 3,
                  replayCount: 0,
                  hintsRevealed: challenge.hintsRevealed ?? 0,
                  favorite: Boolean(favoriteOverrides[targetId]),
                  lastPlayedAt: nowIso,
                  completedAt: nowIso,
                  hasDraft: false,
                }),
              status: 'completed',
              bestScore: nextBestScore,
              bestScorePercent: nextBestScorePercent,
              lastPlayedAt: nowIso,
            }
          : undefined;

        const expectedSubmitRevision = draftRevisionByChallengeRef.current.get(targetId);
        let serverSubmitTask: Promise<{
          ok: boolean;
          deleted?: boolean;
          conflict?: boolean;
          revision?: number;
          existingDraft?: SavedInvestigationDraft | null;
          message?: string;
        }> | null = null;
        let firestoreSubmitTask: Promise<FirestoreWriteResult> | null = null;
        if (token && challenge.savedToLibrary !== false) {
          serverSubmitTask = saveChallengeDraftToServer(
            targetId,
            submittedDraftSnapshot,
            token,
            undefined,
            undefined,
            expectedSubmitRevision
          )
            .then((res) => ({
              ok: Boolean(res?.ok && res.status === 'written'),
              revision: res?.revision,
            }))
            .catch((err) => ({
              ok: false,
              deleted: isChallengeDeletedError(err),
              conflict: isDraftConflictError(err),
              revision: err instanceof DynamicChallengeApiError ? err.conflictRevision : undefined,
              existingDraft: err instanceof DynamicChallengeApiError ? (err.existingDraft ?? null) : null,
              message: err instanceof Error ? err.message : undefined,
            }));
        }
        if (user.emailVerified) {
          firestoreSubmitTask = runTrackedFirestoreWriteDetailed(
            () =>
              saveChallengeToFirestore(user, {
                challenge: updatedChallenge,
                ...(replaySummaryPatch ? { summary: replaySummaryPatch } : {}),
                draftState: submittedDraftSnapshot,
                expectedDraftRevision: expectedSubmitRevision,
                latestEvaluation: result,
                ...(isReplaySubmission ? {} : { lastSubmittedAnswer: trimmed }),
                ...(!isReplaySubmission
                  ? {
                      solutionBreakdown: result.solutionBreakdown ?? null,
                      completionProof: result.completionProof ?? null,
                    }
                  : {}),
                attemptHistory: nextAttemptHistory,
              }),
            epochAtStart,
            scopeAtStart
          );
        }
        if (serverSubmitTask || firestoreSubmitTask) {
          const capturedChallengeId = targetId;
          const capturedSessionId = expectedSessionId;
          const capturedUpdatedAt = submittedDraftSnapshot.updatedAt;
          const requiresVerifiedFirestore = Boolean(user.emailVerified);
          void Promise.all([
            serverSubmitTask ??
              Promise.resolve<{
                ok: boolean;
                deleted?: boolean;
                conflict?: boolean;
                revision?: number;
                existingDraft?: SavedInvestigationDraft | null;
                message?: string;
              }>({ ok: false }),
            firestoreSubmitTask ?? Promise.resolve<FirestoreWriteResult>({ ok: false, status: 'skipped_invalid' }),
          ]).then(([serverRes, fsRes]) => {
            if (fsRes.status === 'deleted' || serverRes.deleted) {
              applyAuthoritativeDeletion(capturedChallengeId, scopeAtStart, {
                closeIfOpen: true,
                notice: 'This challenge was deleted on another device or tab.',
              });
              return;
            }
            if (fsRes.status === 'auth_changed' || authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) {
              return;
            }
            if (deletedIdsRef.current.has(capturedChallengeId)) {
              return;
            }
            const firestoreOk = Boolean(
              fsRes.ok && fsRes.status === 'written' && fsRes.draftPersisted !== false
            );
            if (firestoreOk) {
              recordDraftRevision(capturedChallengeId, fsRes.draftRevision);
            }
            if (serverRes.ok) {
              recordDraftRevision(capturedChallengeId, serverRes.revision);
            }
            const isConflict = fsRes.status === 'stale_conflict' || Boolean(serverRes.conflict);
            const isNotFound = fsRes.status === 'not_found';
            const cloudOk =
              !isConflict && !isNotFound && (requiresVerifiedFirestore ? firestoreOk : serverRes.ok);
            if (completedResultNow && cloudOk && uidScopeRef.current === scopeAtStart) {
              const currentByChallenge = loadLocalDynamicDraft(scopeAtStart, capturedChallengeId);
              if (currentByChallenge && currentByChallenge.updatedAt === capturedUpdatedAt) {
                clearLocalDynamicDraft(scopeAtStart, capturedChallengeId);
              }
              const currentBySession = loadLocalDynamicDraft(scopeAtStart, capturedSessionId);
              if (currentBySession && currentBySession.updatedAt === capturedUpdatedAt) {
                clearLocalDynamicDraft(scopeAtStart, capturedSessionId);
              }
              if (isMountedRef.current && uidScopeRef.current === scopeAtStart) {
                setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
              }
            }
            if (
              isMountedRef.current &&
              !deletedIdsRef.current.has(capturedChallengeId) &&
              authEpochRef.current === epochAtStart &&
              uidScopeRef.current === scopeAtStart &&
              activeChallengeIdRef.current === capturedChallengeId
            ) {
              const nextState =
                isConflict || isNotFound
                  ? 'failed'
                  : resolveSaveProgressState({
                      requiresCloud: true,
                      localOk: submitLocalOk,
                      cloudOk,
                    });
              setDraftSyncState(nextState);
              const errorMsg = cloudOk
                ? null
                : isConflict
                  ? fsRes.message || serverRes.message || 'A newer draft version exists. Local edits were preserved.'
                  : isNotFound
                    ? fsRes.message || 'Saved challenge record was not found in cloud storage.'
                    : fsRes.status === 'metadata_only'
                      ? fsRes.message || 'Submission metadata updated, but draft changes were not persisted.'
                      : submitLocalOk
                        ? 'Submission graded, but cloud save failed. Local copy preserved.'
                        : 'Unable to persist submission progress locally or to cloud.';
              setSaveError(errorMsg);
              if (cloudOk) {
                setDraftConflict((prev) => (prev?.challengeId === capturedChallengeId ? null : prev));
              } else if (isConflict && errorMsg) {
                const latestRevision = Math.max(
                  fsRes.draftRevision ?? 0,
                  serverRes.revision ?? 0,
                  expectedSubmitRevision ?? 0
                );
                setDraftConflict({
                  challengeId: capturedChallengeId,
                  latestRevision,
                  cloudDraft: fsRes.existingDraft ?? serverRes.existingDraft ?? null,
                  message: errorMsg,
                });
              }
            }
          });
        }
      }

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result, scopeAtStart));
      }

      if (result.correct) {
        soundFX.unlock();
      } else {
        soundFX.hint();
      }
      if (!user || !user.emailVerified) {
        void refreshLibrary();
      }
      scrollToEvaluation();
    } catch (err) {
      if (isStale()) return;
      if (isChallengeDeletedError(err) && expectedChallengeId) {
        pendingSubmitKeyRef.current = null;
        applyAuthoritativeDeletion(expectedChallengeId, scopeAtStart, {
          closeIfOpen: true,
          notice: 'This challenge was deleted on another device or tab.',
        });
        return;
      }
      const keepKey =
        isTimeoutError(err) ||
        (err instanceof DynamicChallengeApiError && (err.status === 504 || err.status === 408));
      if (!keepKey) {
        pendingSubmitKeyRef.current = null;
      }
      soundFX.error();
      const rawMessage = err instanceof Error ? err.message : '';
      const alreadyMentionsPreserved = /preserved|saved/i.test(rawMessage);
      setSubmitError(
        rawMessage
          ? alreadyMentionsPreserved
            ? rawMessage
            : `${rawMessage} Your answer has been preserved so you can retry anytime.`
          : 'Unable to evaluate your answer right now. Your answer has been preserved so you can retry anytime.'
      );
    } finally {
      if (
        isMountedRef.current &&
        submitOpIdRef.current === opId &&
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart
      ) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performSubmit();
  };

  const handleConfirmViewSolution = async () => {
    if (
      !challenge ||
      isCompleted ||
      submittingRef.current ||
      submitting ||
      viewingSolutionRef.current ||
      viewingSolution ||
      revealingHintRef.current
    ) {
      return;
    }
    const opId = ++solutionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const expectedChallengeId = challenge.challengeId ?? null;
    const expectedChallengeKey = expectedChallengeId || challenge.sessionId;
    let expectedSessionId = challenge.sessionId;
    const isChallengeStale = () =>
      !isMountedRef.current ||
      solutionOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);
    const isStale = () =>
      isChallengeStale() || activeSessionIdRef.current !== expectedSessionId;

    const giveUpFingerprint = `${expectedChallengeKey}|giveup`;
    const idempotencyKey =
      pendingGiveUpKeyRef.current?.fingerprint === giveUpFingerprint
        ? pendingGiveUpKeyRef.current.key
        : generateIdempotencyKey('dgive');
    pendingGiveUpKeyRef.current = { fingerprint: giveUpFingerprint, key: idempotencyKey };

    soundFX.click();
    if (pendingDraftTimerRef.current !== null) {
      window.clearTimeout(pendingDraftTimerRef.current);
      pendingDraftTimerRef.current = null;
    }
    draftSaveSeqRef.current += 1;
    const preGiveUpDraftState = buildCurrentDraftPayload(new Date().toISOString());
    viewingSolutionRef.current = true;
    setConfirmViewSolution(false);
    setViewingSolution(true);
    setSubmitError(null);

    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (
        !isChallengeStale() &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId) &&
        isLiveServerSessionId(activeSessionIdRef.current, expectedChallengeId)
      ) {
        expectedSessionId = activeSessionIdRef.current!;
      }
      if (isStale()) return;

      let recoveredBeforeCall = false;
      const canRecoverSampleOrSignedIn = Boolean(
        expectedChallengeId &&
          (token || isGuestSampleDynamicChallengeId(expectedChallengeId)) &&
          challenge.savedToLibrary !== false
      );
      if (
        canRecoverSampleOrSignedIn &&
        !isLiveServerSessionId(expectedSessionId, expectedChallengeId)
      ) {
        const preflightSessionId = await recoverDynamicSession(
          token,
          expectedChallengeId!,
          isChallengeStale
        ).catch(() => null);
        if (isChallengeStale()) return;
        if (preflightSessionId) {
          expectedSessionId = preflightSessionId;
          activeSessionIdRef.current = preflightSessionId;
          recoveredBeforeCall = true;
        }
      }
      if (isStale()) return;

      const isReplayGiveUp = Boolean(challenge.isReplay);
      const giveUpBaseRevision = expectedChallengeId
        ? draftRevisionByChallengeRef.current.get(expectedChallengeId)
        : undefined;
      const giveUpDraftPayload: SavedInvestigationDraft = {
        ...preGiveUpDraftState,
        ...(giveUpBaseRevision !== undefined ? { revision: giveUpBaseRevision } : {}),
        completed: true,
      };
      const giveUpOptions = { idempotencyKey, draftState: giveUpDraftPayload };
      let result: DynamicChallengeEvaluation;
      try {
        result = await giveUpDynamicChallenge(expectedSessionId, token, giveUpOptions);
      } catch (err) {
        if (isRecoverableDynamicSessionError(err) && !recoveredBeforeCall) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverDynamicSession(
            token,
            expectedChallengeId,
            isChallengeStale
          );
          if (!freshSessionId) throw err;
          if (isChallengeStale()) return;
          expectedSessionId = freshSessionId;
          activeSessionIdRef.current = freshSessionId;
          result = await giveUpDynamicChallenge(freshSessionId, token, giveUpOptions);
        } else {
          throw err;
        }
      }
      if (isStale()) return;
      pendingGiveUpKeyRef.current = null;
      isCompletedRef.current = true;
      draftSaveSeqRef.current += 1;
      setActiveDraft((prev) =>
        prev.challenge &&
        prev.challenge.sessionId === expectedSessionId &&
        (!expectedChallengeId || prev.challenge.challengeId === expectedChallengeId)
          ? {
              ...prev,
              evaluation: result,
              challenge: {
                ...prev.challenge,
                sessionId: expectedSessionId,
                attemptsUsed: 0,
                maxAttempts: 3,
                attemptsRemaining: 0,
              },
            }
          : prev
      );

      const nowIso = new Date().toISOString();
      const rawCurrentDraftState = buildCurrentDraftPayload(nowIso);
      const currentDraftState: SavedInvestigationDraft = {
        ...rawCurrentDraftState,
        completed: true,
      };
      const currentDraftAnswer = currentDraftState.answer;

      if (!scopeAtStart) {
        const guestKey = challenge.challengeId || expectedSessionId;
        const guestDraftOk = updateGuestChallengeDraft(guestKey, currentDraftState);
        recordGuestChallengeEvaluation(
          guestKey,
          currentDraftAnswer,
          isReplayGiveUp ? { ...result, isReplay: true } : result
        );
        if (guestDraftOk) {
          clearLocalDynamicDraft(scopeAtStart, challenge.challengeId);
          clearLocalDynamicDraft(scopeAtStart, expectedSessionId);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
          setDraftSyncState('saved');
          setSaveError(null);
        } else {
          setDraftSyncState('failed');
          setSaveError('Unable to save solution review state in browser storage.');
        }
      } else if (user && challenge.challengeId) {
        const targetId = challenge.challengeId;
        // Keep local draft as a safety net until remote persistence succeeds so rapid refresh/review retains latest answers
        const giveUpLocalOk = saveLocalDynamicDraftWithStatus(
          scopeAtStart,
          targetId,
          currentDraftState,
          { isReplay: isReplayGiveUp }
        ).ok;
        const expectedGiveUpRevision =
          giveUpBaseRevision ?? draftRevisionByChallengeRef.current.get(targetId);
        let serverGiveUpTask: Promise<{
          ok: boolean;
          deleted?: boolean;
          conflict?: boolean;
          revision?: number;
          existingDraft?: SavedInvestigationDraft | null;
          message?: string;
        }> | null = null;
        let firestoreGiveUpTask: Promise<FirestoreWriteResult> | null = null;
        if (result.draftConflict) {
          serverGiveUpTask = Promise.resolve({
            ok: false,
            conflict: true,
            revision: result.draftRevision,
            existingDraft: result.existingDraft ?? null,
            message: 'A newer draft version exists in cloud storage. Your local edits were preserved.',
          });
        } else if (result.draftPersisted && typeof result.draftRevision === 'number') {
          serverGiveUpTask = Promise.resolve({
            ok: true,
            revision: result.draftRevision,
          });
        } else if (token && challenge.savedToLibrary !== false) {
          serverGiveUpTask = saveChallengeDraftToServer(
            targetId,
            currentDraftState,
            token,
            undefined,
            undefined,
            expectedGiveUpRevision
          )
            .then((res) => ({
              ok: Boolean(res?.ok && res.status === 'written'),
              revision: res?.revision,
            }))
            .catch((err) => ({
              ok: false,
              deleted: isChallengeDeletedError(err),
              conflict: isDraftConflictError(err),
              revision: err instanceof DynamicChallengeApiError ? err.conflictRevision : undefined,
              existingDraft: err instanceof DynamicChallengeApiError ? (err.existingDraft ?? null) : null,
              message: err instanceof Error ? err.message : undefined,
            }));
        }
        if (user.emailVerified) {
          const cachedHydrationBefore = hydrationCacheRef.current.get(targetId);
          const updatedChallenge = {
            ...challenge,
            sessionId: expectedSessionId,
            ...(cachedHydrationBefore?.sealedScenario
              ? { sealedScenario: cachedHydrationBefore.sealedScenario }
              : {}),
            attemptsUsed: 0,
            maxAttempts: 3,
            attemptsRemaining: 0,
          };
          setRawLibrarySummaries((prev) =>
            prev
              ? prev.map((item) =>
                  item.challengeId === targetId
                    ? isReplayGiveUp
                      ? {
                          ...item,
                          hasInProgressReplayDraft: false,
                          lastPlayedAt: nowIso,
                        }
                      : {
                          ...item,
                          status: 'completed',
                          gaveUp: true,
                          solutionUnlocked: Boolean(result.solutionBreakdown),
                          hasInProgressReplayDraft: false,
                          lastPlayedAt: nowIso,
                          completedAt: item.completedAt ?? nowIso,
                        }
                    : item
                )
              : prev
          );
          const cachedHydration = hydrationCacheRef.current.get(targetId);
          if (cachedHydration) {
            hydrationCacheRef.current.set(targetId, {
              ...cachedHydration,
              completionProof: isReplayGiveUp
                ? cachedHydration.completionProof
                : result.completionProof ?? cachedHydration.completionProof,
              reviewResponse: {
                ...cachedHydration.reviewResponse,
                draftState: currentDraftState,
                ...(isReplayGiveUp
                  ? {}
                  : {
                      latestEvaluation: result,
                      solutionBreakdown:
                        result.solutionBreakdown ??
                        cachedHydration.reviewResponse.solutionBreakdown,
                    }),
              },
              clientSnapshot: {
                ...cachedHydration.clientSnapshot,
                draftState: currentDraftState,
                ...(isReplayGiveUp
                  ? {
                      lastPlayedAt: nowIso,
                    }
                  : {
                      status: 'completed',
                      gaveUp: true,
                      solutionUnlocked: Boolean(result.solutionBreakdown),
                      lastPlayedAt: nowIso,
                      completedAt: cachedHydration.clientSnapshot.completedAt ?? nowIso,
                      latestEvaluation: result,
                    }),
              },
            });
          }
          firestoreGiveUpTask = runTrackedFirestoreWriteDetailed(
            () =>
              isReplayGiveUp
                ? updateSavedChallengeDraftInFirestore(user, targetId, currentDraftState, {
                    expectedRevision: expectedGiveUpRevision,
                  })
                : saveChallengeToFirestore(user, {
                    challenge: updatedChallenge,
                    draftState: currentDraftState,
                    expectedDraftRevision: expectedGiveUpRevision,
                    latestEvaluation: result,
                    solutionBreakdown: result.solutionBreakdown ?? null,
                    completionProof: result.completionProof ?? null,
                  }),
            epochAtStart,
            scopeAtStart
          );
        }
        const capturedChallengeId = challenge.challengeId;
        const capturedSessionId = expectedSessionId;
        const capturedDraftUpdatedAt = currentDraftState.updatedAt;
        const requiresVerifiedFirestore = Boolean(user.emailVerified);
        void Promise.all([
          serverGiveUpTask ??
            Promise.resolve<{
              ok: boolean;
              deleted?: boolean;
              conflict?: boolean;
              revision?: number;
              existingDraft?: SavedInvestigationDraft | null;
              message?: string;
            }>({ ok: false }),
          firestoreGiveUpTask ?? Promise.resolve<FirestoreWriteResult>({ ok: false, status: 'skipped_invalid' }),
        ]).then(([serverRes, fsRes]) => {
          if (fsRes.status === 'deleted' || serverRes.deleted) {
            applyAuthoritativeDeletion(capturedChallengeId, scopeAtStart, {
              closeIfOpen: true,
              notice: 'This challenge was deleted on another device or tab.',
            });
            return;
          }
          if (fsRes.status === 'auth_changed' || authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) {
            return;
          }
          if (deletedIdsRef.current.has(capturedChallengeId)) {
            return;
          }
          const firestoreOk = Boolean(
            fsRes.ok && fsRes.status === 'written' && fsRes.draftPersisted !== false
          );
          if (firestoreOk) {
            recordDraftRevision(capturedChallengeId, fsRes.draftRevision);
          }
          if (serverRes.ok) {
            recordDraftRevision(capturedChallengeId, serverRes.revision);
          }
          const isConflict = fsRes.status === 'stale_conflict' || Boolean(serverRes.conflict);
          const isNotFound = fsRes.status === 'not_found';
          const cloudOk =
            !isConflict && !isNotFound && (requiresVerifiedFirestore ? firestoreOk : serverRes.ok);
          if (cloudOk && uidScopeRef.current === scopeAtStart) {
            const currentByChallenge = loadLocalDynamicDraft(scopeAtStart, capturedChallengeId);
            if (currentByChallenge && currentByChallenge.updatedAt === capturedDraftUpdatedAt) {
              clearLocalDynamicDraft(scopeAtStart, capturedChallengeId);
            }
            const currentBySession = loadLocalDynamicDraft(scopeAtStart, capturedSessionId);
            if (currentBySession && currentBySession.updatedAt === capturedDraftUpdatedAt) {
              clearLocalDynamicDraft(scopeAtStart, capturedSessionId);
            }
            if (isMountedRef.current && uidScopeRef.current === scopeAtStart) {
              setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
            }
          }
          if (
            isMountedRef.current &&
            !deletedIdsRef.current.has(capturedChallengeId) &&
            authEpochRef.current === epochAtStart &&
            uidScopeRef.current === scopeAtStart &&
            activeChallengeIdRef.current === capturedChallengeId
          ) {
            const nextState =
              isConflict || isNotFound
                ? 'failed'
                : resolveSaveProgressState({
                    requiresCloud: true,
                    localOk: giveUpLocalOk,
                    cloudOk,
                  });
            setDraftSyncState(nextState);
            const errorMsg = cloudOk
              ? null
              : isConflict
                ? fsRes.message || serverRes.message || 'A newer draft version exists. Local edits were preserved.'
                : isNotFound
                  ? fsRes.message || 'Saved challenge record was not found in cloud storage.'
                  : fsRes.status === 'metadata_only'
                    ? fsRes.message || 'Solution metadata updated, but draft changes were not persisted.'
                    : giveUpLocalOk
                      ? 'Solution revealed, but cloud save failed. Local copy preserved.'
                      : 'Unable to persist solution review state locally or to cloud.';
            setSaveError(errorMsg);
            if (cloudOk) {
              setDraftConflict((prev) => (prev?.challengeId === capturedChallengeId ? null : prev));
            } else if (isConflict && errorMsg) {
              const latestRevision = Math.max(
                fsRes.draftRevision ?? 0,
                serverRes.revision ?? 0,
                expectedGiveUpRevision ?? 0
              );
              setDraftConflict({
                challengeId: capturedChallengeId,
                latestRevision,
                cloudDraft: fsRes.existingDraft ?? serverRes.existingDraft ?? null,
                message: errorMsg,
              });
            }
          }
        });
      } else {
        clearLocalDynamicDraft(scopeAtStart, challenge.challengeId);
        clearLocalDynamicDraft(scopeAtStart, expectedSessionId);
        setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
      }

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result, scopeAtStart));
      }

      soundFX.hint();
      if (!user || !user.emailVerified) {
        void refreshLibrary();
      }
      scrollToEvaluation();
    } catch (err) {
      if (isStale()) return;
      if (isChallengeDeletedError(err) && challenge.challengeId) {
        pendingGiveUpKeyRef.current = null;
        applyAuthoritativeDeletion(challenge.challengeId, scopeAtStart, {
          closeIfOpen: true,
          notice: 'This challenge was deleted on another device or tab.',
        });
        return;
      }
      const keepKey =
        isTimeoutError(err) ||
        (err instanceof DynamicChallengeApiError && (err.status === 504 || err.status === 408));
      if (!keepKey) {
        pendingGiveUpKeyRef.current = null;
      }
      soundFX.error();
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to load the technical solution right now. Please try again.'
      );
    } finally {
      if (
        isMountedRef.current &&
        solutionOpIdRef.current === opId &&
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart
      ) {
        viewingSolutionRef.current = false;
        setViewingSolution(false);
      }
    }
  };

  const handleResumeFromLibrary = async (challengeId: string) => {
    soundFX.click();
    setLibraryError(null);
    setGenError(null);
    setSubmitError(null);
    setHintError(null);

    if (!user) {
      if (!isGuestSampleDynamicChallengeId(challengeId)) {
        setLibraryError(SIGN_UP_TO_UNLOCK_LABEL);
        onRequestSignIn();
        return;
      }
      const localRec = getGuestChallengeRecord(challengeId);
      if (!localRec) {
        setLibraryError('Sample challenge is currently unavailable.');
        return;
      }
      proactiveRecoveryAttemptedRef.current = null;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const mergedGuestDraft = pickNewerSavedInvestigationDraft(
        localRec.draftState,
        loadLocalDynamicDraft(null, challengeId)
      );
      const guestHasSelection = Boolean(
        localRec.challenge.investigationFields &&
          localRec.challenge.investigationFields.length > 0 &&
          localRec.challenge.investigationFields.every(
            (f) => f && Array.isArray(f.options) && f.options.length >= 2
          )
      );
      if (!guestHasSelection) {
        setLibraryError('This challenge is no longer available.');
        return;
      }
      const restoredGuestSelections =
        localRec.challenge.investigationFields && mergedGuestDraft?.selectedAnswers
          ? sanitizeSelectionAnswers(
              localRec.challenge.investigationFields,
              mergedGuestDraft.selectedAnswers
            )
          : {};
      const restoredGuestOptionOrder =
        mergedGuestDraft?.optionOrderByField &&
        typeof mergedGuestDraft.optionOrderByField === 'object'
          ? mergedGuestDraft.optionOrderByField
          : {};
      const resumedGuestAnswer = mergedGuestDraft?.answer ?? localRec.lastSubmittedAnswer ?? '';
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer:
          formatDynamicSelectionAnswerSummary(
            localRec.challenge.investigationFields ?? [],
            restoredGuestSelections
          ) || resumedGuestAnswer,
        answerFormat: 'selection',
        selectedAnswers: restoredGuestSelections,
        optionOrderByField: restoredGuestOptionOrder,
        notes: mergedGuestDraft?.notes ?? '',
        bookmarkedEvidenceIds: mergedGuestDraft?.bookmarkedEvidenceIds ?? [],
        markedLines: mergedGuestDraft?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: false,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setSaveButtonState('idle');
      setActiveView('workspace');
      return;
    }

    const opId = ++libraryActionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const isCurrentLibOp = () =>
      isMountedRef.current &&
      libraryActionOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;
    if (
      deletedIdsRef.current.has(challengeId) ||
      (scopeAtStart && loadLocalDeletedChallengeIds(scopeAtStart).includes(challengeId))
    ) {
      applyAuthoritativeDeletion(challengeId, scopeAtStart, {
        closeIfOpen: true,
        notice: 'This challenge has been permanently deleted.',
      });
      return;
    }
    setBusyChallengeId(challengeId);
    setBusyAction('resume');
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to resume saved challenges.');
      const [backendResumeResult, freshFirestoreResult] = await Promise.allSettled([
        resumeSavedChallenge(challengeId, token),
        user.emailVerified
          ? getSavedChallengeHydrationFromFirestore(user, challengeId)
          : Promise.resolve(null),
      ]);
      if (!isCurrentLibOp()) return;
      const freshHydration =
        freshFirestoreResult.status === 'fulfilled' ? freshFirestoreResult.value : null;
      if (freshHydration) {
        hydrationCacheRef.current.set(challengeId, freshHydration);
      }
      const firestoreHydration =
        freshHydration ?? hydrationCacheRef.current.get(challengeId) ?? null;

      let data: ResumeChallengeResponse;
      let backendSucceeded = false;
      if (backendResumeResult.status === 'fulfilled') {
        data = backendResumeResult.value;
        backendSucceeded = true;
      } else {
        const serverErr = backendResumeResult.reason;
        if (isChallengeDeletedError(serverErr)) {
          throw serverErr;
        }
        if (firestoreHydration?.sealedScenario) {
          try {
            data = await resumeSavedChallenge(challengeId, token, {
              sealedScenario: firestoreHydration.sealedScenario,
              completionProof: firestoreHydration.completionProof,
              clientSnapshot: firestoreHydration.clientSnapshot,
            });
            backendSucceeded = true;
            if (user.emailVerified && data.challenge.sealedScenario) {
              hydrationCacheRef.current.set(challengeId, {
                ...firestoreHydration,
                sealedScenario: data.challenge.sealedScenario,
              });
            }
          } catch (rehydrateErr) {
            if (
              isChallengeDeletedError(rehydrateErr) ||
              (rehydrateErr instanceof DynamicChallengeApiError &&
                (rehydrateErr.status === 403 || rehydrateErr.errorCode === 'already_completed'))
            ) {
              throw rehydrateErr;
            }
            data = {
              challenge: firestoreHydration.reviewResponse.challenge,
              draftState: firestoreHydration.reviewResponse.draftState,
              latestEvaluation: firestoreHydration.reviewResponse.latestEvaluation,
              lastSubmittedAnswer: firestoreHydration.reviewResponse.lastSubmittedAnswer,
              attemptHistory: firestoreHydration.reviewResponse.attemptHistory,
              entry: firestoreHydration.reviewResponse.entry,
            };
          }
        } else if (firestoreHydration) {
          data = {
            challenge: firestoreHydration.reviewResponse.challenge,
            draftState: firestoreHydration.reviewResponse.draftState,
            latestEvaluation: firestoreHydration.reviewResponse.latestEvaluation,
            lastSubmittedAnswer: firestoreHydration.reviewResponse.lastSubmittedAnswer,
            attemptHistory: firestoreHydration.reviewResponse.attemptHistory,
            entry: firestoreHydration.reviewResponse.entry,
          };
        } else {
          throw serverErr;
        }
      }
      if (!isCurrentLibOp()) return;
      proactiveRecoveryAttemptedRef.current = null;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;

      // Reconcile backend, client Firestore, and browser local storage as one inseparable (draft, revision) record.
      const reconciled = reconcileDynamicDrafts({
        backendDraft: backendSucceeded ? data.draftState : null,
        firestoreDraft: firestoreHydration?.reviewResponse.draftState ?? null,
        localEntry: loadLocalDynamicDraft(scopeAtStart, challengeId),
        mode: 'resume',
      });
      const reconciledDraft = reconciled.draft;
      setBoundDraftRevision(challengeId, reconciled.expectedRevision);

      // Only backfill Firestore from backend when backend actually holds the newer committed draft.
      // Never write an older backend draft over a newer Firestore revision, and never silently advance
      // the active workspace revision from a background backfill.
      if (user.emailVerified && backendSucceeded && reconciled.shouldSyncBackendToFirestore && !reconciled.conflict) {
        const syncExpectedRev = getValidDraftRevision(data.draftState) ?? undefined;
        void runTrackedFirestoreWriteDetailed(
          () =>
            saveChallengeToFirestore(user, {
              challenge: data.challenge,
              summary: data.entry,
              draftState: data.draftState,
              expectedDraftRevision: syncExpectedRev,
              latestEvaluation: data.latestEvaluation,
              lastSubmittedAnswer: data.lastSubmittedAnswer,
              attemptHistory: data.attemptHistory,
            }),
          epochAtStart,
          scopeAtStart
        ).then((res) => {
          if (
            res.ok &&
            res.status === 'written' &&
            res.draftPersisted !== false &&
            typeof res.draftRevision === 'number' &&
            isMountedRef.current &&
            authEpochRef.current === epochAtStart &&
            uidScopeRef.current === scopeAtStart &&
            activeChallengeIdRef.current === challengeId &&
            data.draftState &&
            areDraftContentsEqual(data.draftState, latestFlushStateRef.current.buildPayload())
          ) {
            recordDraftRevision(challengeId, res.draftRevision);
          }
        });
      }

      const resumedHasSelection = Boolean(
        data.challenge.investigationFields &&
          data.challenge.investigationFields.length > 0 &&
          data.challenge.investigationFields.every(
            (f) => f && Array.isArray(f.options) && f.options.length >= 2
          )
      );
      if (!resumedHasSelection) {
        throw new Error('This challenge is incompatible with selection-based grading.');
      }
      const restoredSignedInSelections =
        data.challenge.investigationFields && reconciledDraft?.selectedAnswers
          ? sanitizeSelectionAnswers(
              data.challenge.investigationFields,
              reconciledDraft.selectedAnswers
            )
          : {};
      const restoredSignedInOptionOrder =
        reconciledDraft?.optionOrderByField &&
        typeof reconciledDraft.optionOrderByField === 'object'
          ? reconciledDraft.optionOrderByField
          : {};
      const resumedAnswer =
        formatDynamicSelectionAnswerSummary(
          data.challenge.investigationFields ?? [],
          restoredSignedInSelections
        ) ||
        reconciledDraft?.answer ||
        data.lastSubmittedAnswer ||
        '';
      if (
        !reconciled.conflict &&
        reconciledDraft &&
        (reconciled.source === 'backend' || reconciled.source === 'firestore')
      ) {
        saveLocalDynamicDraftWithStatus(
          scopeAtStart,
          challengeId,
          {
            ...reconciledDraft,
            answer: resumedAnswer,
            selectedAnswers: restoredSignedInSelections,
            ...(reconciled.expectedRevision !== undefined
              ? { revision: reconciled.expectedRevision }
              : {}),
          },
          {
            isReplay: false,
            unsynced: false,
            baseRevision: reconciled.expectedRevision,
            force: true,
          }
        );
      }
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: resumedAnswer,
        answerFormat: 'selection',
        selectedAnswers: restoredSignedInSelections,
        optionOrderByField: restoredSignedInOptionOrder,
        notes: reconciledDraft?.notes ?? '',
        bookmarkedEvidenceIds: reconciledDraft?.bookmarkedEvidenceIds ?? [],
        markedLines: reconciledDraft?.markedLines ?? {},
        evaluation: data.latestEvaluation,
        isReviewMode: false,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      if (reconciled.conflict) {
        setDraftConflict({
          challengeId,
          latestRevision: reconciled.conflict.latestRevision,
          cloudDraft: reconciled.conflict.cloudDraft,
          message: reconciled.conflict.message,
        });
        setSaveError(reconciled.conflict.message);
        setDraftSyncState('failed');
        setSaveButtonState('failed');
      } else {
        setDraftConflict((prev) => (prev?.challengeId === challengeId ? null : prev));
        setSaveError(null);
        setDraftSyncState(reconciled.hasUnsyncedLocalEdits ? 'saved_local_pending_cloud' : 'idle');
        setSaveButtonState(reconciled.hasUnsyncedLocalEdits ? 'saved_local_pending_cloud' : 'idle');
      }
      setActiveView('workspace');
    } catch (err) {
      if (!isCurrentLibOp()) return;
      if (isChallengeDeletedError(err)) {
        applyAuthoritativeDeletion(challengeId, scopeAtStart, {
          notice: 'This challenge has been permanently deleted.',
        });
        return;
      }
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to resume saved challenge.');
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
      }
    }
  };

  const handleReplayFromLibrary = async (
    challengeId: string,
    options?: { preserveSavedReplayDraft?: boolean }
  ) => {
    soundFX.click();
    setLibraryError(null);
    setReplayError(null);
    setGenError(null);
    setSubmitError(null);
    setHintError(null);

    const opId = ++libraryActionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const isCurrentLibOp = () =>
      isMountedRef.current &&
      libraryActionOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;

    const preservedReplayDraft = options?.preserveSavedReplayDraft
      ? loadLocalDynamicDraft(scopeAtStart, challengeId)
      : null;

    if (!user) {
      if (!isGuestSampleDynamicChallengeId(challengeId)) {
        setLibraryError(SIGN_UP_TO_UNLOCK_LABEL);
        onRequestSignIn();
        return;
      }
      const localRec = getGuestChallengeRecord(challengeId);
      if (!localRec) {
        setLibraryError('Sample challenge is currently unavailable.');
        return;
      }
      setBusyChallengeId(challengeId);
      setBusyAction('replay');
      setReplayingActive(true);
      try {
        const provisionedSample = await provisionGuestSampleSession({
          ...(options?.preserveSavedReplayDraft
            ? {
                sessionId: localRec.challenge.sessionId,
                replay: true,
                hintsRevealed: localRec.hintsRevealed,
              }
            : { replay: true }),
        });
        const data = { challenge: provisionedSample };
        if (!isCurrentLibOp()) return;
        const replayHasSelection = Boolean(
          data.challenge.investigationFields &&
            data.challenge.investigationFields.length > 0 &&
            data.challenge.investigationFields.every(
              (f) => f && Array.isArray(f.options) && f.options.length >= 2
            )
        );
        if (!replayHasSelection) {
          throw new Error('This challenge is incompatible with selection-based grading.');
        }
        const persistedGuestDraft = localRec.draftState ?? null;
        const preservedOrder =
          persistedGuestDraft?.optionOrderByField &&
          typeof persistedGuestDraft.optionOrderByField === 'object'
            ? persistedGuestDraft.optionOrderByField
            : {};
        if (!options?.preserveSavedReplayDraft) {
          const clearedAt = new Date().toISOString();
          const clearedDraft: SavedInvestigationDraft = {
            answer: '',
            answerFormat: 'selection',
            selectedAnswers: {},
            ...(Object.keys(preservedOrder).length > 0
              ? { optionOrderByField: preservedOrder }
              : {}),
            notes: '',
            bookmarkedEvidenceIds: [],
            markedLines: {},
            completed: false,
            updatedAt: clearedAt,
          };
          clearLocalDynamicDraft(null, challengeId);
          clearLocalDynamicDraft(null, localRec.challenge.sessionId);
          clearLocalDynamicDraft(null, data.challenge.sessionId);
          updateGuestChallengeDraft(localRec.challengeId, clearedDraft);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(null));
        }
        const localReplayCandidate =
          preservedReplayDraft?.draft.completed !== true ? preservedReplayDraft : null;
        const unfinishedGuestDraft =
          options?.preserveSavedReplayDraft &&
          persistedGuestDraft &&
          persistedGuestDraft.completed !== true
            ? persistedGuestDraft
            : null;
        const replayDraft = options?.preserveSavedReplayDraft
          ? pickNewerSavedInvestigationDraft(unfinishedGuestDraft, localReplayCandidate)
          : null;
        const replaySelections =
          data.challenge.investigationFields && replayDraft?.selectedAnswers
            ? sanitizeSelectionAnswers(data.challenge.investigationFields, replayDraft.selectedAnswers)
            : {};
        const replayOptionOrder =
          replayDraft?.optionOrderByField && typeof replayDraft.optionOrderByField === 'object'
            ? replayDraft.optionOrderByField
            : preservedOrder;
        hydratedLocalDraftKeyRef.current = null;
        persistedInitialOrderKeyRef.current = null;
        pendingSubmitKeyRef.current = null;
        pendingHintKeyRef.current = null;
        pendingGiveUpKeyRef.current = null;
        activeSessionIdRef.current = data.challenge.sessionId;
        setConfirmViewSolution(false);
        const guestBestPct = resolveSavedBestScorePercent({
          bestScorePercent: localRec.bestScorePercent,
          bestScore: localRec.bestScore,
          maxScore: localRec.challenge.maxScore ?? 1000,
          latestEvaluation: localRec.latestEvaluation,
          attemptHistory: localRec.attemptHistory,
        });
        if (guestBestPct > 0) {
          setSessionBestPercentByKey((prev) => ({
            ...prev,
            [localRec.challengeId]: Math.max(prev[localRec.challengeId] ?? 0, guestBestPct),
            [data.challenge.sessionId]: Math.max(prev[data.challenge.sessionId] ?? 0, guestBestPct),
          }));
        }
        setActiveDraft((prev) => ({
          ...prev,
          difficulty: data.challenge.difficulty,
          challenge: {
            ...data.challenge,
            challengeId: data.challenge.challengeId ?? localRec.challengeId,
          },
          answer: formatDynamicSelectionAnswerSummary(
            data.challenge.investigationFields ?? [],
            replaySelections
          ),
          answerFormat: 'selection',
          selectedAnswers: replaySelections,
          optionOrderByField: replayOptionOrder,
          notes: replayDraft?.notes ?? '',
          bookmarkedEvidenceIds: replayDraft?.bookmarkedEvidenceIds ?? [],
          markedLines: replayDraft?.markedLines ?? {},
          evaluation: null,
          isReviewMode: false,
          reviewEntry: null,
          attemptHistory: [],
        }));
        setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
        setEvidenceView('evidence');
        setDraftSyncState('idle');
        setSaveButtonState('idle');
        setActiveView('workspace');
        if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } catch (err) {
        if (!isCurrentLibOp()) return;
        soundFX.error();
        const message =
          err instanceof Error ? err.message : 'Unable to replay this temporary browser challenge.';
        setLibraryError(message);
        setReplayError(message);
      } finally {
        if (isCurrentLibOp()) {
          setBusyChallengeId(null);
          setBusyAction(null);
          setReplayingActive(false);
        }
      }
      return;
    }

    if (
      deletedIdsRef.current.has(challengeId) ||
      (scopeAtStart && loadLocalDeletedChallengeIds(scopeAtStart).includes(challengeId))
    ) {
      applyAuthoritativeDeletion(challengeId, scopeAtStart, {
        closeIfOpen: true,
        notice: 'This challenge has been permanently deleted.',
      });
      return;
    }

    setBusyChallengeId(challengeId);
    setBusyAction('replay');
    setReplayingActive(true);
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to replay saved challenges.');
      const [backendReplayResult, freshFirestoreResult] = await Promise.allSettled([
        replaySavedChallenge(challengeId, token),
        user.emailVerified
          ? getSavedChallengeHydrationFromFirestore(user, challengeId)
          : Promise.resolve(null),
      ]);
      if (!isCurrentLibOp()) return;
      const freshHydration =
        freshFirestoreResult.status === 'fulfilled' ? freshFirestoreResult.value : null;
      if (freshHydration) {
        hydrationCacheRef.current.set(challengeId, freshHydration);
      }
      const cachedHydrationEntry =
        freshHydration ?? hydrationCacheRef.current.get(challengeId) ?? null;

      let data: ReplayChallengeResponse;
      if (backendReplayResult.status === 'fulfilled') {
        data = backendReplayResult.value;
      } else {
        const serverErr = backendReplayResult.reason;
        if (isChallengeDeletedError(serverErr)) {
          throw serverErr;
        }
        if (cachedHydrationEntry?.sealedScenario) {
          data = await replaySavedChallenge(challengeId, token, {
            sealedScenario: cachedHydrationEntry.sealedScenario,
            clientSnapshot: cachedHydrationEntry.clientSnapshot,
          });
        } else {
          throw serverErr;
        }
      }
      if (!isCurrentLibOp()) return;
      const replayHasSelection = Boolean(
        data.challenge.investigationFields &&
          data.challenge.investigationFields.length > 0 &&
          data.challenge.investigationFields.every(
            (f) => f && Array.isArray(f.options) && f.options.length >= 2
          )
      );
      if (!replayHasSelection) {
        throw new Error('This challenge is incompatible with selection-based grading.');
      }

      const firestoreDraftForReplay = cachedHydrationEntry?.reviewResponse.draftState ?? null;
      const reconciledReplay = options?.preserveSavedReplayDraft
        ? reconcileDynamicDrafts({
            backendDraft: data.draftState,
            firestoreDraft: firestoreDraftForReplay,
            localEntry: preservedReplayDraft,
            mode: 'resume_replay',
          })
        : null;
      const committedForReset = selectNewestCommittedDraft(data.draftState, firestoreDraftForReplay);
      const existingSingleDraft = reconciledReplay?.draft ?? committedForReset.draft;
      const replayBaseRevision = reconciledReplay
        ? reconciledReplay.expectedRevision
        : committedForReset.revision;
      setBoundDraftRevision(challengeId, replayBaseRevision);

      if (reconciledReplay?.staleLocalReplayInvalidated) {
        clearLocalDynamicDraft(scopeAtStart, challengeId);
        clearLocalDynamicDraft(scopeAtStart, data.challenge.sessionId);
        setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
        setRawLibrarySummaries((prev) => {
          if (!prev) return prev;
          const next = prev.map((item) =>
            item.challengeId === challengeId
              ? {
                  ...item,
                  hasInProgressReplayDraft: false,
                  draftRevision: reconciledReplay.committedCloudRevision ?? item.draftRevision ?? null,
                  draftCompleted: true,
                }
              : item
          );
          setLibraryData(filterAndPaginateSavedSummaries(next, libraryQueryRef.current));
          return next;
        });
      }

      const preservedOrder =
        existingSingleDraft?.optionOrderByField &&
        typeof existingSingleDraft.optionOrderByField === 'object'
          ? existingSingleDraft.optionOrderByField
          : {};
      if (!options?.preserveSavedReplayDraft) {
        const clearedAt = new Date().toISOString();
        const clearedDraft: SavedInvestigationDraft = {
          answer: '',
          answerFormat: 'selection',
          selectedAnswers: {},
          ...(Object.keys(preservedOrder).length > 0
            ? { optionOrderByField: preservedOrder }
            : {}),
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          completed: false,
          ...(replayBaseRevision !== undefined ? { revision: replayBaseRevision } : {}),
          updatedAt: clearedAt,
        };
        clearLocalDynamicDraft(scopeAtStart, challengeId);
        clearLocalDynamicDraft(scopeAtStart, data.challenge.sessionId);
        setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
        if (cachedHydrationEntry) {
          hydrationCacheRef.current.set(challengeId, {
            ...cachedHydrationEntry,
            reviewResponse: {
              ...cachedHydrationEntry.reviewResponse,
              draftState: clearedDraft,
            },
            clientSnapshot: {
              ...cachedHydrationEntry.clientSnapshot,
              draftState: clearedDraft,
            },
          });
        }
        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === challengeId
                  ? {
                      ...item,
                      hasDraft: false,
                      hasInProgressReplayDraft: false,
                      lastPlayedAt: clearedAt,
                    }
                  : item
              )
            : prev
        );
        const replayResetSeq = ++draftSaveSeqRef.current;
        const replayServerTask = saveChallengeDraftToServer(
          challengeId,
          clearedDraft,
          token,
          undefined,
          undefined,
          replayBaseRevision
        )
          .then((res) => ({
            ok: Boolean(res?.ok && res.status === 'written'),
            deleted: false,
            conflict: false,
            revision: res?.revision,
            existingDraft: null as SavedInvestigationDraft | null,
            error: res?.ok && res.status === 'written' ? null : 'Unable to save replay reset to server.',
          }))
          .catch((err) => ({
            ok: false,
            deleted: isChallengeDeletedError(err),
            conflict: isDraftConflictError(err),
            revision: err instanceof DynamicChallengeApiError ? err.conflictRevision : undefined,
            existingDraft:
              err instanceof DynamicChallengeApiError ? (err.existingDraft ?? null) : null,
            error: err instanceof Error ? err.message : 'Unable to save replay reset to server.',
          }));
        const replayFirestoreTask = user.emailVerified
          ? runTrackedFirestoreWriteDetailed(
              () =>
                updateSavedChallengeDraftInFirestore(user, challengeId, clearedDraft, {
                  expectedRevision: replayBaseRevision,
                }),
              epochAtStart,
              scopeAtStart
            ).then((res) => ({
              ok: Boolean(res.ok && res.status === 'written' && res.draftPersisted !== false),
              status: res.status,
              revision: res.draftRevision,
              existingDraft: res.existingDraft ?? null,
              error:
                res.ok && res.status === 'written' && res.draftPersisted !== false
                  ? null
                  : res.message || 'Cloud sync failed while resetting replay draft.',
            }))
          : Promise.resolve({
              ok: false,
              status: 'skipped_invalid' as FirestoreWriteStatus,
              revision: undefined as number | undefined,
              existingDraft: null as SavedInvestigationDraft | null,
              error: null as string | null,
            });
        void Promise.all([replayServerTask, replayFirestoreTask]).then(([serverRes, fsRes]) => {
          if (fsRes.status === 'deleted' || serverRes.deleted) {
            applyAuthoritativeDeletion(challengeId, scopeAtStart, {
              closeIfOpen: true,
              notice: 'This challenge was deleted on another device or tab.',
            });
            return;
          }
          if (fsRes.status === 'auth_changed') {
            return;
          }
          if (
            !isCurrentLibOp() ||
            deletedIdsRef.current.has(challengeId) ||
            draftSaveSeqRef.current !== replayResetSeq ||
            activeChallengeIdRef.current !== challengeId
          ) {
            return;
          }
          if (fsRes.ok) {
            recordDraftRevision(challengeId, fsRes.revision);
          }
          if (serverRes.ok) {
            recordDraftRevision(challengeId, serverRes.revision);
          }
          const isConflict = fsRes.status === 'stale_conflict' || serverRes.conflict;
          const isNotFound = fsRes.status === 'not_found';
          const cloudOk = !isConflict && !isNotFound && (user.emailVerified ? fsRes.ok : serverRes.ok);
          const nextState =
            isConflict || isNotFound
              ? 'failed'
              : resolveSaveProgressState({
                  requiresCloud: true,
                  localOk: true,
                  cloudOk,
                });
          setDraftSyncState(nextState);
          const errorMsg =
            nextState === 'saved'
              ? null
              : fsRes.error || serverRes.error || 'Unable to sync replay reset to cloud.';
          setSaveError(errorMsg);
          if (nextState === 'saved') {
            setDraftConflict((prev) => (prev?.challengeId === challengeId ? null : prev));
          } else if (isConflict && errorMsg) {
            const latestRevision = Math.max(
              fsRes.revision ?? 0,
              serverRes.revision ?? 0,
              replayBaseRevision ?? 0
            );
            setDraftConflict({
              challengeId,
              latestRevision,
              cloudDraft: fsRes.existingDraft ?? serverRes.existingDraft ?? null,
              message: errorMsg,
            });
          }
        });
      }
      const replayDraft = reconciledReplay ? reconciledReplay.draft : null;
      const replaySelections =
        data.challenge.investigationFields && replayDraft?.selectedAnswers
          ? sanitizeSelectionAnswers(data.challenge.investigationFields, replayDraft.selectedAnswers)
          : {};
      const replayOptionOrder =
        replayDraft?.optionOrderByField && typeof replayDraft.optionOrderByField === 'object'
          ? replayDraft.optionOrderByField
          : preservedOrder;
      const replayAnswer =
        formatDynamicSelectionAnswerSummary(
          data.challenge.investigationFields ?? [],
          replaySelections
        ) ||
        replayDraft?.answer ||
        '';
      if (
        reconciledReplay &&
        !reconciledReplay.conflict &&
        replayDraft &&
        (reconciledReplay.source === 'backend' || reconciledReplay.source === 'firestore')
      ) {
        saveLocalDynamicDraftWithStatus(
          scopeAtStart,
          challengeId,
          {
            ...replayDraft,
            answer: replayAnswer,
            selectedAnswers: replaySelections,
            ...(reconciledReplay.expectedRevision !== undefined
              ? { revision: reconciledReplay.expectedRevision }
              : {}),
          },
          {
            isReplay: true,
            unsynced: false,
            baseRevision: reconciledReplay.expectedRevision,
            force: true,
          }
        );
      }
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      activeSessionIdRef.current = data.challenge.sessionId;
      setConfirmViewSolution(false);
      if (user.emailVerified) {
        void runTrackedFirestoreWrite(
          () => recordSavedChallengeReplayInFirestore(user, challengeId, data.entry.replayCount),
          epochAtStart,
          scopeAtStart
        );
      }
      const existingSummaryBest = rawLibrarySummaries?.find(
        (item) => item.challengeId === challengeId
      );
      const cachedReplayHydration = hydrationCacheRef.current.get(challengeId)?.clientSnapshot;
      const mergedReplayBestScore = Math.max(
        data.entry.bestScore ?? 0,
        existingSummaryBest?.bestScore ?? 0,
        cachedReplayHydration?.bestScore ?? 0
      );
      const mergedReplayBestPercent = Math.max(
        resolveSavedBestScorePercent(data.entry),
        existingSummaryBest ? resolveSavedBestScorePercent(existingSummaryBest) : 0,
        cachedReplayHydration
          ? resolveSavedBestScorePercent({
              bestScorePercent: cachedReplayHydration.bestScorePercent,
              bestScore: cachedReplayHydration.bestScore,
              maxScore: data.challenge.maxScore ?? 1000,
              latestEvaluation: cachedReplayHydration.latestEvaluation,
              attemptHistory: cachedReplayHydration.attemptHistory,
            })
          : 0,
        sessionBestPercentByKey[challengeId] ?? 0
      );
      if (mergedReplayBestPercent > 0) {
        setSessionBestPercentByKey((prev) => ({
          ...prev,
          [challengeId]: Math.max(prev[challengeId] ?? 0, mergedReplayBestPercent),
          [data.challenge.sessionId]: Math.max(
            prev[data.challenge.sessionId] ?? 0,
            mergedReplayBestPercent
          ),
        }));
      }
      setRawLibrarySummaries((prev) =>
        prev
          ? prev.map((item) =>
              item.challengeId === challengeId
                ? {
                    ...item,
                    bestScore: Math.max(item.bestScore, mergedReplayBestScore),
                    bestScorePercent: Math.max(item.bestScorePercent, mergedReplayBestPercent),
                    replayCount: Math.max(item.replayCount, data.entry.replayCount),
                    lastPlayedAt: data.entry.lastPlayedAt,
                  }
                : item
            )
          : prev
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: replayAnswer,
        answerFormat: 'selection',
        selectedAnswers: replaySelections,
        optionOrderByField: replayOptionOrder,
        notes: replayDraft?.notes ?? '',
        bookmarkedEvidenceIds: replayDraft?.bookmarkedEvidenceIds ?? [],
        markedLines: replayDraft?.markedLines ?? {},
        evaluation: null,
        isReviewMode: false,
        reviewEntry: {
          ...data.entry,
          bestScore: mergedReplayBestScore,
          bestScorePercent: mergedReplayBestPercent,
        },
        attemptHistory: [],
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      if (reconciledReplay?.conflict) {
        setDraftConflict({
          challengeId,
          latestRevision: reconciledReplay.conflict.latestRevision,
          cloudDraft: reconciledReplay.conflict.cloudDraft,
          message: reconciledReplay.conflict.message,
        });
        setSaveError(reconciledReplay.conflict.message);
        setDraftSyncState('failed');
        setSaveButtonState('failed');
      } else {
        setDraftConflict((prev) => (prev?.challengeId === challengeId ? null : prev));
        setSaveError(null);
        setDraftSyncState(
          reconciledReplay?.hasUnsyncedLocalEdits ? 'saved_local_pending_cloud' : 'idle'
        );
        setSaveButtonState(
          reconciledReplay?.hasUnsyncedLocalEdits ? 'saved_local_pending_cloud' : 'idle'
        );
      }
      setActiveView('workspace');
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      if (!isCurrentLibOp()) return;
      if (isChallengeDeletedError(err)) {
        applyAuthoritativeDeletion(challengeId, scopeAtStart, {
          notice: 'This challenge has been permanently deleted.',
        });
        return;
      }
      soundFX.error();
      const message = err instanceof Error ? err.message : 'Unable to replay saved challenge.';
      setLibraryError(message);
      setReplayError(message);
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
        setReplayingActive(false);
      }
    }
  };

  const handleReplayActiveChallenge = async () => {
    if (!challenge || replayingActive) return;

    // Prefer library replay for signed-in saved challenges (supports Firestore rehydration & tracks replayCount)
    if (user && challenge.challengeId && challenge.savedToLibrary !== false) {
      await handleReplayFromLibrary(challenge.challengeId);
      return;
    }

    soundFX.click();
    setReplayError(null);
    setSubmitError(null);
    setHintError(null);
    setGenError(null);

    const isGuestSampleActive = !user && isGuestSampleDynamicChallengeId(challenge.challengeId);
    const targetSessionId = isLiveServerSessionId(challenge.sessionId, challenge.challengeId)
      ? challenge.sessionId
      : activeSessionIdRef.current;
    if (!isGuestSampleActive && (!targetSessionId || !isValidDynamicSessionId(targetSessionId))) {
      soundFX.error();
      setReplayError(
        'This challenge session has expired. Start a new challenge or replay from your Challenge Library.'
      );
      return;
    }

    const opId = ++libraryActionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const isCurrentReplayOp = () =>
      isMountedRef.current &&
      libraryActionOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;

    setReplayingActive(true);
    try {
      const token = user ? await getFreshToken() : null;
      if (!isCurrentReplayOp()) return;
      const data = isGuestSampleActive
        ? {
            challenge: await provisionGuestSampleSession({
              replay: true,
            }),
          }
        : await replayDynamicSession(targetSessionId!, token);
      if (!isCurrentReplayOp()) return;
      if (
        'draftState' in data &&
        data.draftState?.revision !== undefined &&
        (data.challenge.challengeId || challenge.challengeId)
      ) {
        recordDraftRevision(
          data.challenge.challengeId ?? challenge.challengeId,
          data.draftState.revision
        );
      }
      clearLocalDynamicDraft(scopeAtStart, challenge.challengeId);
      if (targetSessionId) {
        clearLocalDynamicDraft(scopeAtStart, targetSessionId);
      }
      clearLocalDynamicDraft(scopeAtStart, data.challenge.sessionId);
      setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      activeSessionIdRef.current = data.challenge.sessionId;
      setConfirmViewSolution(false);
      if (activeBestScorePercent > 0) {
        setSessionBestPercentByKey((prev) => {
          const next = { ...prev };
          next[data.challenge.sessionId] = Math.max(
            next[data.challenge.sessionId] ?? 0,
            activeBestScorePercent
          );
          if (data.challenge.challengeId) {
            next[data.challenge.challengeId] = Math.max(
              next[data.challenge.challengeId] ?? 0,
              activeBestScorePercent
            );
          }
          return next;
        });
      }
      const activeReplayHasSelection = Boolean(
        data.challenge.investigationFields &&
          data.challenge.investigationFields.length > 0 &&
          data.challenge.investigationFields.every(
            (f) => f && Array.isArray(f.options) && f.options.length >= 2
          )
      );
      if (!activeReplayHasSelection) {
        throw new Error('This challenge is incompatible with selection-based grading.');
      }
      const activePreservedOrder =
        effectiveOptionOrderByField && typeof effectiveOptionOrderByField === 'object'
          ? effectiveOptionOrderByField
          : {};
      if (!scopeAtStart && (challenge.challengeId || challenge.sessionId)) {
        const guestKey = challenge.challengeId || challenge.sessionId;
        updateGuestChallengeDraft(guestKey, {
          answer: '',
          answerFormat: 'selection',
          selectedAnswers: {},
          ...(Object.keys(activePreservedOrder).length > 0
            ? { optionOrderByField: activePreservedOrder }
            : {}),
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          completed: false,
          updatedAt: new Date().toISOString(),
        });
      }
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: {
          ...data.challenge,
          challengeId: data.challenge.challengeId ?? challenge.challengeId,
        },
        answer: '',
        answerFormat: 'selection',
        selectedAnswers: {},
        optionOrderByField: activePreservedOrder,
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        evaluation: null,
        isReviewMode: false,
        reviewEntry: null,
        attemptHistory: [],
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setDraftSyncState('idle');
      setSaveButtonState('idle');
      setActiveView('workspace');
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      if (!isCurrentReplayOp()) return;
      if (isChallengeDeletedError(err) && challenge.challengeId) {
        applyAuthoritativeDeletion(challenge.challengeId, scopeAtStart, {
          closeIfOpen: true,
          notice: 'This challenge has been permanently deleted.',
        });
        return;
      }
      soundFX.error();
      setReplayError(
        err instanceof Error ? err.message : 'Unable to start challenge replay. Please try again.'
      );
    } finally {
      if (isCurrentReplayOp()) {
        setReplayingActive(false);
      }
    }
  };

  const handleReviewFromLibrary = async (challengeId: string) => {
    soundFX.click();
    setLibraryError(null);
    setGenError(null);
    setSubmitError(null);
    setHintError(null);

    if (!user) {
      if (!isGuestSampleDynamicChallengeId(challengeId)) {
        setLibraryError(SIGN_UP_TO_UNLOCK_LABEL);
        onRequestSignIn();
        return;
      }
      const localRec = getGuestChallengeRecord(challengeId);
      if (!localRec) {
        setLibraryError('Sample challenge is currently unavailable.');
        return;
      }
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const mergedGuestReviewedDraft = pickNewerSavedInvestigationDraft(
        localRec.draftState,
        loadLocalDynamicDraft(null, challengeId)
      );
      const reviewedGuestHasSelection = Boolean(
        localRec.challenge.investigationFields &&
          localRec.challenge.investigationFields.length > 0 &&
          localRec.challenge.investigationFields.every(
            (f) => f && Array.isArray(f.options) && f.options.length >= 2
          )
      );
      if (!reviewedGuestHasSelection) {
        setLibraryError('This challenge is no longer available.');
        return;
      }
      const reviewedGuestSelections =
        localRec.challenge.investigationFields && mergedGuestReviewedDraft?.selectedAnswers
          ? sanitizeSelectionAnswers(
              localRec.challenge.investigationFields,
              mergedGuestReviewedDraft.selectedAnswers
            )
          : {};
      const reviewedGuestOptionOrder =
        mergedGuestReviewedDraft?.optionOrderByField &&
        typeof mergedGuestReviewedDraft.optionOrderByField === 'object'
          ? mergedGuestReviewedDraft.optionOrderByField
          : {};
      const reviewedGuestAnswer =
        mergedGuestReviewedDraft?.answer ?? localRec.lastSubmittedAnswer ?? '';
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer:
          formatDynamicSelectionAnswerSummary(
            localRec.challenge.investigationFields ?? [],
            reviewedGuestSelections
          ) || reviewedGuestAnswer,
        answerFormat: 'selection',
        selectedAnswers: reviewedGuestSelections,
        optionOrderByField: reviewedGuestOptionOrder,
        notes: mergedGuestReviewedDraft?.notes ?? '',
        bookmarkedEvidenceIds: mergedGuestReviewedDraft?.bookmarkedEvidenceIds ?? [],
        markedLines: mergedGuestReviewedDraft?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: true,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setActiveView('workspace');
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }
      return;
    }

    const opId = ++libraryActionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const isCurrentLibOp = () =>
      isMountedRef.current &&
      libraryActionOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;
    if (
      deletedIdsRef.current.has(challengeId) ||
      (scopeAtStart && loadLocalDeletedChallengeIds(scopeAtStart).includes(challengeId))
    ) {
      applyAuthoritativeDeletion(challengeId, scopeAtStart, {
        closeIfOpen: true,
        notice: 'This challenge has been permanently deleted.',
      });
      return;
    }
    setBusyChallengeId(challengeId);
    setBusyAction('review');
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to review saved challenges.');
      const [backendReviewResult, freshFirestoreResult] = await Promise.allSettled([
        reviewSavedChallenge(challengeId, token),
        user.emailVerified
          ? getSavedChallengeHydrationFromFirestore(user, challengeId)
          : Promise.resolve(null),
      ]);
      if (!isCurrentLibOp()) return;
      const freshHydration =
        freshFirestoreResult.status === 'fulfilled' ? freshFirestoreResult.value : null;
      if (freshHydration) {
        hydrationCacheRef.current.set(challengeId, freshHydration);
      }
      const firestoreHydration =
        freshHydration ?? hydrationCacheRef.current.get(challengeId) ?? null;

      let data: ReviewChallengeResponse;
      let backendSucceeded = false;
      if (backendReviewResult.status === 'fulfilled') {
        data = backendReviewResult.value;
        backendSucceeded = true;
      } else {
        const serverErr = backendReviewResult.reason;
        if (isChallengeDeletedError(serverErr)) {
          throw serverErr;
        }
        if (firestoreHydration?.sealedScenario) {
          try {
            data = await reviewSavedChallenge(challengeId, token, {
              sealedScenario: firestoreHydration.sealedScenario,
              completionProof: firestoreHydration.completionProof,
              clientSnapshot: firestoreHydration.clientSnapshot,
            });
            backendSucceeded = true;
          } catch (rehydrateErr) {
            if (isChallengeDeletedError(rehydrateErr)) {
              throw rehydrateErr;
            }
            data = firestoreHydration.reviewResponse;
          }
        } else if (firestoreHydration) {
          data = firestoreHydration.reviewResponse;
        } else {
          throw serverErr;
        }
      }
      if (!isCurrentLibOp()) return;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const evaluationWithSolution: DynamicChallengeEvaluation | null = data.latestEvaluation
        ? {
            ...data.latestEvaluation,
            completed: true,
            canRetry: false,
            solutionBreakdown:
              data.latestEvaluation.solutionBreakdown ?? data.solutionBreakdown,
            ...(data.completionProof ? { completionProof: data.completionProof } : {}),
          }
        : data.solutionBreakdown
        ? {
            sessionId: data.challenge.sessionId,
            resultStatus: data.entry.solved ? 'correct' : 'incorrect',
            correct: data.entry.solved,
            scorePercent: data.entry.bestScorePercent,
            score: data.entry.bestScore,
            pointsAwarded: 0,
            maxScore: data.entry.maxScore,
            hintsUsed: data.entry.hintsRevealed,
            hintPenalty: data.entry.hintsRevealed * 75,
            feedback: 'Saved investigation review loaded from your library.',
            keyPointsCovered: [],
            keyPointsMissed: [],
            attemptsUsed: 0,
            maxAttempts: 3,
            attemptsRemaining: 0,
            canRetry: false,
            completed: true,
            gaveUp: data.entry.gaveUp,
            solutionBreakdown: data.solutionBreakdown,
            alreadySubmitted: true,
            ...(data.completionProof ? { completionProof: data.completionProof } : {}),
          }
        : null;

      // Reconcile backend, client Firestore, and local storage as one inseparable (draft, revision) record.
      const localEntryForReview = loadLocalDynamicDraft(scopeAtStart, challengeId);
      const reconciledReview = reconcileDynamicDrafts({
        backendDraft: backendSucceeded ? data.draftState : null,
        firestoreDraft: firestoreHydration?.reviewResponse.draftState ?? null,
        localEntry: localEntryForReview,
        mode: 'review',
      });
      const mergedReviewedDraft = reconciledReview.draft;
      setBoundDraftRevision(challengeId, reconciledReview.expectedRevision);
      if (localEntryForReview?.isReplay) {
        const reviewReplayValidity = evaluateLocalReplayDraftValidity({
          localEntry: localEntryForReview,
          cloudDraft: reconciledReview.committedCloudDraft,
          cloudSummary: data.entry,
        });
        if (reviewReplayValidity.shouldClearLocal) {
          clearLocalDynamicDraft(scopeAtStart, challengeId);
          setReplayDraftIds(listLocalDynamicReplayDraftIds(scopeAtStart));
          setRawLibrarySummaries((prev) => {
            if (!prev) return prev;
            const next = prev.map((item) =>
              item.challengeId === challengeId
                ? {
                    ...item,
                    hasInProgressReplayDraft: false,
                    draftRevision:
                      reconciledReview.committedCloudRevision ?? item.draftRevision ?? null,
                    draftCompleted: true,
                  }
                : item
            );
            setLibraryData(filterAndPaginateSavedSummaries(next, libraryQueryRef.current));
            return next;
          });
        }
      }

      // Only backfill Firestore from backend when backend actually holds the newer committed draft.
      if (user.emailVerified && backendSucceeded && reconciledReview.shouldSyncBackendToFirestore) {
        const reviewExpectedRev = getValidDraftRevision(data.draftState) ?? undefined;
        void runTrackedFirestoreWriteDetailed(
          () =>
            saveChallengeToFirestore(user, {
              challenge: data.challenge,
              summary: data.entry,
              draftState: data.draftState,
              expectedDraftRevision: reviewExpectedRev,
              latestEvaluation: data.latestEvaluation,
              lastSubmittedAnswer: data.lastSubmittedAnswer,
              solutionBreakdown: data.solutionBreakdown,
              attemptHistory: data.attemptHistory,
              completionProof: data.completionProof ?? null,
            }),
          epochAtStart,
          scopeAtStart
        );
      }

      const reviewedHasSelection = isSelectionBasedPublicChallenge(data.challenge);
      if (!reviewedHasSelection) {
        deletedIdsRef.current.add(challengeId);
        hydrationCacheRef.current.delete(challengeId);
        purgeLegacyLocalDynamicState(scopeAtStart, [challengeId]);
        setRawLibrarySummaries((prev) => {
          if (!prev) return prev;
          const next = prev.filter((item) => item.challengeId !== challengeId);
          setLibraryData(filterAndPaginateSavedSummaries(next, libraryQueryRef.current));
          return next;
        });
        setActiveView('library');
        return;
      }
      const reviewedSelections =
        data.challenge.investigationFields && mergedReviewedDraft?.selectedAnswers
          ? sanitizeSelectionAnswers(
              data.challenge.investigationFields,
              mergedReviewedDraft.selectedAnswers
            )
          : {};
      const reviewedOptionOrder =
        mergedReviewedDraft?.optionOrderByField &&
        typeof mergedReviewedDraft.optionOrderByField === 'object'
          ? mergedReviewedDraft.optionOrderByField
          : {};
      const reviewedAnswer = mergedReviewedDraft?.answer ?? data.lastSubmittedAnswer ?? '';
      hydratedLocalDraftKeyRef.current = null;
      persistedInitialOrderKeyRef.current = null;
      setDraftConflict((prev) => (prev?.challengeId === challengeId ? null : prev));
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer:
          formatDynamicSelectionAnswerSummary(
            data.challenge.investigationFields ?? [],
            reviewedSelections
          ) || reviewedAnswer,
        answerFormat: 'selection',
        selectedAnswers: reviewedSelections,
        optionOrderByField: reviewedOptionOrder,
        notes: mergedReviewedDraft?.notes ?? '',
        bookmarkedEvidenceIds: mergedReviewedDraft?.bookmarkedEvidenceIds ?? [],
        markedLines: mergedReviewedDraft?.markedLines ?? {},
        evaluation: evaluationWithSolution,
        isReviewMode: true,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setActiveView('workspace');
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      }
    } catch (err) {
      if (!isCurrentLibOp()) return;
      if (isChallengeDeletedError(err)) {
        applyAuthoritativeDeletion(challengeId, scopeAtStart, {
          notice: 'This challenge has been permanently deleted.',
        });
        return;
      }
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to open review.');
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
      }
    }
  };

  const handleToggleLibraryFavorite = async (challengeId: string, favorite: boolean) => {
    if (deletedIdsRef.current.has(challengeId)) {
      return;
    }
    soundFX.click();
    setFavoriteOverrides((prev) => ({ ...prev, [challengeId]: favorite }));
    setActiveDraft((prev) =>
      prev.reviewEntry && prev.reviewEntry.challengeId === challengeId
        ? { ...prev, reviewEntry: { ...prev.reviewEntry, favorite } }
        : prev
    );
    if (!user) {
      toggleGuestChallengeFavorite(challengeId, favorite);
      setLibraryData(queryGuestChallengeLibrary(libraryQuery));
      return;
    }
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const opUser = user;
    setRawLibrarySummaries((prev) =>
      prev
        ? prev.map((item) => (item.challengeId === challengeId ? { ...item, favorite } : item))
        : prev
    );
    try {
      const token = await getFreshToken();
      if (
        !token ||
        authEpochRef.current !== epochAtStart ||
        uidScopeRef.current !== scopeAtStart ||
        deletedIdsRef.current.has(challengeId)
      ) {
        return;
      }
      let firestoreOk = true;
      if (opUser.emailVerified) {
        firestoreOk = await runTrackedFirestoreWrite(
          () => toggleSavedChallengeFavoriteInFirestore(opUser, challengeId, favorite),
          epochAtStart,
          scopeAtStart
        );
      }
      if (
        authEpochRef.current !== epochAtStart ||
        uidScopeRef.current !== scopeAtStart ||
        deletedIdsRef.current.has(challengeId)
      ) {
        return;
      }
      try {
        await toggleSavedChallengeFavorite(challengeId, favorite, token);
      } catch (serverErr) {
        if (deletedIdsRef.current.has(challengeId)) return;
        if (!firestoreOk) throw serverErr;
      }
      if (
        authEpochRef.current === epochAtStart &&
        uidScopeRef.current === scopeAtStart &&
        !deletedIdsRef.current.has(challengeId) &&
        !opUser.emailVerified
      ) {
        void refreshLibrary();
      }
    } catch (err) {
      if (
        authEpochRef.current !== epochAtStart ||
        uidScopeRef.current !== scopeAtStart ||
        deletedIdsRef.current.has(challengeId)
      ) {
        return;
      }
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to update favorite status.');
    }
  };

  const handleDeleteFromLibrary = async (challengeId: string) => {
    soundFX.click();
    const tutorKey = buildDynamicTutorThreadKey(challengeId);
    if (!user) {
      deleteGuestChallenge(challengeId);
      clearLocalDynamicDraft(null, challengeId);
      setReplayDraftIds(listLocalDynamicReplayDraftIds(null));
      clearLocalTutorThread(tutorKey, null);
      setLibraryData(queryGuestChallengeLibrary(libraryQuery));
      return;
    }
    const opId = ++libraryActionOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const opUser = user;
    const isCurrentLibOp = () =>
      isMountedRef.current &&
      libraryActionOpIdRef.current === opId &&
      authEpochRef.current === epochAtStart &&
      uidScopeRef.current === scopeAtStart;
    // Abort any in-flight background library refresh so a slow Firestore/backend read
    // cannot settle after deletion and overwrite the delete status or cleanup warning.
    libraryAbortRef.current?.abort();
    libraryAbortRef.current = null;
    setLibraryLoading(false);
    deleteInFlightRef.current = true;
    setBusyChallengeId(challengeId);
    setBusyAction('delete');
    setLibraryError(null);
    updateFailedDeleteId(null);
    try {
      const token = await getFreshToken();
      if (!token) {
        throw new Error('Authentication session expired. Please sign in and retry deleting.');
      }
      if (!isCurrentLibOp()) return;

      // Step 1 (Authoritative): Backend persists durable tombstone & deletes associated server records FIRST.
      // Never remove UI state or claim success until backend durably confirms deletion.
      await deleteSavedChallengeFromServer(challengeId, token);

      // Record tombstone in the owning user's local ledger even if user switched accounts while request was in flight
      if (scopeAtStart) {
        recordLocalDeletedChallengeIds(scopeAtStart, [challengeId]);
      }

      if (!isCurrentLibOp()) return;

      // Step 2: Immediately enforce confirmed deletion in current account UI, caches, drafts, and local tutor thread
      applyAuthoritativeDeletion(challengeId, scopeAtStart, {
        closeIfOpen: activeChallengeIdRef.current === challengeId,
      });

      // Step 3: Propagate deletion & tombstone to client Firestore (and delete linked AI Assistant thread).
      // Any Firestore failure is surfaced explicitly with Retry — backend tombstone remains permanently active.
      if (opUser.emailVerified) {
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
        const deleteRetryKey = `delete:${challengeId}`;
        const cleanupFirestore = async () => {
          const nextDeleted = await deleteSavedChallengeFromFirestore(opUser, challengeId);
          if (authEpochRef.current === epochAtStart && uidScopeRef.current === scopeAtStart) {
            for (const dId of nextDeleted) {
              deletedIdsRef.current.add(dId);
            }
            deletedIdsRef.current.add(challengeId);
            recordLocalDeletedChallengeIds(scopeAtStart, [...nextDeleted, challengeId]);
          }
          await deleteTutorThreadFromFirestore(opUser, tutorKey);
        };
        try {
          await cleanupFirestore();
          clearPendingRetryOp(deleteRetryKey);
          if (isCurrentLibOp()) {
            updateFailedDeleteId(null);
            setLibraryError(null);
            if (pendingRetryOpsRef.current.length === 0) {
              setCloudSyncStatus('synced');
              setCloudSyncError(null);
            }
          }
        } catch (fsErr) {
          recordCloudSyncFailure(
            fsErr,
            cleanupFirestore,
            epochAtStart,
            scopeAtStart,
            deleteRetryKey
          );
          if (isCurrentLibOp()) {
            const details =
              fsErr instanceof Error ? fsErr.message : 'Cloud library cleanup failed.';
            setLibraryError(
              `Challenge deleted on server, but cloud sync cleanup failed (${details}). Click Retry Delete to finish cleanup.`
            );
            updateFailedDeleteId(challengeId);
          }
        }
      }
    } catch (err) {
      if (!isCurrentLibOp()) return;
      soundFX.error();
      updateFailedDeleteId(challengeId);
      setLibraryError(err instanceof Error ? err.message : 'Unable to delete saved challenge.');
    } finally {
      if (libraryActionOpIdRef.current === opId) {
        deleteInFlightRef.current = false;
      }
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
      }
    }
  };

  const handleToggleBookmark = (evidenceId: string) => {
    setSaveButtonState('idle');
    setActiveDraft((prev) => {
      const current = prev.bookmarkedEvidenceIds ?? [];
      const next = current.includes(evidenceId)
        ? current.filter((id) => id !== evidenceId)
        : [...current, evidenceId];
      return { ...prev, bookmarkedEvidenceIds: next };
    });
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
    setSaveButtonState('idle');
    setActiveDraft((prev) => {
      const map = prev.markedLines ?? {};
      const existing = map[artifactId] ?? [];
      const nextList = existing.includes(lineNumber)
        ? existing.filter((n) => n !== lineNumber)
        : [...existing, lineNumber].sort((a, b) => a - b);
      return {
        ...prev,
        markedLines: {
          ...map,
          [artifactId]: nextList,
        },
      };
    });
  };

  const handleInspectEvidenceFromTopology = (evidenceId: string) => {
    setActiveArtifactId(evidenceId);
    setEvidenceView('evidence');
  };

  const handleSelectEvidenceFromAnalysis = (artifactId: string) => {
    soundFX.click();
    setEvidenceFocusTarget({
      artifactId,
      nonce: Date.now(),
    });
    setActiveArtifactId(artifactId);
    setEvidenceView('evidence');
    evidenceSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const openTutorDrawer = () => {
    if (typeof window !== 'undefined') {
      savedScrollYRef.current = window.scrollY;
    }
    setShowTutor(true);
  };

  const closeTutorDrawer = () => {
    setShowTutor(false);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedScrollYRef.current });
      });
    }
  };

  const handleAskGeminiAboutEvidence = (evidenceItem: TutorSelectedEvidence) => {
    if (isGlobalHostActive) {
      assistantActions.openAssistantWithEvidence(evidenceItem);
      return;
    }
    setTutorSelectedEvidence(evidenceItem);
    openTutorDrawer();
  };

  const handleCiteEvidenceFromTutor = (target: TutorCitationTarget) => {
    soundFX.click();
    setEvidenceFocusTarget({
      artifactId: target.artifactId,
      lineNumber: target.lineNumber,
      nonce: Date.now(),
    });
    setActiveArtifactId(target.artifactId);
    setEvidenceView('evidence');
    if (isMobileViewport) {
      if (isGlobalHostActive) {
        assistantActions.setOpen(false);
      } else {
        setShowTutor(false);
      }
    }
  };

  const resolvedStatus: EvaluationResultStatus | null = evaluation
    ? evaluation.resultStatus ??
      (evaluation.correct
        ? 'correct'
        : (evaluation.scorePercent ?? 0) >= 25
        ? 'partially_correct'
        : 'incorrect')
    : null;
  const resultMeta = resolvedStatus
    ? getResultMeta(resolvedStatus, Boolean(evaluation?.gaveUp))
    : null;
  const whatYouGotRight = evaluation
    ? evaluation.whatYouGotRight ?? evaluation.keyPointsCovered ?? []
    : [];
  const whatYouMissed = evaluation
    ? evaluation.whatYouMissed ?? evaluation.keyPointsMissed ?? []
    : [];
  const recommendedNextSteps = evaluation?.recommendedNextSteps ?? [];
  const unsupportedAssumptions = evaluation?.unsupportedAssumptions ?? [];
  const dangerousRecommendations = evaluation?.dangerousRecommendations ?? [];
  const rubricBreakdown = evaluation?.rubricBreakdown ?? [];
  const solutionBreakdown = isCompleted ? evaluation?.solutionBreakdown ?? null : null;

  const isActiveChallengeGuestAllowed = Boolean(
    user || (challenge && isGuestSampleDynamicChallengeId(challenge.challengeId))
  );
  const isShowingActiveChallenge = Boolean(
    activeView === 'workspace' && challenge && isActiveChallengeGuestAllowed
  );

  useEffect(() => {
    if (!user && challenge && !isGuestSampleDynamicChallengeId(challenge.challengeId)) {
      setActiveDraft(INITIAL_DYNAMIC_DRAFT);
      setActiveView((prev) => (prev === 'workspace' ? 'generate' : prev));
    }
  }, [user, challenge, setActiveDraft]);
  const isUnlimitedQuota = Boolean(
    entitlement && (entitlement.unlimitedQuota || entitlement.tier === 'developer')
  );
  const dailyRemaining =
    entitlement && !isUnlimitedQuota && entitlement.dailyLimit !== null
      ? Math.max(0, entitlement.dailyLimit - entitlement.dailyUsed)
      : null;
  const monthlyRemaining =
    entitlement && !isUnlimitedQuota && entitlement.monthlyLimit !== null
      ? Math.max(0, entitlement.monthlyLimit - entitlement.monthlyUsed)
      : null;
  const dailyQuotaDepleted = dailyRemaining !== null && dailyRemaining <= 0;
  const monthlyQuotaDepleted = monthlyRemaining !== null && monthlyRemaining <= 0;
  const monthlyQuotaLow = Boolean(
    !monthlyQuotaDepleted &&
      !dailyQuotaDepleted &&
      entitlement &&
      monthlyRemaining !== null &&
      ((dailyRemaining !== null && monthlyRemaining < dailyRemaining) ||
        (entitlement.monthlyUsed > 0 &&
          (entitlement.monthlyLimit ?? 0) > 2 &&
          monthlyRemaining <= 2))
  );
  const showQuotaWarning = Boolean(
    dailyQuotaDepleted ||
      monthlyQuotaDepleted ||
      monthlyQuotaLow ||
      (entitlement && !isDifficultyAllowed)
  );
  const hasAnswerInput = hasSelectionTasks && hasSelectionAnswerInput(selectedAnswers);

  const activeChallengeFavoriteKey = challenge
    ? challenge.challengeId || challenge.sessionId
    : null;
  const isActiveChallengeFavorited = useMemo(() => {
    if (!activeChallengeFavoriteKey) return false;
    if (Object.prototype.hasOwnProperty.call(favoriteOverrides, activeChallengeFavoriteKey)) {
      return favoriteOverrides[activeChallengeFavoriteKey];
    }
    const fromSummaries = rawLibrarySummaries?.find(
      (item) => item.challengeId === activeChallengeFavoriteKey
    );
    if (fromSummaries) return Boolean(fromSummaries.favorite);
    if (activeDraft.reviewEntry?.challengeId === activeChallengeFavoriteKey) {
      return Boolean(activeDraft.reviewEntry.favorite);
    }
    if (!user) {
      return Boolean(getGuestChallengeRecord(activeChallengeFavoriteKey)?.favorite);
    }
    return false;
  }, [activeChallengeFavoriteKey, favoriteOverrides, rawLibrarySummaries, activeDraft.reviewEntry, user]);

  const handleToggleActiveChallengeFavorite = () => {
    if (!activeChallengeFavoriteKey) return;
    void handleToggleLibraryFavorite(activeChallengeFavoriteKey, !isActiveChallengeFavorited);
  };

  const isActiveGuestSampleChallenge = Boolean(
    challenge && isGuestSampleDynamicChallengeId(challenge.challengeId)
  );

  const activeHeaderMetaItems: ChallengeHeaderMetaItem[] = challenge
    ? [
        {
          id: 'status',
          label: isCompleted ? 'Completed' : 'In Progress',
          tone: isCompleted ? 'success' : 'warning',
        },
        {
          id: 'mode',
          label: 'Untimed',
          tone: 'default',
        },
        ...(isActiveGuestSampleChallenge
          ? [
              {
                id: 'sample',
                label: 'Sample Challenge',
                tone: 'default' as const,
              },
            ]
          : challenge.isOfflinePractice || challenge.servedFromFallbackPool
            ? [
                {
                  id: 'offline',
                  label: 'Offline Practice Challenge',
                  tone: 'warning' as const,
                },
              ]
            : []),
      ]
    : [];

  const localSaveStatusLabel = challenge
    ? draftSyncState === 'saving'
      ? 'Saving…'
      : draftSyncState === 'failed'
        ? 'Save failed — retry'
        : draftSyncState === 'saved_local_pending_cloud'
          ? 'Saved locally — cloud sync pending'
          : draftSyncState === 'saved' && !isReviewMode
            ? 'Saved'
            : null
    : null;

  const activeBestScorePercent = (() => {
    if (!challenge || !activeChallengeFavoriteKey) return 0;
    const summaryEntry = challenge.challengeId
      ? rawLibrarySummaries?.find((item) => item.challengeId === challenge.challengeId)
      : undefined;
    const fromSummaries = summaryEntry ? resolveSavedBestScorePercent(summaryEntry) : 0;
    const fromReviewEntry =
      activeDraft.reviewEntry &&
      (!challenge.challengeId || activeDraft.reviewEntry.challengeId === challenge.challengeId)
        ? resolveSavedBestScorePercent(activeDraft.reviewEntry)
        : 0;
    const hydratedSnap = challenge.challengeId
      ? hydrationCacheRef.current.get(challenge.challengeId)?.clientSnapshot
      : undefined;
    const fromHydration = hydratedSnap
      ? resolveSavedBestScorePercent({
          bestScorePercent: hydratedSnap.bestScorePercent,
          bestScore: hydratedSnap.bestScore,
          maxScore: challenge.maxScore ?? 1000,
          latestEvaluation: hydratedSnap.latestEvaluation,
          attemptHistory: hydratedSnap.attemptHistory,
        })
      : 0;
    const guestRec = !user ? getGuestChallengeRecord(activeChallengeFavoriteKey) : null;
    const fromGuest = guestRec
      ? resolveSavedBestScorePercent({
          bestScorePercent: guestRec.bestScorePercent,
          bestScore: guestRec.bestScore,
          maxScore: guestRec.challenge.maxScore ?? challenge.maxScore ?? 1000,
          latestEvaluation: guestRec.latestEvaluation,
          attemptHistory: guestRec.attemptHistory,
        })
      : 0;
    const fromAttemptHistory = resolveSavedBestScorePercent({
      attemptHistory,
      maxScore: challenge.maxScore ?? 1000,
    });
    const fromSessionByChallenge = challenge.challengeId
      ? sessionBestPercentByKey[challenge.challengeId] ?? 0
      : 0;
    const fromSessionById = sessionBestPercentByKey[challenge.sessionId] ?? 0;
    const fromCurrentEval =
      evaluation && !evaluation.gaveUp
        ? resolveSavedBestScorePercent({
            bestScorePercent: evaluation.scorePercent ?? 0,
            bestScore: evaluation.score ?? 0,
            maxScore: evaluation.maxScore ?? challenge.maxScore ?? 1000,
          })
        : 0;
    return Math.max(
      fromSummaries,
      fromReviewEntry,
      fromHydration,
      fromGuest,
      fromAttemptHistory,
      fromSessionByChallenge,
      fromSessionById,
      fromCurrentEval
    );
  })();

  const activeStatusBanner = challenge ? (
    <>
      {!isReviewMode && challenge.libraryFull && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-300 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>
            Challenge Library is full ({challenge.libraryCount ?? 100}/
            {challenge.libraryLimit ?? 100}). Delete an older challenge to auto-save new ones.
          </span>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveView('library');
              void refreshLibrary();
            }}
            className="text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-100 font-semibold whitespace-nowrap"
          >
            Manage Library →
          </button>
        </div>
      )}

      {!isReviewMode && challenge.saveError && (
        <div
          role="status"
          className="px-3.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-300 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
        >
          Challenge is playable now, but could not be saved to your Challenge Library due to a temporary storage issue.
        </div>
      )}

      {(challenge.isReplay || challenge.unrankedPractice) && !isReviewMode && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-sky-50 dark:bg-sky-950/25 border border-sky-200 dark:border-sky-800/50 text-xs text-sky-900 dark:text-sky-100"
        >
          <span className="inline-flex items-center gap-1.5">
            <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>
              <strong className="text-sky-950 dark:text-sky-200">Unranked Challenge Replay:</strong>{' '}
              {user && challenge.challengeId
                ? 'Replaying saved scenario. Original best score remains preserved.'
                : 'Replaying scenario. Original best score remains preserved.'}
              {` · Best Score: ${activeBestScorePercent}%`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveView('library');
              void refreshLibrary();
            }}
            className="text-sky-700 dark:text-sky-300 hover:text-sky-900 dark:hover:text-sky-200 font-semibold whitespace-nowrap"
          >
            Back to Library
          </button>
        </div>
      )}

      {isReviewMode && (
        <div
          role="status"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/50 text-xs text-emerald-900 dark:text-emerald-100"
        >
          <span className="font-medium text-emerald-800 dark:text-emerald-200 inline-flex flex-wrap items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>
              Completed Investigation Review · Best Score: {activeBestScorePercent}%
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canReplayActiveChallenge && (
              <button
                type="button"
                data-testid="dynamic-top-replay-challenge-btn"
                disabled={replayingActive}
                onClick={() => void handleReplayActiveChallenge()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-md transition-colors whitespace-nowrap"
              >
                {replayingActive ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                {replayingActive ? 'Starting Replay...' : 'Replay Challenge'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveView('library');
                void refreshLibrary();
              }}
              className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Back to Library
            </button>
          </div>
        </div>
      )}

      {!isReviewMode && !(challenge.isReplay || challenge.unrankedPractice) && (
        <div
          data-testid="dynamic-best-score-banner"
          className="bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono text-slate-600 dark:text-slate-300 tabular-nums">
            <span>
              Best Score:{' '}
              <strong className="text-emerald-700 dark:text-emerald-300">
                {activeBestScorePercent}%
              </strong>
            </span>
          </div>
        </div>
      )}

      {(challenge.isOfflinePractice || challenge.servedFromFallbackPool) &&
        !isActiveGuestSampleChallenge && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-300 dark:border-amber-800/50 text-xs text-amber-900 dark:text-amber-100"
        >
          <span>
            <strong className="text-amber-950 dark:text-amber-200">Offline Practice Challenge:</strong> Prevalidated scenario loaded while live generation recovers.
          </span>
        </div>
      )}
    </>
  ) : null;

  const evaluationOutcome = resolvedStatus
    ? resolvedStatus === 'correct'
      ? 'correct'
      : resolvedStatus === 'partially_correct'
        ? 'partial'
        : 'incorrect'
    : null;

  const dynamicPointsEarnedLabel = evaluation
    ? evaluation.isReplay || evaluation.unrankedPractice
      ? 'Unranked Replay (+0 pts)'
      : !evaluation.alreadySubmitted && evaluation.pointsAwarded > 0
        ? `+${evaluation.pointsAwarded.toLocaleString()} pts earned`
        : null
    : null;

  const dynamicKnownArtifactIds = useMemo(
    () => (challenge ? challenge.evidence.map((ev) => ev.id) : []),
    [challenge]
  );
  const dynamicValidSessionId =
    challenge && isLiveServerSessionId(challenge.sessionId, challenge.challengeId)
      ? challenge.sessionId
      : undefined;
  const dynamicSealedScenario = challenge
    ? challenge.sealedScenario ??
      (challenge.challengeId
        ? hydrationCacheRef.current.get(challenge.challengeId)?.sealedScenario ?? null
        : null)
    : null;
  const dynamicCompletionProof = challenge
    ? evaluation?.completionProof ??
      (challenge.challengeId
        ? hydrationCacheRef.current.get(challenge.challengeId)?.completionProof ?? null
        : null)
    : null;
  const dynamicClientSnapshot =
    challenge && challenge.challengeId
      ? hydrationCacheRef.current.get(challenge.challengeId)?.clientSnapshot
      : undefined;
  const dynamicHintPenaltyNotice = challenge
    ? challenge.isReplay || challenge.unrankedPractice
      ? 'Unranked Challenge Replay — revealing hints carries no official score penalty.'
      : `Revealing a new hint deducts ${challenge.hintPenaltyPerHint ?? 75} pts from this challenge score.`
    : '';
  const dynamicCurrentDeductionNotice =
    challenge &&
    !(challenge.isReplay || challenge.unrankedPractice) &&
    (challenge.hintsRevealed ?? 0) > 0
      ? `Current deduction applied: -${
          (challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)
        } pts`
      : null;

  const dynamicCiteRef = useRef(handleCiteEvidenceFromTutor);
  dynamicCiteRef.current = handleCiteEvidenceFromTutor;
  const stableDynamicCiteHandler = useCallback((target: TutorCitationTarget) => {
    dynamicCiteRef.current(target);
  }, []);
  const dynamicRevealHintRef = useRef<() => void>(() => {});
  dynamicRevealHintRef.current = () => {
    void handleRevealHint();
  };

  const dynamicAnswerDraft = useMemo(
    () =>
      hasSelectionTasks
        ? formatDynamicSelectionAnswerSummary(challenge?.investigationFields ?? [], selectedAnswers)
        : '',
    [hasSelectionTasks, challenge?.investigationFields, selectedAnswers]
  );

  useEffect(() => {
    if (!isGlobalHostActive) return;
    if (!isShowingActiveChallenge || !challenge) {
      assistantActions.setChallengeContext('dynamic', null);
      assistantActions.setHintConfig('dynamic', null);
      return;
    }
    assistantActions.setChallengeContext('dynamic', {
      contextIdentity: `dynamic:${challenge.challengeId || challenge.sessionId}:${uidScope ?? 'guest'}`,
      challengeType: 'dynamic',
      challengeTitle: challenge.title,
      domain: challenge.domain,
      difficulty: challenge.difficulty,
      sessionId: dynamicValidSessionId,
      challengeId: challenge.challengeId ?? undefined,
      isCompleted,
      sealedScenario: dynamicSealedScenario,
      completionProof: dynamicCompletionProof,
      clientSnapshot: dynamicClientSnapshot,
      revealedHintsCount: challenge.hintsRevealed ?? 0,
      notes,
      answerDraft: dynamicAnswerDraft,
      knownArtifactIds: dynamicKnownArtifactIds,
      onCiteEvidence: stableDynamicCiteHandler,
    });
    assistantActions.setHintConfig('dynamic', {
      hintsRevealed: challenge.hintsRevealed ?? 0,
      hintsTotal: challenge.hintsTotal ?? 3,
      revealedHints: challenge.revealedHints ?? [],
      revealingHint,
      revealDisabled: isCompleted,
      hintError,
      hintPenaltyNotice: dynamicHintPenaltyNotice,
      currentDeductionNotice: dynamicCurrentDeductionNotice,
      onRevealHint: () => dynamicRevealHintRef.current(),
    });
  }, [
    isGlobalHostActive,
    assistantActions,
    isShowingActiveChallenge,
    challenge,
    uidScope,
    dynamicValidSessionId,
    isCompleted,
    dynamicSealedScenario,
    dynamicCompletionProof,
    dynamicClientSnapshot,
    notes,
    dynamicAnswerDraft,
    dynamicKnownArtifactIds,
    stableDynamicCiteHandler,
    revealingHint,
    hintError,
    dynamicHintPenaltyNotice,
    dynamicCurrentDeductionNotice,
  ]);

  useEffect(() => {
    if (!isGlobalHostActive) return;
    return () => {
      assistantActions.setChallengeContext('dynamic', null);
      assistantActions.setHintConfig('dynamic', null);
    };
  }, [isGlobalHostActive, assistantActions]);

  const mappedRubricBreakdown = rubricBreakdown.map((item, idx) => {
    const style = getRubricAssessmentStyles(item.assessment);
    return {
      id: `rubric-${idx}-${item.category}`,
      label: item.category,
      earned: item.scorePercent,
      max: 100,
      scoreText: `${style.label} · ${item.scorePercent}%`,
      note: item.rationale,
    };
  });

  return (
    <div
      className={`space-y-5 ${isShowingActiveChallenge ? 'pb-24' : ''}`}
      data-workspace-mode={isShowingActiveChallenge ? 'dynamic' : undefined}
    >
      {/* Compact Header: Setup/Library Mode vs. Standardized Active Investigation Mode */}
      {isShowingActiveChallenge && challenge ? (
        <ChallengeWorkspaceHeader
          title={challenge.title}
          difficulty={challenge.difficulty}
          domain={challenge.domain}
          backLabel="Back to Challenge Library"
          onBackToLibrary={() => {
            soundFX.click();
            setActiveView('library');
            void refreshLibrary();
          }}
          secondaryBreadcrumb={
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  if (isCompleted && !isReviewMode) {
                    setActiveDraft((prev) => ({ ...prev, isReviewMode: true }));
                  }
                  onBackHome();
                }}
                className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
              >
                <span>Back to Home</span>
              </button>
            </>
          }
          metaItems={activeHeaderMetaItems}
          cloudSyncStatus={user && user.emailVerified ? cloudSyncStatus : 'idle'}
          cloudSyncError={cloudSyncError}
          cloudSyncTitle={`Firebase project ${firebaseIdentity.projectId} (${firebaseIdentity.firestoreDatabaseId})`}
          onRetryCloudSync={() => void handleRetryCloudSync()}
          localSaveStatusLabel={localSaveStatusLabel}
          favorite={isActiveChallengeFavorited}
          onToggleFavorite={handleToggleActiveChallengeFavorite}
          statusBanner={activeStatusBanner}
          overflowMenu={
            <div ref={headerMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowHeaderMenu((v) => !v);
                }}
                aria-label="Challenge details and actions"
                aria-haspopup="menu"
                aria-expanded={showHeaderMenu}
                title="Challenge details & actions"
                className={`inline-flex items-center justify-center p-2 min-h-[40px] min-w-[40px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border transition-colors ${
                  showHeaderMenu
                    ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white'
                    : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {showHeaderMenu && (
                <div
                  role="menu"
                  aria-label="Challenge options"
                  className="absolute right-0 mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl dark:shadow-2xl py-2 z-30"
                >
                  <div className="px-3.5 pb-2.5 mb-1.5 border-b border-slate-200 dark:border-slate-800 space-y-1 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {challenge.incidentId && (
                      <div className="flex justify-between gap-2">
                        <span>Incident</span>
                        <span className="text-sky-600 dark:text-sky-400">{challenge.incidentId}</span>
                      </div>
                    )}
                    {challenge.severity && (
                      <div className="flex justify-between gap-2">
                        <span>Severity</span>
                        <span className="text-slate-800 dark:text-slate-200">{challenge.severity}</span>
                      </div>
                    )}
                    {challenge.environment && (
                      <div className="flex justify-between gap-2">
                        <span>Environment</span>
                        <span className="text-slate-800 dark:text-slate-200 truncate max-w-[140px]">
                          {challenge.environment}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between gap-2">
                      <span>Max Score</span>
                      <span className="text-slate-800 dark:text-slate-200 tabular-nums">
                        {(challenge.maxScore ?? 1000).toLocaleString()} pts
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span>Best Score</span>
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold tabular-nums">
                        {activeBestScorePercent}%
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setShowHeaderMenu(false);
                      setActiveView('library');
                      void refreshLibrary();
                    }}
                    className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    Open Challenge Library
                  </button>

                  {!isCompleted && hasSelectionTasks && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        soundFX.click();
                        setShowHeaderMenu(false);
                        setConfirmViewSolution(true);
                      }}
                      className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      View Official Solution
                    </button>
                  )}

                  {isCompleted && canReplayActiveChallenge && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={replayingActive}
                      onClick={() => {
                        setShowHeaderMenu(false);
                        void handleReplayActiveChallenge();
                      }}
                      className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-60 flex items-center gap-2.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Replay Challenge
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setShowHeaderMenu(false);
                      if (isCompleted && !isReviewMode) {
                        setActiveDraft((prev) => ({ ...prev, isReviewMode: true }));
                      }
                      onBackHome();
                    }}
                    className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 flex items-center gap-2.5 border-t border-slate-200 dark:border-slate-800 mt-1 pt-2"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Home
                  </button>
                </div>
              )}
            </div>
          }
        />
      ) : (
        /* New Challenge / Library Compact Top Header */
        <header className="space-y-4 pb-4 border-b border-slate-200 dark:border-slate-800/90">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onBackHome();
                  }}
                  className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Back to Home
                </button>
              </div>

              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                Dynamic Challenge Mode · Train Your Skills
              </h1>
            </div>

            {user && user.emailVerified && (
              <CloudSyncIndicator
                variant="badge"
                status={cloudSyncStatus}
                error={cloudSyncError}
                title={`Firebase project ${firebaseIdentity.projectId} (${firebaseIdentity.firestoreDatabaseId})`}
                onRetry={() => void handleRetryCloudSync()}
              />
            )}
          </div>

          {/* Primary New Challenge vs Challenge Library Switcher */}
          <nav
            aria-label="Dynamic Challenge Mode sections"
            className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center p-1 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl gap-1"
          >
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                if (busyAction && busyAction !== 'delete') {
                  libraryActionOpIdRef.current += 1;
                  setBusyChallengeId(null);
                  setBusyAction(null);
                }
                setActiveView('generate');
              }}
              aria-pressed={activeView !== 'library'}
              className={`min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 min-h-[40px] text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                activeView !== 'library'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">New Challenge</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundFX.click();
                if (busyAction && busyAction !== 'delete') {
                  libraryActionOpIdRef.current += 1;
                  setBusyChallengeId(null);
                  setBusyAction(null);
                }
                setActiveView('library');
                void refreshLibrary();
              }}
              aria-pressed={activeView === 'library'}
              className={`min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 min-h-[40px] text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                activeView === 'library'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <FolderArchive className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Challenge Library</span>
              <span
                className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                  activeView === 'library'
                    ? 'bg-slate-950/20 text-slate-950'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-transparent'
                }`}
              >
                {libraryData?.summary?.total ?? 0}
              </span>
            </button>
          </nav>
        </header>
      )}

      {/* SECTION 1: CHALLENGE LIBRARY */}
      {activeView === 'library' ? (
        <div className="space-y-4">
          {generating &&
            (() => {
              const loadingCopy = getSimpleLoadingStatus(genProgressCurrent, difficulty);
              const targetDomainLabel =
                effectiveSelectedDomain === 'Any Domain'
                  ? selectedCategoryId === 'all'
                    ? 'Any Domain'
                    : DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === selectedCategoryId)
                        ?.shortLabel ?? 'Any Domain'
                  : effectiveSelectedDomain;
              return (
                <div
                  data-testid="library-generation-progress"
                  role="status"
                  aria-live="polite"
                  className="bg-white dark:bg-slate-900/80 border border-sky-200 dark:border-sky-500/40 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <Loader2 className="w-5 h-5 text-sky-600 dark:text-sky-400 animate-spin shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {loadingCopy.title}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        {loadingCopy.detail}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        {difficulty} · {targetDomainLabel}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2.5 shrink-0">
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                      {genElapsedSec}s
                    </span>
                    <button
                      type="button"
                      onClick={handleCancelGeneration}
                      className="px-3 py-1.5 min-h-[36px] text-xs font-medium bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors whitespace-nowrap"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              );
            })()}

          {genError && !generating && (
            <StatusBanner
              tone="error"
              title={
                genErrorDetails?.title ??
                (genErrorCode === 'generation_deadline_exceeded'
                  ? 'Challenge Generation Timed Out'
                  : 'Unable to Load Challenge')
              }
              actions={
                <>
                  {!user && (genErrorDetails?.suggestSignIn ?? true) && (
                    <button
                      type="button"
                      onClick={onRequestSignIn}
                      className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Sign In
                    </button>
                  )}
                  {genErrorDetails?.suggestChangeSelection && (
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setActiveView('generate');
                      }}
                      className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Change Selection
                    </button>
                  )}
                  {(genErrorDetails?.canRetry ?? true) && (
                    <button
                      type="button"
                      onClick={() => void handleGenerate()}
                      disabled={generating || !isDifficultyAllowed}
                      className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-rose-500/15 dark:bg-rose-500/20 hover:bg-rose-500/25 dark:hover:bg-rose-500/30 border border-rose-500/40 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Try Again
                    </button>
                  )}
                </>
              }
            >
              {genError}
            </StatusBanner>
          )}

          <Suspense fallback={<LoadingStateCard compact title="Loading Challenge Library..." />}>
            <DynamicChallengeLibrary
              authenticated={Boolean(user)}
              libraryData={libraryData}
              loading={libraryLoading}
              error={libraryError}
              cloudSyncStatus={cloudSyncStatus}
              cloudSyncError={cloudSyncError}
              onRetrySync={() => void handleRetryCloudSync()}
              firebaseIdentity={firebaseIdentity}
              query={libraryQuery}
              onQueryChange={(patch) => setLibraryQuery((prev) => ({ ...prev, ...patch }))}
              onResetFilters={() => setLibraryQuery(INITIAL_LIBRARY_QUERY)}
              onRefresh={() => void refreshLibrary()}
              onResume={(id) => void handleResumeFromLibrary(id)}
              onReplay={(id) => void handleReplayFromLibrary(id)}
              onResumeReplay={(id) =>
                void handleReplayFromLibrary(id, { preserveSavedReplayDraft: true })
              }
              replayDraftIds={
                new Set([
                  ...replayDraftIds,
                  ...(libraryData?.items
                    .filter((item) => item.hasInProgressReplayDraft)
                    .map((item) => item.challengeId) ?? []),
                ])
              }
              onReview={(id) => void handleReviewFromLibrary(id)}
              onToggleFavorite={(id, fav) => void handleToggleLibraryFavorite(id, fav)}
              onDelete={(id) => void handleDeleteFromLibrary(id)}
              failedDeleteId={failedDeleteId}
              onRetryDelete={(id) => void handleDeleteFromLibrary(id)}
              onGoToGenerator={() => {
                soundFX.click();
                setActiveView('generate');
              }}
              onRequestSignIn={onRequestSignIn}
              busyChallengeId={busyChallengeId}
              busyAction={busyAction}
              hideEmptyState={generating || Boolean(genError)}
            />
          </Suspense>
        </div>
      ) : !isShowingActiveChallenge ? (
        /* SECTION 2: NEW CHALLENGE CONFIGURATION */
        <DynamicChallengeSetup
          authenticated={Boolean(user)}
          difficulty={difficulty}
          selectedDomain={effectiveSelectedDomain}
          selectedCategoryId={selectedCategoryId}
          visibleDomainCategories={visibleDomainCategories}
          entitlement={entitlement}
          isDifficultyAllowed={isDifficultyAllowed}
          showQuotaWarning={showQuotaWarning}
          monthlyQuotaDepleted={monthlyQuotaDepleted}
          dailyQuotaDepleted={dailyQuotaDepleted}
          monthlyRemaining={monthlyRemaining}
          dailyRemaining={dailyRemaining}
          isUnlimitedQuota={isUnlimitedQuota}
          generating={generating}
          onSelectDifficulty={(level) => {
            setGenError(null);
            setGenErrorCode(null);
            setGenErrorDetails(null);
            setActiveDraft((prev) => ({ ...prev, difficulty: level }));
          }}
          onSelectCategory={(categoryId) => {
            setGenError(null);
            setGenErrorCode(null);
            setGenErrorDetails(null);
            handleSelectCategory(categoryId);
          }}
          onSelectDomain={(nextDomain) => {
            setGenError(null);
            setGenErrorCode(null);
            setGenErrorDetails(null);
            setActiveDraft((prev) => ({ ...prev, selectedDomain: nextDomain }));
          }}
          onGenerate={() => void handleGenerate()}
          onRequestSignIn={onRequestSignIn}
        />
      ) : (
        /* SECTION 3: STANDARDIZED ACTIVE INVESTIGATION WORKSPACE */
        challenge && (
          <div className={`space-y-5 ${generating ? 'opacity-60 pointer-events-none' : ''}`}>
            {/* 2. Incident Briefing & 3. Investigation Objective */}
            <ChallengeBriefingAndObjective
              briefing={challenge.briefing}
              objective={challenge.objective}
              incidentId={challenge.incidentId}
              environment={challenge.environment}
              severity={challenge.severity}
              maxScore={challenge.maxScore ?? 1000}
            />

            {/* 4. Evidence / Topology & 5-7. Investigation Tasks / Notes / Submission (Side-by-side on desktop) */}
            <div
              data-workspace-split="evidence-tasks"
              className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:gap-6 lg:items-start"
            >
              <div
                ref={leftPaneScrollRef}
                data-testid="workspace-left-scroll-pane"
                className="lg:col-span-7 min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-y-contain"
              >
                <WorkspaceEvidenceTopologySection
                  evidence={challenge.evidence}
                  topology={challenge.topology}
                  activeView={evidenceView}
                  onChangeView={setEvidenceView}
                  activeArtifactId={activeArtifactId}
                  onSelectArtifact={setActiveArtifactId}
                  bookmarkedIds={bookmarkedEvidenceIds}
                  onToggleBookmark={handleToggleBookmark}
                  markedLines={markedLines}
                  onToggleMarkLine={handleToggleMarkLine}
                  onAskGeminiAboutEvidence={handleAskGeminiAboutEvidence}
                  onInspectEvidenceFromTopology={handleInspectEvidenceFromTopology}
                  focusTarget={evidenceFocusTarget}
                  sectionRef={evidenceSectionRef}
                />
              </div>

              {/* 5. Investigation Tasks, 6. Notes, 7. Submit Answer / Re-submit Answer */}
              <form
                ref={rightPaneScrollRef}
                data-testid="workspace-right-scroll-pane"
                onSubmit={handleSubmit}
                className="lg:col-span-5 min-w-0 space-y-5 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto lg:overscroll-y-contain lg:pr-1"
              >
                <InvestigationTasksSection
                  subtitle={`Passing score: ${challenge.passingScorePercent ?? 80}%+ · Unlimited attempts · Deterministic grading`}
                >
                  {hasSelectionTasks && challenge.investigationFields ? (
                    challenge.investigationFields.map((field: DynamicInvestigationField) => {
                      const val = selectedAnswers[field.id];
                      const stringVal = typeof val === 'string' ? val : '';
                      const arrayVal = Array.isArray(val) ? val : [];
                      const fieldEval = evaluation?.fieldResults?.find(
                        (r) => r.fieldId === field.id
                      );
                      const fieldDisabled = isCompleted || submitting || viewingSolution;
                      const orderedOptions =
                        resolvedOptionOrders?.orderedOptionsByField[field.id] ?? field.options;
                      const expectedCount =
                        field.type === 'multi_select'
                          ? Math.max(1, field.expectedSelectionCount ?? 2)
                          : 1;
                      const selectionHint =
                        field.type === 'single_select'
                          ? 'Select 1 option'
                          : `Select ${expectedCount} option${expectedCount === 1 ? '' : 's'}`;
                      const selectionCounter =
                        field.type === 'multi_select'
                          ? `${arrayVal.length} of ${expectedCount} selected`
                          : undefined;
                      const normalizedEvalStatus =
                        fieldEval?.status === 'missing' ? 'incorrect' : fieldEval?.status;

                      return (
                        <InvestigationTaskField
                          key={field.id}
                          id={field.id}
                          inputId={`dynamic-field-${field.id}`}
                          label={field.label}
                          prompt={field.prompt}
                          metaText={
                            fieldEval
                              ? `${fieldEval.scorePercent}%`
                              : `${field.weight} pts`
                          }
                          selectionHint={selectionHint}
                          selectionCounter={selectionCounter}
                          statusLabels={DYNAMIC_FIELD_STATUS_LABELS}
                          evaluation={
                            fieldEval && normalizedEvalStatus
                              ? {
                                  status: normalizedEvalStatus,
                                  feedback: fieldEval.feedback,
                                }
                              : null
                          }
                          modifiedSinceEvaluation={modifiedAfterEvalIds.includes(field.id)}
                        >
                          {field.type === 'single_select' ? (
                            <div
                              id={`dynamic-field-${field.id}`}
                              className="space-y-1.5"
                              role="radiogroup"
                              aria-label={field.label}
                            >
                              {orderedOptions.map((opt) => {
                                const selected = stringVal === opt.id;
                                return (
                                  <label
                                    key={opt.id}
                                    data-option-id={opt.id}
                                    className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                                      fieldDisabled
                                        ? 'cursor-default opacity-80'
                                        : 'cursor-pointer'
                                    } ${
                                      selected
                                        ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                                        : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <input
                                      type="radio"
                                      name={`dynamic-radio-${field.id}`}
                                      value={opt.id}
                                      disabled={fieldDisabled}
                                      checked={selected}
                                      onChange={() => handleSelectSingleOption(field.id, opt.id)}
                                      className="mt-0.5 accent-sky-600 dark:accent-sky-400 shrink-0"
                                    />
                                    <div className="min-w-0">
                                      <span className="font-medium block">{opt.label}</span>
                                      {opt.description && (
                                        <span className="text-[11px] text-slate-600 dark:text-slate-400 block mt-0.5">
                                          {opt.description}
                                        </span>
                                      )}
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          ) : (
                            <div
                              id={`dynamic-field-${field.id}`}
                              className="space-y-1.5"
                              role="group"
                              aria-label={field.label}
                            >
                              {orderedOptions.map((opt) => {
                                const checked = arrayVal.includes(opt.id);
                                return (
                                  <label
                                    key={opt.id}
                                    data-option-id={opt.id}
                                    className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors ${
                                      fieldDisabled
                                        ? 'cursor-default opacity-80'
                                        : 'cursor-pointer'
                                    } ${
                                      checked
                                        ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-slate-900 dark:text-slate-100'
                                        : 'bg-slate-50 dark:bg-slate-950/70 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                                    }`}
                                  >
                                    <input
                                      type="checkbox"
                                      value={opt.id}
                                      disabled={fieldDisabled}
                                      checked={checked}
                                      onChange={() => handleToggleMultiOption(field.id, opt.id)}
                                      className="mt-0.5 accent-sky-600 dark:accent-sky-400 shrink-0"
                                    />
                                    <div className="min-w-0">
                                      <span className="font-medium block">{opt.label}</span>
                                      {opt.description && (
                                        <span className="text-[11px] text-slate-600 dark:text-slate-400 block mt-0.5">
                                          {opt.description}
                                        </span>
                                      )}
                                    </div>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </InvestigationTaskField>
                      );
                    })
                  ) : (
                    <div
                      role="status"
                      className="rounded-lg border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/25 p-3.5 space-y-2 text-xs text-amber-950 dark:text-amber-100"
                    >
                      <p className="font-semibold">Selection Tasks Unavailable</p>
                      <p className="text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        This challenge is missing selection-based investigation tasks. Generate a new Dynamic Challenge to investigate with deterministic grading.
                      </p>
                    </div>
                  )}
                </InvestigationTasksSection>

                <InvestigationNotebookSection
                  inputId="investigation-notebook-input"
                  value={notes}
                  onChange={(nextNotes) => {
                    setSaveButtonState('idle');
                    setSaveError(null);
                    setActiveDraft((prev) => ({ ...prev, notes: nextNotes }));
                  }}
                  syncState={draftSyncState}
                  syncError={saveError}
                  onRetrySave={!isCompleted && !isReviewMode ? () => void handleSaveProgress() : undefined}
                  conflict={
                    draftConflict && challenge?.challengeId === draftConflict.challengeId
                      ? {
                          message: draftConflict.message,
                          latestRevision: draftConflict.latestRevision,
                          hasCloudDraft: Boolean(draftConflict.cloudDraft),
                        }
                      : null
                  }
                  onResolveConflictKeepLocal={
                    !isCompleted && !isReviewMode ? handleResolveConflictKeepLocal : undefined
                  }
                  onResolveConflictLoadCloud={
                    !isCompleted && !isReviewMode
                      ? () => void handleResolveConflictLoadCloud()
                      : undefined
                  }
                />

                <SubmissionControlsSection
                  isResubmit={Boolean(evaluation && !isCompleted && evaluation.canRetry)}
                  canSubmit={
                    hasSelectionTasks &&
                    !isCompleted &&
                    hasAnswerInput &&
                    !viewingSolution
                  }
                  isSubmitting={submitting}
                  submittingLabel="Evaluating Answer..."
                  submittingDetail={
                    viewingSolution
                      ? 'Loading the official solution guide and technical explanation...'
                      : 'Grading your selections against deterministic scenario criteria...'
                  }
                  submitButtonType="submit"
                  error={submitError}
                  onRetry={
                    hasSelectionTasks && !isCompleted && hasAnswerInput
                      ? () => void performSubmit()
                      : undefined
                  }
                  helperText={
                    isCompleted
                      ? 'Challenge review complete.'
                      : 'Instant deterministic validation against scenario criteria.'
                  }
                  showSaveButton={!isCompleted && !isReviewMode && hasSelectionTasks}
                  canSave={!submitting && !viewingSolution}
                  saveState={saveButtonState}
                  saveError={saveError}
                  onSave={() => void handleSaveProgress()}
                  showViewSolutionButton={!isCompleted && hasSelectionTasks}
                  canRevealSolution={!submitting && !viewingSolution && !confirmViewSolution}
                  isRevealingSolution={viewingSolution}
                  viewSolutionLabel={viewingSolution ? 'Loading Solution...' : 'View Solution'}
                  viewSolutionConfirmTitle="Reveal Official Solution?"
                  viewSolutionConfirmBody="Viewing the solution will end this challenge. You can review the full technical explanation, replay this challenge, or start a new challenge afterward."
                  confirmViewSolutionOpen={confirmViewSolution && !isCompleted}
                  onRequestViewSolution={() => {
                    soundFX.click();
                    setConfirmViewSolution(true);
                  }}
                  onCancelViewSolution={() => {
                    soundFX.click();
                    setConfirmViewSolution(false);
                  }}
                  onConfirmViewSolution={() => void handleConfirmViewSolution()}
                />
              </form>
            </div>

            {/* 8. Evaluation Feedback */}
            {evaluation && resultMeta && evaluationOutcome && (
              <EvaluationFeedbackSection
                ref={evaluationRef}
                outcome={evaluationOutcome}
                headline={resultMeta.headline}
                summary={evaluation.feedback}
                scorePercent={evaluation.scorePercent ?? 0}
                scoreLabel={`${(evaluation.score ?? 0).toLocaleString()} / ${(evaluation.maxScore ?? challenge.maxScore ?? 1000).toLocaleString()} pts`}
                pointsEarnedLabel={dynamicPointsEarnedLabel}
                strengths={whatYouGotRight}
                gaps={whatYouMissed}
                nextSteps={recommendedNextSteps}
                rubricBreakdown={mappedRubricBreakdown}
                unsupportedAssumptions={unsupportedAssumptions}
                safetyWarnings={dangerousRecommendations}
              />
            )}

            {/* 9. Solution & Analysis (when unlocked) */}
            {solutionBreakdown && (() => {
              const dynamicCanonicalAnswers =
                hasSelectionTasks &&
                challenge.investigationFields &&
                solutionBreakdown.canonicalAnswersByField
                  ? challenge.investigationFields.map((field) => ({
                      id: field.id,
                      label: field.label,
                      answer: formatDynamicSelectionLabels(
                        field,
                        solutionBreakdown.canonicalAnswersByField?.[field.id]
                      ),
                    }))
                  : undefined;

              const dynamicOptionExplanations: OptionExplanationGroup[] | undefined =
                hasSelectionTasks &&
                challenge.investigationFields &&
                solutionBreakdown.optionExplanationsByField
                  ? (() => {
                      const explanationsByField = solutionBreakdown.optionExplanationsByField;
                      const evidenceMap = new Map<string, string>();
                      for (const ev of challenge.evidence) {
                        if (ev.id && ev.label) {
                          evidenceMap.set(ev.id.trim().toLowerCase(), ev.label.trim());
                        }
                      }
                      return challenge.investigationFields
                        .map((field) => {
                          const rawList = explanationsByField[field.id];
                          if (!Array.isArray(rawList) || rawList.length === 0) return null;
                          const byId = new Map(rawList.map((item) => [item.optionId, item]));
                          const orderedOpts =
                            resolvedOptionOrders?.orderedOptionsByField[field.id] ?? field.options;
                          const seenIds = new Set<string>();
                          const orderedExplanations: OptionExplanationGroup['options'] = [];
                          for (const opt of orderedOpts) {
                            const match = byId.get(opt.id);
                            if (match) {
                              seenIds.add(opt.id);
                              orderedExplanations.push({
                                optionId: match.optionId,
                                label: match.label || opt.label,
                                correct: match.correct,
                                explanation: replaceRawEvidenceIds(match.explanation, evidenceMap),
                              });
                            }
                          }
                          for (const item of rawList) {
                            if (!seenIds.has(item.optionId)) {
                              orderedExplanations.push({
                                optionId: item.optionId,
                                label: item.label,
                                correct: item.correct,
                                explanation: replaceRawEvidenceIds(item.explanation, evidenceMap),
                              });
                            }
                          }
                          return {
                            fieldId: field.id,
                            fieldLabel: field.label,
                            options: orderedExplanations,
                          };
                        })
                        .filter((group): group is OptionExplanationGroup => Boolean(group));
                    })()
                  : undefined;

              return (
                <SolutionAndAnalysisSection
                  analysis={buildDynamicSolutionAnalysis(challenge, solutionBreakdown)}
                  variant="standalone"
                  canonicalAnswers={dynamicCanonicalAnswers}
                  optionExplanations={dynamicOptionExplanations}
                  onSelectEvidence={handleSelectEvidenceFromAnalysis}
                />
              );
            })()}

            {/* Post-Evaluation / Post-Solution Navigation */}
            {(evaluation || solutionBreakdown) && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                {replayError && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200"
                  >
                    <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span>{replayError}</span>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    {isCompleted && !isReviewMode && canReplayActiveChallenge && (
                      <button
                        type="button"
                        data-testid="dynamic-replay-challenge-btn"
                        onClick={() => void handleReplayActiveChallenge()}
                        disabled={replayingActive || generating}
                        className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        {replayingActive ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                        )}
                        {replayingActive ? 'Starting Replay...' : 'Replay Challenge'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setActiveView('library');
                        void refreshLibrary();
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-medium bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <FolderArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                      Challenge Library
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setActiveView('generate');
                      }}
                      disabled={generating}
                      className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      New Challenge
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Persistent Floating Hint & AI Assistant Controls (Standalone fallback when rendered without global provider) */}
            {!isGlobalHostActive && (
              <>
                <FloatingWorkspaceActions
                  hint={{
                    hintsRevealed: challenge.hintsRevealed ?? 0,
                    hintsTotal: challenge.hintsTotal ?? 3,
                    revealedHints: challenge.revealedHints ?? [],
                    revealingHint,
                    revealDisabled: isCompleted,
                    hintError,
                    hintPenaltyNotice: dynamicHintPenaltyNotice,
                    currentDeductionNotice: dynamicCurrentDeductionNotice,
                    onRevealHint: () => void handleRevealHint(),
                  }}
                  askGemini={{
                    open: showTutor,
                    onClick: () => {
                      soundFX.click();
                      if (showTutor) {
                        closeTutorDrawer();
                      } else {
                        openTutorDrawer();
                      }
                    },
                    controlsId: 'ai-assistant-drawer',
                    label: 'AI Assistant',
                  }}
                />

                {/* Single AI Assistant Slide-Over Drawer (Desktop) / Fullscreen Chat (Mobile) */}
                {(hasOpenedTutor || showTutor) && (
                  <Suspense fallback={null}>
                    <AskGeminiPanel
                      key={`dynamic-tutor:${challenge.challengeId || challenge.sessionId}:${uidScope ?? 'guest'}`}
                      open={showTutor}
                      presentation="drawer"
                      challengeType="dynamic"
                      threadKey={buildDynamicTutorThreadKey(
                        challenge.challengeId || challenge.sessionId
                      )}
                      challengeTitle={challenge.title}
                      domain={challenge.domain}
                      difficulty={challenge.difficulty}
                      sessionId={dynamicValidSessionId}
                      challengeId={challenge.challengeId ?? undefined}
                      isCompleted={isCompleted}
                      sealedScenario={dynamicSealedScenario}
                      completionProof={dynamicCompletionProof}
                      clientSnapshot={dynamicClientSnapshot}
                      revealedHintsCount={challenge.hintsRevealed ?? 0}
                      notes={notes}
                      answerDraft={dynamicAnswerDraft}
                      knownArtifactIds={dynamicKnownArtifactIds}
                      selectedEvidence={tutorSelectedEvidence}
                      onClearSelectedEvidence={() => setTutorSelectedEvidence(null)}
                      onCiteEvidence={handleCiteEvidenceFromTutor}
                      quota={entitlement?.tutorQuota}
                      onQuotaUpdate={(nextQuota) =>
                        setEntitlement((prev) =>
                          prev ? { ...prev, tutorQuota: nextQuota } : prev
                        )
                      }
                      onRequestSignIn={onRequestSignIn}
                      onClose={closeTutorDrawer}
                    />
                  </Suspense>
                )}
              </>
            )}
          </div>
        )
      )}
    </div>
  );
}
