import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Cloud,
  CloudOff,
  FolderArchive,
  Loader2,
  Lock,
  LogIn,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Shuffle,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import {
  ALL_DYNAMIC_DOMAINS,
  DIFFICULTY_METADATA,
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
  DynamicSessionDraft,
  EvaluationResultStatus,
  GenerationProgressEvent,
  ReplayChallengeResponse,
  ResumeChallengeResponse,
  ReviewChallengeResponse,
  RubricCategoryAssessment,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
  SavedChallengeSummary,
  StructuredReportDraft,
  TutorCitationTarget,
  TutorSelectedEvidence,
} from '../types/game';
import {
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  deleteSavedChallengeFromServer,
  DynamicChallengeApiError,
  EMPTY_DYNAMIC_STATS,
  fetchAccountEntitlements,
  fetchChallengeLibrary,
  fetchDynamicStats,
  fetchMissingScenarioSeals,
  GenerateChallengeError,
  generateDynamicChallengeStream,
  giveUpDynamicChallenge,
  loadLocalDynamicStats,
  recordLocalDynamicStats,
  replaySavedChallenge,
  resumeSavedChallenge,
  revealDynamicChallengeHint,
  reviewSavedChallenge,
  saveChallengeDraftToServer,
  submitDynamicChallengeAnswer,
  syncSavedChallengeFromServer,
  toggleSavedChallengeFavorite,
} from '../utils/dynamicChallenges';
import {
  generateIdempotencyKey,
  isAbortError,
  isTimeoutError,
} from '../utils/fetchWithTimeout';
import { getFirebaseRuntimeIdentity } from '../utils/firebase';
import {
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  type EncounterScenarioSignature,
} from '../../shared/scenarioFingerprint';
import {
  backfillSavedChallengeSealsInFirestore,
  buildSignatureFromPublicChallenge,
  deleteSavedChallengeFromFirestore,
  deleteTutorThreadFromFirestore,
  extractSavedChallengeHydration,
  filterAndPaginateSavedSummaries,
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
  deleteGuestChallenge,
  getGuestChallengeRecord,
  getGuestEncounterHistory,
  queryGuestChallengeLibrary,
  recordGuestChallengeEvaluation,
  saveGuestChallengeToLocalLibrary,
  toggleGuestChallengeFavorite,
  updateGuestChallengeDraft,
  updateGuestChallengeHints,
} from '../utils/guestChallengeLibrary';
import { soundFX } from '../utils/sound';
import { buildDynamicTutorThreadKey, clearLocalTutorThread } from '../utils/tutorStorage';
import { AskGeminiPanel } from './AskGeminiPanel';
import { DynamicChallengeLibrary } from './DynamicChallengeLibrary';
import {
  composeStructuredReport,
  DynamicInvestigationTaskInputs,
  EMPTY_STRUCTURED_REPORT,
  hydrateStructuredReportFromAnswer,
} from './InvestigationReportForm';
import {
  buildDynamicSolutionAnalysis,
  SolutionAndAnalysisSection,
} from './SolutionAndAnalysisSection';
import {
  ChallengeBriefingAndObjective,
  ChallengeWorkspaceHeader,
  EvaluationFeedbackSection,
  FloatingWorkspaceActions,
  hasMeaningfulTopology,
  InvestigationNotebookSection,
  InvestigationTasksSection,
  SubmissionControlsSection,
  WorkspaceEvidenceTopologySection,
  type ChallengeHeaderMetaItem,
  type EvidenceTopologyView,
} from './workspace';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

type DynamicSectionTab = 'generate' | 'library';

const INITIAL_LIBRARY_QUERY: SavedChallengeLibraryQuery = {
  q: '',
  domain: 'all',
  difficulty: 'all',
  status: 'all',
  favoriteOnly: false,
  dateRange: 'all',
  sortBy: 'lastPlayedAt',
  sortOrder: 'desc',
  page: 1,
  pageSize: 12,
};

export const INITIAL_DYNAMIC_DRAFT: DynamicSessionDraft = {
  difficulty: 'Easy',
  selectedDomain: 'Any Domain',
  challenge: null,
  answer: '',
  answerFormat: 'structured',
  structuredReport: { ...EMPTY_STRUCTURED_REPORT },
  notes: '',
  bookmarkedEvidenceIds: [],
  markedLines: {},
  evaluation: null,
  isReviewMode: false,
  reviewEntry: null,
  attemptHistory: [],
};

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
}

function getResultMeta(
  status: EvaluationResultStatus,
  solutionViewed: boolean
): {
  label: string;
  headline: string;
  borderClass: string;
  badgeClass: string;
  iconBoxClass: string;
  textClass: string;
} {
  if (status === 'correct') {
    return {
      label: 'Correct',
      headline: 'Investigation Verified',
      borderClass: 'border-emerald-300 dark:border-emerald-700/70',
      badgeClass: 'bg-emerald-500/15 dark:bg-emerald-500/20 border-emerald-500/40 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300',
      iconBoxClass: 'bg-emerald-500/15 dark:bg-emerald-500/20 border-emerald-500/40 dark:border-emerald-500/50 text-emerald-600 dark:text-emerald-400',
      textClass: 'text-emerald-600 dark:text-emerald-400',
    };
  }
  if (status === 'partially_correct') {
    return {
      label: 'Partially Correct',
      headline: solutionViewed
        ? 'Partial Credit — Solution Guide Reviewed'
        : 'Partial Assessment — Revision Available',
      borderClass: 'border-amber-300 dark:border-amber-700/70',
      badgeClass: 'bg-amber-500/15 dark:bg-amber-500/20 border-amber-500/40 dark:border-amber-500/50 text-amber-800 dark:text-amber-300',
      iconBoxClass: 'bg-amber-500/15 dark:bg-amber-500/20 border-amber-500/40 dark:border-amber-500/50 text-amber-600 dark:text-amber-400',
      textClass: 'text-amber-700 dark:text-amber-400',
    };
  }
  return {
    label: 'Incorrect',
    headline: solutionViewed
      ? 'Solution Guide Reviewed'
      : 'Needs Further Investigation — Review & Retry',
    borderClass: 'border-rose-300 dark:border-rose-700/70',
    badgeClass: 'bg-rose-500/15 dark:bg-rose-500/20 border-rose-500/40 dark:border-rose-500/50 text-rose-700 dark:text-rose-300',
    iconBoxClass: 'bg-rose-500/15 dark:bg-rose-500/20 border-rose-500/40 dark:border-rose-500/50 text-rose-600 dark:text-rose-400',
    textClass: 'text-rose-600 dark:text-rose-400',
  };
}

function getRubricAssessmentStyles(assessment: RubricCategoryAssessment['assessment']) {
  switch (assessment) {
    case 'strong':
      return {
        label: 'Strong',
        textClass: 'text-emerald-700 dark:text-emerald-400',
        barClass: 'bg-emerald-500',
      };
    case 'partial':
      return {
        label: 'Partial',
        textClass: 'text-amber-700 dark:text-amber-400',
        barClass: 'bg-amber-500',
      };
    case 'incorrect':
      return {
        label: 'Incorrect',
        textClass: 'text-rose-700 dark:text-rose-400',
        barClass: 'bg-rose-500',
      };
    case 'missing':
    default:
      return {
        label: 'Missing',
        textClass: 'text-slate-500 dark:text-slate-400',
        barClass: 'bg-slate-400 dark:bg-slate-600',
      };
  }
}

export function DynamicChallengeWorkspace({
  onBackHome,
  onRequestSignIn,
  draft,
  onDraftChange,
  stats,
  onStatsChange,
}: Props) {
  const { authReady = true, user, getFreshToken } = useAuth();
  const uidScope = user?.uid ?? null;
  const uidScopeRef = useRef<string | null>(uidScope);
  uidScopeRef.current = uidScope;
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
  const answerFormat = 'structured' as const;
  const structuredReport: StructuredReportDraft = useMemo(
    () => hydrateStructuredReportFromAnswer(activeDraft.answer, activeDraft.structuredReport),
    [activeDraft.answer, activeDraft.structuredReport]
  );
  const notes = activeDraft.notes ?? '';
  const bookmarkedEvidenceIds = activeDraft.bookmarkedEvidenceIds ?? [];
  const markedLines = activeDraft.markedLines ?? {};
  const isReviewMode = Boolean(activeDraft.isReviewMode);
  const attemptHistory = activeDraft.attemptHistory ?? [];

  const effectiveSelectedDomain =
    selectedDomain === 'Random Domain' ? 'Any Domain' : selectedDomain;

  const [activeSection, setActiveSection] = useState<DynamicSectionTab>('generate');
  const [libraryQuery, setLibraryQuery] = useState<SavedChallengeLibraryQuery>(INITIAL_LIBRARY_QUERY);
  const [libraryData, setLibraryData] = useState<SavedChallengeLibraryResponse | null>(null);
  const [rawLibrarySummaries, setRawLibrarySummaries] = useState<SavedChallengeSummary[] | null>(null);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<CloudSyncStatus>('idle');
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [busyChallengeId, setBusyChallengeId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'resume' | 'replay' | 'review' | 'delete' | null>(null);
  const [draftSyncState, setDraftSyncState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [guestSavedFlag, setGuestSavedFlag] = useState<'saved' | 'full' | null>(null);

  const firebaseIdentity = useMemo(() => getFirebaseRuntimeIdentity(), []);
  const libraryQueryRef = useRef<SavedChallengeLibraryQuery>(libraryQuery);
  libraryQueryRef.current = libraryQuery;
  const deletedIdsRef = useRef<Set<string>>(new Set());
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
  const pendingRetryOpsRef = useRef<Array<() => Promise<void>>>([]);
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
  const [showSetupView, setShowSetupView] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false
  );

  const [showTutor, setShowTutor] = useState(false);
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
  const [revealingHint, setRevealingHint] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewingSolution, setViewingSolution] = useState(false);
  const [confirmViewSolution, setConfirmViewSolution] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [modifiedAfterEvalKeys, setModifiedAfterEvalKeys] = useState<
    Array<keyof StructuredReportDraft>
  >([]);

  useEffect(() => {
    setModifiedAfterEvalKeys([]);
  }, [challenge?.sessionId]);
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
  const isMountedRef = useRef(true);
  const activeSessionIdRef = useRef<string | null>(challenge?.sessionId ?? null);
  activeSessionIdRef.current = challenge?.sessionId ?? null;
  const activeChallengeIdRef = useRef<string | null>(challenge?.challengeId ?? null);
  activeChallengeIdRef.current = challenge?.challengeId ?? null;
  const evaluationRef = useRef<HTMLElement | null>(null);
  const evidenceSectionRef = useRef<HTMLDivElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const savedScrollYRef = useRef<number>(0);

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
    };
  }, []);

  const isCompleted = Boolean(
    isReviewMode ||
      (evaluation &&
        (evaluation.completed || evaluation.gaveUp || evaluation.canRetry === false))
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
    if (challenge?.sessionId) {
      setShowSetupView(false);
      setEvidenceView('evidence');
    }
  }, [challenge?.sessionId]);

  useEffect(() => {
    if (!challenge) {
      setActiveArtifactId(null);
      return;
    }
    const exists = challenge.evidence.some((ev) => ev.id === activeArtifactId);
    if (!exists) {
      setActiveArtifactId(challenge.evidence[0]?.id ?? null);
    }
  }, [challenge?.sessionId, challenge?.evidence, activeArtifactId]);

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
    setLibraryLoading(false);
    setCloudSyncStatus('idle');
    setCloudSyncError(null);
    deletedIdsRef.current.clear();
    hydrationCacheRef.current.clear();
    encounterHistoryRef.current = { uid: uidScope, loaded: false, entries: [] };
    pendingRetryOpsRef.current = [];
    setEntitlement(null);
    setDraftSyncState('idle');
    setGuestSavedFlag(null);
    setShowTutor(false);
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
    setBusyChallengeId(null);
    setBusyAction(null);
    setActiveSection('generate');
    setShowSetupView(false);
    setFavoriteOverrides({});

    if (!onStatsChange) {
      setUncontrolledStats(uidScope ? EMPTY_DYNAMIC_STATS : loadLocalDynamicStats(null));
    }
    if (!onDraftChange) {
      setUncontrolledDraft(INITIAL_DYNAMIC_DRAFT);
    }
  }, [uidScope, onDraftChange, onStatsChange]);

  const recordCloudSyncFailure = useCallback(
    (err: unknown, retryOp?: () => Promise<void>, expectedEpoch?: number, expectedScope?: string | null) => {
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
        if (pendingRetryOpsRef.current.length >= 20) {
          pendingRetryOpsRef.current.shift();
        }
        pendingRetryOpsRef.current.push(retryOp);
      }
    },
    []
  );

  const runTrackedFirestoreWrite = useCallback(
    async (
      op: () => Promise<void>,
      expectedEpoch: number,
      expectedScope: string | null
    ): Promise<boolean> => {
      if (!expectedScope || authEpochRef.current !== expectedEpoch || uidScopeRef.current !== expectedScope) {
        return false;
      }
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        await op();
        if (authEpochRef.current === expectedEpoch && uidScopeRef.current === expectedScope) {
          if (pendingRetryOpsRef.current.length === 0) {
            setCloudSyncStatus('synced');
            setCloudSyncError(null);
          }
        }
        return true;
      } catch (err) {
        recordCloudSyncFailure(err, op, expectedEpoch, expectedScope);
        return false;
      }
    },
    [recordCloudSyncFailure]
  );

  const refreshLibrary = useCallback(
    async (queryOverride?: SavedChallengeLibraryQuery) => {
      if (!authReady) return;
      libraryAbortRef.current?.abort();
      const controller = new AbortController();
      libraryAbortRef.current = controller;
      const epoch = authEpochRef.current;
      const scopeAtStart = uidScopeRef.current;

      const effectiveQuery = queryOverride ?? libraryQueryRef.current;
      setLibraryError(null);
      if (!scopeAtStart) {
        setCloudSyncStatus('idle');
        setCloudSyncError(null);
        setLibraryData(queryGuestChallengeLibrary(effectiveQuery));
        return;
      }
      setLibraryLoading(true);
      setCloudSyncStatus('syncing');
      setCloudSyncError(null);
      try {
        const token = await getFreshToken();
        if (
          controller.signal.aborted ||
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

        if (firestoreErr) {
          recordCloudSyncFailure(firestoreErr, undefined, epoch, scopeAtStart);
        }

        // Case 1: Active Firestore connection returned authoritative state
        if (firestoreLoaded) {
          const deletedSet = new Set(firestoreLoaded.deletedIds);
          deletedIdsRef.current = deletedSet;

          hydrationCacheRef.current.clear();
          for (const [docId, rawDoc] of Object.entries(firestoreLoaded.rawDocsById)) {
            hydrationCacheRef.current.set(docId, extractSavedChallengeHydration(rawDoc, docId));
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

          const byId = new Map<string, SavedChallengeSummary>(
            firestoreLoaded.summaries.map((s) => [s.challengeId, s])
          );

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
                const backendFresher =
                  (item.status === 'completed' && existing.status !== 'completed') ||
                  item.bestScore > existing.bestScore ||
                  item.attemptsCount > existing.attemptsCount;
                if (backendFresher) {
                  byId.set(item.challengeId, {
                    ...item,
                    favorite: existing.favorite || item.favorite,
                    replayCount: Math.max(existing.replayCount, item.replayCount),
                  });
                  reconcileToFirestoreIds.push({
                    id: item.challengeId,
                    isCompleted: item.status === 'completed',
                  });
                }
              }
            }
          }

          const mergedList = Array.from(byId.values());
          setRawLibrarySummaries(mergedList);
          setLibraryData(filterAndPaginateSavedSummaries(mergedList, effectiveQuery));

          // Enforce deletion tombstones on stale backend containers quietly
          for (const staleId of staleDeleteIds) {
            void deleteSavedChallengeFromServer(staleId, token).catch(() => {});
          }

          let syncHadPartialError = false;
          if (backendErr) {
            syncHadPartialError = true;
            recordCloudSyncFailure(backendErr, undefined, epoch, scopeAtStart);
          }

          // Backfill missing sealedScenario / completionProof on Firestore docs that exist in current container
          if (user && backendData) {
            const backendIdSet = new Set(backendData.items.map((i) => i.challengeId));
            const reconcileIdSet = new Set(reconcileToFirestoreIds.map((t) => t.id));
            const missingSealIds = mergedList
              .filter(
                (item) =>
                  Boolean(firestoreLoaded.rawDocsById[item.challengeId]) &&
                  backendIdSet.has(item.challengeId) &&
                  !reconcileIdSet.has(item.challengeId) &&
                  !deletedSet.has(item.challengeId) &&
                  (!firestoreLoaded.hasSealedById[item.challengeId] ||
                    (item.status === 'completed' && !firestoreLoaded.hasCompletionProofById[item.challengeId]))
              )
              .map((item) => item.challengeId)
              .slice(0, 25);

            if (missingSealIds.length > 0) {
              try {
                const sealed = await fetchMissingScenarioSeals(
                  missingSealIds,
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
                const backfillEntries = missingSealIds
                  .map((id) => ({
                    challengeId: id,
                    sealedScenario: !firestoreLoaded.hasSealedById[id]
                      ? (sealed.sealedById[id] ?? null)
                      : null,
                    completionProof: !firestoreLoaded.hasCompletionProofById[id]
                      ? (sealed.completionProofsById[id] ?? null)
                      : null,
                  }))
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
                await saveChallengeToFirestore(user, {
                  challenge: syncRes.challenge,
                  summary: syncRes.entry,
                  draftState: syncRes.draftState,
                  latestEvaluation: syncRes.latestEvaluation,
                  lastSubmittedAnswer: syncRes.lastSubmittedAnswer,
                  solutionBreakdown: target.isCompleted ? syncRes.solutionBreakdown : null,
                  attemptHistory: syncRes.attemptHistory,
                  completionProof: target.isCompleted ? (syncRes.completionProof ?? null) : null,
                });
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
          const filteredItems = backendData.items.filter(
            (item) => !deletedIdsRef.current.has(item.challengeId)
          );
          setRawLibrarySummaries(filteredItems);
          setLibraryData(filterAndPaginateSavedSummaries(filteredItems, effectiveQuery));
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
        setLibraryError(msg);
        setCloudSyncStatus('error');
        setCloudSyncError(msg);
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
    [authReady, getFreshToken, user, recordCloudSyncFailure]
  );

  const handleRetryCloudSync = useCallback(async () => {
    const epoch = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    if (!scopeAtStart || !user) return;
    const queued = pendingRetryOpsRef.current.splice(0, pendingRetryOpsRef.current.length);
    setCloudSyncStatus('syncing');
    setCloudSyncError(null);
    setLibraryError(null);

    // Force-refresh Firebase Auth user & ID token so any stale verification claim self-heals
    await getFreshToken(true).catch(() => null);
    if (authEpochRef.current !== epoch || uidScopeRef.current !== scopeAtStart) {
      return;
    }

    let failed = false;
    for (let i = 0; i < queued.length; i += 1) {
      const op = queued[i];
      try {
        await op();
      } catch (err) {
        failed = true;
        for (let j = i; j < queued.length; j += 1) {
          if (pendingRetryOpsRef.current.length < 20) {
            pendingRetryOpsRef.current.push(queued[j]);
          }
        }
        recordCloudSyncFailure(err, undefined, epoch, scopeAtStart);
        break;
      }
    }

    // Reconcile any active workspace challenge/draft that may have missed a cloud save
    if (
      !failed &&
      authEpochRef.current === epoch &&
      uidScopeRef.current === scopeAtStart &&
      user.emailVerified &&
      challenge?.challengeId &&
      !isReviewMode &&
      !challenge.isReplay
    ) {
      try {
        await saveChallengeToFirestore(user, {
          challenge,
          draftState: {
            answer,
            answerFormat,
            structuredReport,
            notes,
            bookmarkedEvidenceIds,
            markedLines,
          },
          latestEvaluation: evaluation ?? null,
          lastSubmittedAnswer: answer.trim() ? answer : null,
          solutionBreakdown: evaluation?.solutionBreakdown ?? null,
          attemptHistory,
          completionProof: evaluation?.completionProof ?? null,
        });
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
    challenge,
    isReviewMode,
    answer,
    answerFormat,
    structuredReport,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
    evaluation,
    attemptHistory,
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
      const [entResult, statsResult] = await Promise.allSettled([
        fetchAccountEntitlements(token, controller.signal),
        fetchDynamicStats(token, controller.signal),
      ]);
      if (
        controller.signal.aborted ||
        authEpochRef.current !== epoch ||
        uidScopeRef.current !== scopeAtStart
      ) {
        return;
      }
      if (entResult.status === 'fulfilled') {
        setEntitlement(entResult.value);
      }
      if (statsResult.status === 'fulfilled') {
        setDynamicStats(statsResult.value);
      } else {
        setDynamicStats(
          scopeAtStart ? loadLocalDynamicStats(scopeAtStart) : loadLocalDynamicStats(null)
        );
      }
    } catch {
      // Non-blocking quota & stats fetch
    }
  }, [authReady, getFreshToken, setDynamicStats]);

  useEffect(() => {
    void refreshDynamicMetadata();
  }, [refreshDynamicMetadata, uidScope]);

  // Initial / account-change authoritative library sync (never re-fetches per search/filter keystroke)
  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary, uidScope]);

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

  // Debounced auto-save for investigation drafts (works even when Gemini quota is exhausted)
  const draftSignature = useMemo(() => {
    if (!challenge || isReviewMode || challenge.isReplay || isCompleted) return null;
    return JSON.stringify({
      answer,
      answerFormat,
      structuredReport,
      notes,
      bookmarkedEvidenceIds,
      markedLines,
    });
  }, [
    challenge?.sessionId,
    challenge?.isReplay,
    isReviewMode,
    isCompleted,
    answer,
    answerFormat,
    structuredReport,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
  ]);

  useEffect(() => {
    if (!authReady || !challenge || !draftSignature || isReviewMode || challenge.isReplay || isCompleted) {
      return;
    }
    const scopeAtEffect = uidScope;
    const epochAtEffect = authEpochRef.current;
    const sessionIdAtEffect = challenge.sessionId;
    const challengeIdAtEffect = challenge.challengeId ?? null;
    const timer = window.setTimeout(() => {
      if (
        !isMountedRef.current ||
        authEpochRef.current !== epochAtEffect ||
        uidScopeRef.current !== scopeAtEffect ||
        activeSessionIdRef.current !== sessionIdAtEffect
      ) {
        return;
      }
      const payload = {
        answer,
        answerFormat,
        structuredReport,
        notes,
        bookmarkedEvidenceIds,
        markedLines,
      };
      if (scopeAtEffect && challengeIdAtEffect && challenge.savedToLibrary) {
        setDraftSyncState('saving');
        const opUser = user;
        const targetChallengeId = challengeIdAtEffect;
        void (async () => {
          let firestoreOk = false;
          if (opUser && opUser.emailVerified) {
            firestoreOk = await runTrackedFirestoreWrite(
              () => updateSavedChallengeDraftInFirestore(opUser, targetChallengeId, payload),
              epochAtEffect,
              scopeAtEffect
            );
          }
          let serverOk = false;
          try {
            const token = await getFreshToken();
            if (
              token &&
              isMountedRef.current &&
              authEpochRef.current === epochAtEffect &&
              uidScopeRef.current === scopeAtEffect &&
              activeChallengeIdRef.current === targetChallengeId
            ) {
              await saveChallengeDraftToServer(targetChallengeId, payload, token);
              serverOk = true;
            }
          } catch {
            // Backend draft cache may be absent on another environment; Firestore is authoritative
          }
          if (
            isMountedRef.current &&
            authEpochRef.current === epochAtEffect &&
            uidScopeRef.current === scopeAtEffect &&
            activeSessionIdRef.current === sessionIdAtEffect
          ) {
            setDraftSyncState(firestoreOk || serverOk ? 'saved' : 'idle');
          }
        })();
      } else if (!scopeAtEffect) {
        const localId = challengeIdAtEffect || sessionIdAtEffect;
        updateGuestChallengeDraft(localId, payload);
        setDraftSyncState('saved');
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    authReady,
    draftSignature,
    challenge,
    isReviewMode,
    isCompleted,
    uidScope,
    user,
    getFreshToken,
    runTrackedFirestoreWrite,
    answer,
    answerFormat,
    structuredReport,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
  ]);

  const scrollToEvaluation = () => {
    window.setTimeout(() => {
      evaluationRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    }, 40);
  };

  const isDifficultyAllowed =
    !entitlement || entitlement.allowedDifficulties.includes(difficulty);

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

  const formatCustomerGenerationError = (
    err: unknown
  ): { message: string; errorCode: string | null } => {
    if (err instanceof GenerateChallengeError) {
      if (err.status === 403) {
        return { message: err.message, errorCode: err.errorCode ?? null };
      }
      if (
        err.status === 429 &&
        /daily challenge limit|monthly challenge limit|rate limit exceeded|failed challenge generation/i.test(
          err.message
        )
      ) {
        return { message: err.message, errorCode: err.errorCode ?? null };
      }
      if (
        (err.errorCode === 'quality_gate_rejected' ||
          err.errorCode === 'generation_deadline_exceeded') &&
        err.fallbackAvailable
      ) {
        return {
          message: err.message,
          errorCode: err.errorCode,
        };
      }
      return {
        message: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
        errorCode: err.errorCode ?? null,
      };
    }
    return {
      message: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
      errorCode: null,
    };
  };

  const getSimpleLoadingStatus = (
    event: GenerationProgressEvent | null,
    selectedDifficulty: Difficulty
  ): { title: string; detail: string } => {
    switch (event?.stage) {
      case 'checking_pool':
        return {
          title: 'Finding a matching challenge...',
          detail: 'Checking for an unseen challenge that fits your selection.',
        };
      case 'designing_incident':
      case 'redesigning_incident':
        return {
          title: 'Generating a new challenge...',
          detail: 'Creating a tailored incident scenario.',
        };
      case 'generating_evidence':
        return {
          title: 'Preparing investigation evidence...',
          detail: 'Building realistic logs and system artifacts.',
        };
      case 'validating_deterministically':
      case 'solving_independently':
      case 'reviewing_accuracy':
      case 'correcting_inconsistencies':
      case 'revalidating_corrections':
        return {
          title: 'Validating challenge...',
          detail: 'Verifying technical accuracy before launch.',
        };
      case 'saving_challenge':
        return {
          title: 'Launching challenge...',
          detail: 'Almost ready.',
        };
      default:
        return {
          title: `Preparing your ${selectedDifficulty} challenge...`,
          detail: 'Finding or creating a validated scenario for your selection.',
        };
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
  };

  const handleGenerate = async () => {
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
    setHintError(null);
    setSubmitError(null);
    setConfirmViewSolution(false);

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

      const targetDomainLower = domainToRequest?.trim().toLowerCase() || '';
      const prioritizedEncounterSignatures = [...allEncounteredSignatures]
        .sort((a, b) => {
          const aDomain =
            targetDomainLower && a.domain.trim().toLowerCase() === targetDomainLower ? 1 : 0;
          const bDomain =
            targetDomainLower && b.domain.trim().toLowerCase() === targetDomainLower ? 1 : 0;
          if (aDomain !== bDomain) return bDomain - aDomain;
          const aDiff = a.difficulty === difficulty ? 1 : 0;
          const bDiff = b.difficulty === difficulty ? 1 : 0;
          if (aDiff !== bDiff) return bDiff - aDiff;
          return (b.seenAt || '').localeCompare(a.seenAt || '');
        })
        .slice(0, 90);

      const next = await generateDynamicChallengeStream(
        {
          difficulty,
          domain: domainToRequest,
          preferValidatedPool: true,
          ...(prioritizedEncounterSignatures.length > 0
            ? { encounteredSignatures: prioritizedEncounterSignatures }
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
      setActiveSection('generate');
      setDraftSyncState('idle');
      setActiveDraft((prev) => ({
        ...prev,
        selectedDomain:
          prev.selectedDomain === 'Random Domain' ? 'Any Domain' : prev.selectedDomain,
        challenge: next,
        answer: '',
        answerFormat: 'structured',
        structuredReport: { ...EMPTY_STRUCTURED_REPORT },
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
      setShowSetupView(false);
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
      // Keep the idempotency key only on uncertain timeout/504 so retrying replays a server-committed challenge without charging quota twice
      const keepIdempotencyKey =
        isTimeoutError(err) ||
        (err instanceof GenerateChallengeError && (err.status === 504 || err.status === 408));
      if (!keepIdempotencyKey) {
        pendingGenKeyRef.current = null;
      }
      soundFX.error();
      if (err instanceof GenerateChallengeError && err.status === 409) {
        setGenError(
          err.message || 'A challenge is already being prepared. Please wait a moment and try again.'
        );
        setGenErrorCode(err.errorCode ?? 'generation_in_progress');
        return;
      }
      const formatted = formatCustomerGenerationError(err);
      setGenError(formatted.message);
      setGenErrorCode(formatted.errorCode);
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
        attemptsCount: evaluation?.attemptsUsed ?? challenge?.attemptsUsed ?? 0,
        maxAttempts: evaluation?.maxAttempts ?? challenge?.maxAttempts ?? 3,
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
              attemptsCount: Math.max(
                baseSnap.attemptsCount,
                evaluation?.attemptsUsed ?? challenge.attemptsUsed ?? 0
              ),
              draftState: {
                answer,
                answerFormat,
                structuredReport,
                notes,
                bookmarkedEvidenceIds,
                markedLines,
              },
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
      answer,
      answerFormat,
      structuredReport,
      notes,
      bookmarkedEvidenceIds,
      markedLines,
    ]
  );

  const recoverExpiredDynamicSession = async (
    token: string | null,
    expectedChallengeId: string,
    isStale: () => boolean
  ): Promise<string | null> => {
    if (
      !challenge ||
      !user ||
      !token ||
      !challenge.challengeId ||
      challenge.challengeId !== expectedChallengeId ||
      !challenge.savedToLibrary ||
      isStale()
    ) {
      return null;
    }
    const isReplayTarget = Boolean(challenge.isReplay);
    let data;
    try {
      data = isReplayTarget
        ? await replaySavedChallenge(expectedChallengeId, token)
        : await resumeSavedChallenge(expectedChallengeId, token);
    } catch (err) {
      if (isStale()) return null;
      if (err instanceof DynamicChallengeApiError && (err.status === 404 || err.status === 410)) {
        const rehydrate = await getLiveRehydrationPayload(expectedChallengeId);
        if (isStale() || !rehydrate) throw err;
        data = isReplayTarget
          ? await replaySavedChallenge(expectedChallengeId, token, rehydrate)
          : await resumeSavedChallenge(expectedChallengeId, token, rehydrate);
      } else {
        throw err;
      }
    }
    if (isStale() || activeChallengeIdRef.current !== expectedChallengeId) {
      return null;
    }
    const freshSessionId = data.challenge.sessionId;
    setActiveDraft((prev) =>
      prev.challenge && prev.challenge.challengeId === expectedChallengeId
        ? {
            ...prev,
            challenge: {
              ...prev.challenge,
              sessionId: freshSessionId,
              ...(data.challenge.sealedScenario
                ? { sealedScenario: data.challenge.sealedScenario }
                : {}),
            },
          }
        : prev
    );
    return freshSessionId;
  };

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
    let expectedSessionId = challenge.sessionId;
    const isStale = () =>
      !isMountedRef.current ||
      hintOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      activeSessionIdRef.current !== expectedSessionId ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);

    const hintFingerprint = `${expectedSessionId}|${challenge.hintsRevealed}`;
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
      if (isStale()) return;
      let res;
      try {
        res = await revealDynamicChallengeHint(expectedSessionId, token, { idempotencyKey });
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && (err.status === 410 || err.status === 404)) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverExpiredDynamicSession(token, expectedChallengeId, isStale);
          if (!freshSessionId) throw err;
          if (
            !isMountedRef.current ||
            hintOpIdRef.current !== opId ||
            authEpochRef.current !== epochAtStart ||
            uidScopeRef.current !== scopeAtStart ||
            activeChallengeIdRef.current !== expectedChallengeId
          ) {
            return;
          }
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
        prev.challenge && prev.challenge.sessionId === expectedSessionId
          ? {
              ...prev,
              challenge: {
                ...prev.challenge,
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

  const getEffectiveSubmissionAnswer = () => composeStructuredReport(structuredReport);

  const performSubmit = async () => {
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
    const trimmed = getEffectiveSubmissionAnswer();
    if (!trimmed) {
      soundFX.error();
      setSubmitError('Write your investigation findings before submitting.');
      return;
    }

    const opId = ++submitOpIdRef.current;
    const epochAtStart = authEpochRef.current;
    const scopeAtStart = uidScopeRef.current;
    const expectedChallengeId = challenge.challengeId ?? null;
    const attemptsBeforeSubmit = challenge.attemptsUsed ?? 0;
    let expectedSessionId = challenge.sessionId;
    const isStale = () =>
      !isMountedRef.current ||
      submitOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      activeSessionIdRef.current !== expectedSessionId ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);

    const submitFingerprint = `${expectedSessionId}|${attemptsBeforeSubmit}|${trimmed}`;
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
      if (isStale()) return;
      let result: DynamicChallengeEvaluation;
      try {
        result = await submitDynamicChallengeAnswer(
          expectedSessionId,
          { answer: trimmed },
          token,
          { idempotencyKey }
        );
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && (err.status === 410 || err.status === 404)) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverExpiredDynamicSession(token, expectedChallengeId, isStale);
          if (!freshSessionId) throw err;
          if (
            !isMountedRef.current ||
            submitOpIdRef.current !== opId ||
            authEpochRef.current !== epochAtStart ||
            uidScopeRef.current !== scopeAtStart ||
            activeChallengeIdRef.current !== expectedChallengeId
          ) {
            return;
          }
          expectedSessionId = freshSessionId;
          activeSessionIdRef.current = freshSessionId;
          result = await submitDynamicChallengeAnswer(
            freshSessionId,
            { answer: trimmed },
            token,
            { idempotencyKey }
          );
        } else if (
          (isTimeoutError(err) ||
            (err instanceof DynamicChallengeApiError && (err.status === 504 || err.status === 408))) &&
          token &&
          expectedChallengeId &&
          challenge.savedToLibrary &&
          !challenge.isReplay
        ) {
          // Uncertain timeout outcome: check server-authoritative saved record before failing
          const synced = await syncSavedChallengeFromServer(expectedChallengeId, token).catch(() => null);
          if (isStale()) return;
          if (
            synced?.latestEvaluation &&
            (synced.entry.attemptsCount > attemptsBeforeSubmit || synced.entry.status === 'completed')
          ) {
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
      setModifiedAfterEvalKeys([]);
      setActiveDraft((prev) =>
        prev.challenge && prev.challenge.sessionId === expectedSessionId
          ? {
              ...prev,
              evaluation: result,
              challenge: {
                ...prev.challenge,
                attemptsUsed: result.attemptsUsed ?? (prev.challenge.attemptsUsed ?? 0) + 1,
                maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
                attemptsRemaining: result.attemptsRemaining ?? 0,
              },
            }
          : prev
      );

      if (!scopeAtStart) {
        recordGuestChallengeEvaluation(
          challenge.challengeId || challenge.sessionId,
          trimmed,
          result
        );
      } else if (user && user.emailVerified && challenge.challengeId && !challenge.isReplay) {
        const targetId = challenge.challengeId;
        const updatedChallenge = {
          ...challenge,
          attemptsUsed: result.attemptsUsed ?? (challenge.attemptsUsed ?? 0) + 1,
          maxAttempts: result.maxAttempts ?? challenge.maxAttempts ?? 3,
          attemptsRemaining: result.attemptsRemaining ?? 0,
        };
        const completedNow = Boolean(
          result.completed || result.gaveUp || result.canRetry === false
        );
        const nowIso = new Date().toISOString();
        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === targetId
                  ? {
                      ...item,
                      status: completedNow ? 'completed' : item.status,
                      solved: item.solved || Boolean(result.correct),
                      gaveUp: item.gaveUp || Boolean(result.gaveUp),
                      solutionUnlocked:
                        item.solutionUnlocked ||
                        Boolean(completedNow && result.solutionBreakdown),
                      bestScore: Math.max(item.bestScore, result.score ?? 0),
                      bestScorePercent: Math.max(item.bestScorePercent, result.scorePercent ?? 0),
                      attemptsCount: Math.max(item.attemptsCount, updatedChallenge.attemptsUsed),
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
            completionProof: result.completionProof ?? cachedHydration.completionProof,
            clientSnapshot: {
              ...cachedHydration.clientSnapshot,
              status: completedNow ? 'completed' : cachedHydration.clientSnapshot.status,
              solved: cachedHydration.clientSnapshot.solved || Boolean(result.correct),
              gaveUp: cachedHydration.clientSnapshot.gaveUp || Boolean(result.gaveUp),
              solutionUnlocked:
                cachedHydration.clientSnapshot.solutionUnlocked ||
                Boolean(completedNow && result.solutionBreakdown),
              bestScore: Math.max(cachedHydration.clientSnapshot.bestScore, result.score ?? 0),
              bestScorePercent: Math.max(
                cachedHydration.clientSnapshot.bestScorePercent,
                result.scorePercent ?? 0
              ),
              attemptsCount: Math.max(
                cachedHydration.clientSnapshot.attemptsCount,
                updatedChallenge.attemptsUsed
              ),
              lastPlayedAt: nowIso,
              completedAt: completedNow
                ? cachedHydration.clientSnapshot.completedAt ?? nowIso
                : cachedHydration.clientSnapshot.completedAt,
              latestEvaluation: result,
              lastSubmittedAnswer: trimmed,
            },
          });
        }
        void runTrackedFirestoreWrite(
          () =>
            saveChallengeToFirestore(user, {
              challenge: updatedChallenge,
              latestEvaluation: result,
              lastSubmittedAnswer: trimmed,
              solutionBreakdown: result.solutionBreakdown ?? null,
              completionProof: result.completionProof ?? null,
            }),
          epochAtStart,
          scopeAtStart
        );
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
            : `${rawMessage} Your answer has been preserved so you can retry without losing an attempt.`
          : 'Unable to evaluate your answer right now. Your answer has been preserved so you can retry without losing an attempt.'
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
    let expectedSessionId = challenge.sessionId;
    const isStale = () =>
      !isMountedRef.current ||
      solutionOpIdRef.current !== opId ||
      authEpochRef.current !== epochAtStart ||
      uidScopeRef.current !== scopeAtStart ||
      activeSessionIdRef.current !== expectedSessionId ||
      (expectedChallengeId !== null && activeChallengeIdRef.current !== expectedChallengeId);

    const giveUpFingerprint = `${expectedSessionId}|giveup`;
    const idempotencyKey =
      pendingGiveUpKeyRef.current?.fingerprint === giveUpFingerprint
        ? pendingGiveUpKeyRef.current.key
        : generateIdempotencyKey('dgive');
    pendingGiveUpKeyRef.current = { fingerprint: giveUpFingerprint, key: idempotencyKey };

    soundFX.click();
    viewingSolutionRef.current = true;
    setConfirmViewSolution(false);
    setViewingSolution(true);
    setSubmitError(null);

    try {
      const token = scopeAtStart ? await getFreshToken() : null;
      if (isStale()) return;
      let result: DynamicChallengeEvaluation;
      try {
        result = await giveUpDynamicChallenge(expectedSessionId, token, { idempotencyKey });
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && (err.status === 410 || err.status === 404)) {
          if (isStale() || !expectedChallengeId) throw err;
          const freshSessionId = await recoverExpiredDynamicSession(token, expectedChallengeId, isStale);
          if (!freshSessionId) throw err;
          if (
            !isMountedRef.current ||
            solutionOpIdRef.current !== opId ||
            authEpochRef.current !== epochAtStart ||
            uidScopeRef.current !== scopeAtStart ||
            activeChallengeIdRef.current !== expectedChallengeId
          ) {
            return;
          }
          expectedSessionId = freshSessionId;
          activeSessionIdRef.current = freshSessionId;
          result = await giveUpDynamicChallenge(freshSessionId, token, { idempotencyKey });
        } else {
          throw err;
        }
      }
      if (isStale()) return;
      pendingGiveUpKeyRef.current = null;
      setActiveDraft((prev) =>
        prev.challenge && prev.challenge.sessionId === expectedSessionId
          ? {
              ...prev,
              evaluation: result,
              challenge: {
                ...prev.challenge,
                attemptsUsed: result.attemptsUsed ?? prev.challenge.attemptsUsed ?? 0,
                maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
                attemptsRemaining: 0,
              },
            }
          : prev
      );

      if (!scopeAtStart) {
        recordGuestChallengeEvaluation(
          challenge.challengeId || challenge.sessionId,
          '',
          result
        );
      } else if (user && user.emailVerified && challenge.challengeId && !challenge.isReplay) {
        const targetId = challenge.challengeId;
        const updatedChallenge = {
          ...challenge,
          attemptsUsed: result.attemptsUsed ?? challenge.attemptsUsed ?? 0,
          maxAttempts: result.maxAttempts ?? challenge.maxAttempts ?? 3,
          attemptsRemaining: 0,
        };
        const nowIso = new Date().toISOString();
        setRawLibrarySummaries((prev) =>
          prev
            ? prev.map((item) =>
                item.challengeId === targetId
                  ? {
                      ...item,
                      status: 'completed',
                      gaveUp: true,
                      solutionUnlocked: Boolean(result.solutionBreakdown),
                      attemptsCount: Math.max(item.attemptsCount, updatedChallenge.attemptsUsed),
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
            completionProof: result.completionProof ?? cachedHydration.completionProof,
            clientSnapshot: {
              ...cachedHydration.clientSnapshot,
              status: 'completed',
              gaveUp: true,
              solutionUnlocked: Boolean(result.solutionBreakdown),
              attemptsCount: Math.max(
                cachedHydration.clientSnapshot.attemptsCount,
                updatedChallenge.attemptsUsed
              ),
              lastPlayedAt: nowIso,
              completedAt: cachedHydration.clientSnapshot.completedAt ?? nowIso,
              latestEvaluation: result,
            },
          });
        }
        void runTrackedFirestoreWrite(
          () =>
            saveChallengeToFirestore(user, {
              challenge: updatedChallenge,
              latestEvaluation: result,
              solutionBreakdown: result.solutionBreakdown ?? null,
              completionProof: result.completionProof ?? null,
            }),
          epochAtStart,
          scopeAtStart
        );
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
      const localRec = getGuestChallengeRecord(challengeId);
      if (!localRec) {
        setLibraryError('This temporary browser challenge is no longer available.');
        return;
      }
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const resumedGuestAnswer = localRec.draftState?.answer ?? localRec.lastSubmittedAnswer ?? '';
      const resumedGuestReport = hydrateStructuredReportFromAnswer(
        resumedGuestAnswer,
        localRec.draftState?.structuredReport
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer: composeStructuredReport(resumedGuestReport) || resumedGuestAnswer,
        answerFormat: 'structured',
        structuredReport: resumedGuestReport,
        notes: localRec.draftState?.notes ?? '',
        bookmarkedEvidenceIds: localRec.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: localRec.draftState?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: false,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setShowSetupView(false);
      setActiveSection('generate');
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
    setBusyChallengeId(challengeId);
    setBusyAction('resume');
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to resume saved challenges.');
      let data: ResumeChallengeResponse;
      try {
        data = await resumeSavedChallenge(challengeId, token);
        if (user.emailVerified) {
          void runTrackedFirestoreWrite(
            () =>
              saveChallengeToFirestore(user, {
                challenge: data.challenge,
                summary: data.entry,
                draftState: data.draftState,
                latestEvaluation: data.latestEvaluation,
                lastSubmittedAnswer: data.lastSubmittedAnswer,
                attemptHistory: data.attemptHistory,
              }),
            epochAtStart,
            scopeAtStart
          );
        }
      } catch (serverErr) {
        const hydration =
          hydrationCacheRef.current.get(challengeId) ??
          (user.emailVerified
            ? await getSavedChallengeHydrationFromFirestore(user, challengeId).catch(() => null)
            : null);
        if (hydration && !hydrationCacheRef.current.has(challengeId)) {
          hydrationCacheRef.current.set(challengeId, hydration);
        }
        if (hydration?.sealedScenario) {
          try {
            data = await resumeSavedChallenge(challengeId, token, {
              sealedScenario: hydration.sealedScenario,
              clientSnapshot: hydration.clientSnapshot,
            });
          } catch {
            data = {
              challenge: hydration.reviewResponse.challenge,
              draftState: hydration.reviewResponse.draftState,
              latestEvaluation: hydration.reviewResponse.latestEvaluation,
              lastSubmittedAnswer: hydration.reviewResponse.lastSubmittedAnswer,
              attemptHistory: hydration.reviewResponse.attemptHistory,
              entry: hydration.reviewResponse.entry,
            };
          }
        } else if (hydration) {
          data = {
            challenge: hydration.reviewResponse.challenge,
            draftState: hydration.reviewResponse.draftState,
            latestEvaluation: hydration.reviewResponse.latestEvaluation,
            lastSubmittedAnswer: hydration.reviewResponse.lastSubmittedAnswer,
            attemptHistory: hydration.reviewResponse.attemptHistory,
            entry: hydration.reviewResponse.entry,
          };
        } else {
          throw serverErr;
        }
      }
      if (!isCurrentLibOp()) return;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const resumedAnswer = data.draftState?.answer ?? data.lastSubmittedAnswer ?? '';
      const resumedReport = hydrateStructuredReportFromAnswer(
        resumedAnswer,
        data.draftState?.structuredReport
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: composeStructuredReport(resumedReport) || resumedAnswer,
        answerFormat: 'structured',
        structuredReport: resumedReport,
        notes: data.draftState?.notes ?? '',
        bookmarkedEvidenceIds: data.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: data.draftState?.markedLines ?? {},
        evaluation: data.latestEvaluation,
        isReviewMode: false,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setShowSetupView(false);
      setDraftSyncState('idle');
      setActiveSection('generate');
    } catch (err) {
      if (!isCurrentLibOp()) return;
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to resume saved challenge.');
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
      }
    }
  };

  const handleReplayFromLibrary = async (challengeId: string) => {
    soundFX.click();
    setLibraryError(null);
    setGenError(null);
    setSubmitError(null);
    setHintError(null);

    if (!user) {
      onRequestSignIn();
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
    setBusyChallengeId(challengeId);
    setBusyAction('replay');
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to replay saved challenges.');
      let data: ReplayChallengeResponse;
      try {
        data = await replaySavedChallenge(challengeId, token);
      } catch (serverErr) {
        const hydration =
          hydrationCacheRef.current.get(challengeId) ??
          (user.emailVerified
            ? await getSavedChallengeHydrationFromFirestore(user, challengeId).catch(() => null)
            : null);
        if (hydration?.sealedScenario) {
          data = await replaySavedChallenge(challengeId, token, {
            sealedScenario: hydration.sealedScenario,
            clientSnapshot: hydration.clientSnapshot,
          });
        } else {
          throw serverErr;
        }
      }
      if (!isCurrentLibOp()) return;
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      if (user.emailVerified) {
        void runTrackedFirestoreWrite(
          () => recordSavedChallengeReplayInFirestore(user, challengeId, data.entry.replayCount),
          epochAtStart,
          scopeAtStart
        );
      }
      setRawLibrarySummaries((prev) =>
        prev
          ? prev.map((item) =>
              item.challengeId === challengeId
                ? { ...item, replayCount: data.entry.replayCount, lastPlayedAt: data.entry.lastPlayedAt }
                : item
            )
          : prev
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: '',
        answerFormat: 'structured',
        structuredReport: { ...EMPTY_STRUCTURED_REPORT },
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        evaluation: null,
        isReviewMode: false,
        reviewEntry: data.entry,
        attemptHistory: [],
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setShowSetupView(false);
      setDraftSyncState('idle');
      setActiveSection('generate');
    } catch (err) {
      if (!isCurrentLibOp()) return;
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to replay saved challenge.');
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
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
      const localRec = getGuestChallengeRecord(challengeId);
      if (!localRec) {
        setLibraryError('This temporary browser challenge is no longer available.');
        return;
      }
      pendingSubmitKeyRef.current = null;
      pendingHintKeyRef.current = null;
      pendingGiveUpKeyRef.current = null;
      const reviewedGuestAnswer = localRec.draftState?.answer ?? localRec.lastSubmittedAnswer ?? '';
      const reviewedGuestReport = hydrateStructuredReportFromAnswer(
        reviewedGuestAnswer,
        localRec.draftState?.structuredReport
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer: composeStructuredReport(reviewedGuestReport) || reviewedGuestAnswer,
        answerFormat: 'structured',
        structuredReport: reviewedGuestReport,
        notes: localRec.draftState?.notes ?? '',
        bookmarkedEvidenceIds: localRec.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: localRec.draftState?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: true,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setShowSetupView(false);
      setActiveSection('generate');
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
    setBusyChallengeId(challengeId);
    setBusyAction('review');
    try {
      const token = await getFreshToken();
      if (!isCurrentLibOp()) return;
      if (!token) throw new Error('Sign in to review saved challenges.');
      let data: ReviewChallengeResponse;
      try {
        data = await reviewSavedChallenge(challengeId, token);
        if (user.emailVerified) {
          void runTrackedFirestoreWrite(
            () =>
              saveChallengeToFirestore(user, {
                challenge: data.challenge,
                summary: data.entry,
                draftState: data.draftState,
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
      } catch (serverErr) {
        const hydration =
          hydrationCacheRef.current.get(challengeId) ??
          (user.emailVerified
            ? await getSavedChallengeHydrationFromFirestore(user, challengeId).catch(() => null)
            : null);
        if (hydration && !hydrationCacheRef.current.has(challengeId)) {
          hydrationCacheRef.current.set(challengeId, hydration);
        }
        if (hydration?.sealedScenario) {
          try {
            data = await reviewSavedChallenge(challengeId, token, {
              sealedScenario: hydration.sealedScenario,
              completionProof: hydration.completionProof,
              clientSnapshot: hydration.clientSnapshot,
            });
          } catch {
            data = hydration.reviewResponse;
          }
        } else if (hydration) {
          data = hydration.reviewResponse;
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
            feedback: 'Archived investigation review loaded from your saved library.',
            keyPointsCovered: [],
            keyPointsMissed: [],
            attemptsUsed: data.entry.attemptsCount,
            maxAttempts: data.entry.maxAttempts,
            attemptsRemaining: 0,
            canRetry: false,
            completed: true,
            gaveUp: data.entry.gaveUp,
            solutionBreakdown: data.solutionBreakdown,
            alreadySubmitted: true,
            ...(data.completionProof ? { completionProof: data.completionProof } : {}),
          }
        : null;

      const reviewedAnswer = data.draftState?.answer ?? data.lastSubmittedAnswer ?? '';
      const reviewedReport = hydrateStructuredReportFromAnswer(
        reviewedAnswer,
        data.draftState?.structuredReport
      );
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: composeStructuredReport(reviewedReport) || reviewedAnswer,
        answerFormat: 'structured',
        structuredReport: reviewedReport,
        notes: data.draftState?.notes ?? '',
        bookmarkedEvidenceIds: data.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: data.draftState?.markedLines ?? {},
        evaluation: evaluationWithSolution,
        isReviewMode: true,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setEvidenceView('evidence');
      setShowSetupView(false);
      setActiveSection('generate');
    } catch (err) {
      if (!isCurrentLibOp()) return;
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
      if (!token || authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) return;
      let firestoreOk = true;
      if (opUser.emailVerified) {
        firestoreOk = await runTrackedFirestoreWrite(
          () => toggleSavedChallengeFavoriteInFirestore(opUser, challengeId, favorite),
          epochAtStart,
          scopeAtStart
        );
      }
      try {
        await toggleSavedChallengeFavorite(challengeId, favorite, token);
      } catch (serverErr) {
        if (!firestoreOk) throw serverErr;
      }
      if (authEpochRef.current === epochAtStart && uidScopeRef.current === scopeAtStart && !opUser.emailVerified) {
        void refreshLibrary();
      }
    } catch (err) {
      if (authEpochRef.current !== epochAtStart || uidScopeRef.current !== scopeAtStart) return;
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to update favorite status.');
    }
  };

  const handleDeleteFromLibrary = async (challengeId: string) => {
    soundFX.click();
    const tutorKey = buildDynamicTutorThreadKey(challengeId);
    if (!user) {
      deleteGuestChallenge(challengeId);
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
    setBusyChallengeId(challengeId);
    setBusyAction('delete');
    try {
      const token = await getFreshToken();
      if (!token || !isCurrentLibOp()) return;

      if (opUser.emailVerified) {
        setCloudSyncStatus('syncing');
        setCloudSyncError(null);
        try {
          const nextDeleted = await deleteSavedChallengeFromFirestore(opUser, challengeId);
          for (const dId of nextDeleted) {
            deletedIdsRef.current.add(dId);
          }
          deletedIdsRef.current.add(challengeId);
          if (pendingRetryOpsRef.current.length === 0) {
            setCloudSyncStatus('synced');
          }
        } catch (fsErr) {
          recordCloudSyncFailure(
            fsErr,
            async () => {
              await deleteSavedChallengeFromFirestore(opUser, challengeId);
            },
            epochAtStart,
            scopeAtStart
          );
          throw fsErr;
        }
      }

      // Clean up server cache in background/best-effort (a 404 from another container is expected and safe)
      try {
        await deleteSavedChallengeFromServer(challengeId, token);
      } catch (serverErr) {
        if (!(serverErr instanceof DynamicChallengeApiError && serverErr.status === 404)) {
          // Non-fatal if Firestore tombstone succeeded; refreshLibrary will clean up later
        }
      }

      if (!isCurrentLibOp()) return;
      hydrationCacheRef.current.delete(challengeId);
      setRawLibrarySummaries((prev) =>
        prev ? prev.filter((item) => item.challengeId !== challengeId) : prev
      );
      clearLocalTutorThread(tutorKey, opUser.uid);
      if (opUser.emailVerified) {
        void runTrackedFirestoreWrite(
          () => deleteTutorThreadFromFirestore(opUser, tutorKey),
          epochAtStart,
          scopeAtStart
        );
      }
      if (challenge?.challengeId === challengeId) {
        setActiveDraft((prev) => ({
          ...prev,
          challenge: prev.challenge
            ? { ...prev.challenge, savedToLibrary: false }
            : prev.challenge,
        }));
      }
    } catch (err) {
      if (!isCurrentLibOp()) return;
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to delete saved challenge.');
    } finally {
      if (isCurrentLibOp()) {
        setBusyChallengeId(null);
        setBusyAction(null);
      }
    }
  };

  const handleToggleBookmark = (evidenceId: string) => {
    setActiveDraft((prev) => {
      const current = prev.bookmarkedEvidenceIds ?? [];
      const next = current.includes(evidenceId)
        ? current.filter((id) => id !== evidenceId)
        : [...current, evidenceId];
      return { ...prev, bookmarkedEvidenceIds: next };
    });
  };

  const handleToggleMarkLine = (artifactId: string, lineNumber: number) => {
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
      setShowTutor(false);
    }
  };

  const maxAttempts = evaluation?.maxAttempts ?? challenge?.maxAttempts ?? 3;
  const attemptsUsed = evaluation?.attemptsUsed ?? challenge?.attemptsUsed ?? 0;
  const attemptsRemaining =
    evaluation?.attemptsRemaining ??
    challenge?.attemptsRemaining ??
    Math.max(0, maxAttempts - attemptsUsed);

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

  const isShowingActiveChallenge = Boolean(
    activeSection === 'generate' && challenge && !showSetupView
  );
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
  const currentAnswerLength = getEffectiveSubmissionAnswer().length;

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

  const activeHeaderMetaItems: ChallengeHeaderMetaItem[] = challenge
    ? [
        {
          id: 'attempts',
          label: isReviewMode
            ? `Review · ${attemptsUsed}/${maxAttempts} attempts`
            : isCompleted
              ? `Completed · ${attemptsUsed}/${maxAttempts} attempts`
              : `Attempts remaining: ${attemptsRemaining}/${maxAttempts}`,
          tone: 'mono',
        },
        ...(challenge.isOfflinePractice || challenge.servedFromFallbackPool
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
    ? draftSyncState === 'saved' && !isReviewMode && !challenge.isReplay
      ? 'Draft saved'
      : challenge.savedToLibrary && !isReviewMode && !(user && user.emailVerified && cloudSyncStatus !== 'idle')
        ? 'Saved'
        : !user && guestSavedFlag === 'saved' && !isReviewMode
          ? 'Saved locally'
          : null
    : null;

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
              setActiveSection('library');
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
              <strong className="text-sky-950 dark:text-sky-200">Unranked Challenge Replay:</strong> Replaying saved scenario. Original best score remains preserved.
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveSection('library');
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
          <span className="font-medium text-emerald-800 dark:text-emerald-200 inline-flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            Completed Investigation Review (Archived — No AI Quota Used)
          </span>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {user && challenge.challengeId && (
              <button
                type="button"
                onClick={() => void handleReplayFromLibrary(challenge.challengeId!)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-md transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Replay Challenge
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveSection('library');
              }}
              className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-md transition-colors whitespace-nowrap"
            >
              Back to Library
            </button>
          </div>
        </div>
      )}

      {(challenge.isOfflinePractice || challenge.servedFromFallbackPool) && (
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

  const mappedAttemptHistory = attemptHistory.map((item) => ({
    attemptNumber: item.attemptNumber,
    scorePercent: item.evaluation.scorePercent ?? 0,
    statusLabel: `${item.runMode === 'replay' ? 'Replay Challenge' : 'Primary Run'} (${item.evaluation.score} pts)`,
    submittedAnswer: item.submittedAnswer,
  }));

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
            setActiveSection('library');
            void refreshLibrary();
          }}
          secondaryBreadcrumb={
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowSetupView(true);
                }}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
              >
                <span>Setup</span>
              </button>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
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
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setShowHeaderMenu(false);
                      setShowSetupView(true);
                    }}
                    className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <Plus className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    New Challenge Setup
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setShowHeaderMenu(false);
                      setActiveSection('library');
                      void refreshLibrary();
                    }}
                    className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                    Open Challenge Library
                  </button>

                  {!isCompleted && (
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

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      setShowHeaderMenu(false);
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
        /* Setup / Library Compact Top Header */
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
                {challenge && showSetupView && activeSection === 'generate' && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setShowSetupView(false);
                      }}
                      className="font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-500 dark:hover:text-sky-300 transition-colors"
                    >
                      Return to Active Challenge →
                    </button>
                  </>
                )}
              </div>

              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                Dynamic Challenge Mode · Train Your Skills
              </h1>
            </div>

            {user && user.emailVerified && cloudSyncStatus !== 'idle' && (
              <div className="flex items-center gap-1.5">
                <span
                  title={`Firebase project ${firebaseIdentity.projectId} (${firebaseIdentity.firestoreDatabaseId})`}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border ${
                    cloudSyncStatus === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/35 border-rose-300 dark:border-rose-700/60 text-rose-700 dark:text-rose-200'
                      : cloudSyncStatus === 'syncing'
                        ? 'bg-sky-50 dark:bg-slate-900 border-sky-300 dark:border-sky-500/40 text-sky-700 dark:text-sky-300'
                        : 'bg-emerald-50/70 dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-emerald-700 dark:text-emerald-300/90'
                  }`}
                >
                  {cloudSyncStatus === 'syncing' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Cloud Syncing…</span>
                    </>
                  ) : cloudSyncStatus === 'error' ? (
                    <>
                      <CloudOff className="w-3.5 h-3.5" />
                      <span>Sync Failed</span>
                    </>
                  ) : (
                    <>
                      <Cloud className="w-3.5 h-3.5" />
                      <span>Cloud Synced</span>
                    </>
                  )}
                </span>
                {cloudSyncStatus === 'error' && (
                  <button
                    type="button"
                    onClick={() => void handleRetryCloudSync()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-semibold bg-rose-500/15 dark:bg-rose-500/20 hover:bg-rose-500/25 dark:hover:bg-rose-500/30 border border-rose-500/40 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Primary Setup vs Challenge Library Switcher */}
          <nav
            aria-label="Dynamic Challenge Mode sections"
            className="grid grid-cols-2 sm:inline-flex w-full sm:w-auto items-center p-1 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl gap-1"
          >
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setActiveSection('generate');
              }}
              aria-pressed={activeSection === 'generate'}
              className={`min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 min-h-[40px] text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                activeSection === 'generate'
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
                setActiveSection('library');
                void refreshLibrary();
              }}
              aria-pressed={activeSection === 'library'}
              className={`min-w-0 inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2 min-h-[40px] text-xs sm:text-sm font-semibold rounded-lg transition-colors ${
                activeSection === 'library'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white/70 dark:hover:bg-slate-800/70'
              }`}
            >
              <FolderArchive className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="truncate">Challenge Library</span>
              <span
                className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded shrink-0 ${
                  activeSection === 'library'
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
      {activeSection === 'library' ? (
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
          onReview={(id) => void handleReviewFromLibrary(id)}
          onToggleFavorite={(id, fav) => void handleToggleLibraryFavorite(id, fav)}
          onDelete={(id) => void handleDeleteFromLibrary(id)}
          onGoToGenerator={() => {
            soundFX.click();
            setShowSetupView(true);
            setActiveSection('generate');
          }}
          onRequestSignIn={onRequestSignIn}
          busyChallengeId={busyChallengeId}
          busyAction={busyAction}
        />
      ) : !isShowingActiveChallenge ? (
        /* SECTION 2: STREAMLINED DYNAMIC CHALLENGE SETUP */
        <div className="max-w-3xl space-y-5">
          {/* Prominent Quota / Access Warning ONLY when relevant */}
          {showQuotaWarning && (
            <div
              role="alert"
              className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950 dark:text-amber-100"
            >
              <span>
                {!isDifficultyAllowed
                  ? `${difficulty} difficulty requires a signed-in account. Switch to Easy/Medium or sign in free.`
                  : monthlyQuotaDepleted
                    ? `Monthly generation quota reached (${entitlement?.monthlyUsed ?? 0}/${entitlement?.monthlyLimit ?? 0} used this month). Resume or replay saved scenarios in your Challenge Library.`
                    : dailyQuotaDepleted
                      ? 'Daily generation quota reached. Resume or replay saved scenarios in your Challenge Library, or try again tomorrow.'
                      : `Monthly generation limit approaching (${monthlyRemaining ?? 0} of ${entitlement?.monthlyLimit ?? 0} remaining this month).`}
              </span>
              {!user && (
                <button
                  type="button"
                  onClick={onRequestSignIn}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Sign In Free
                </button>
              )}
            </div>
          )}

          {/* Focused Challenge Configuration Card */}
          <section
            aria-label="Challenge configuration"
            className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-5"
          >
            {/* Difficulty Selector */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">Difficulty</span>
                <span className="text-xs text-slate-600 dark:text-slate-400">
                  {DIFFICULTY_METADATA[difficulty].artifactsRange} · {DIFFICULTY_METADATA[difficulty].summary}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                {DIFFICULTIES.map((level) => {
                  const locked =
                    entitlement && !entitlement.allowedDifficulties.includes(level);
                  return (
                    <button
                      key={level}
                      type="button"
                      disabled={generating}
                      onClick={() => {
                        soundFX.click();
                        setActiveDraft((prev) => ({ ...prev, difficulty: level }));
                      }}
                      className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[42px] sm:min-h-[38px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        difficulty === level
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : locked
                            ? 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {locked && <Lock className="w-3 h-3" />}
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Security Domain Picker */}
            <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="dynamic-domain-select" className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Security Domain
                </label>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {ALL_DYNAMIC_DOMAINS.length} specializations
                </span>
              </div>

              {/* Compact Category Filter Strip */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => handleSelectCategory('all')}
                  className={`px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    selectedCategoryId === 'all'
                      ? 'bg-sky-500/15 border-sky-500/60 text-sky-700 dark:text-sky-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  All Categories
                </button>
                {DYNAMIC_DOMAIN_CATEGORIES.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    disabled={generating}
                    onClick={() => handleSelectCategory(category.id)}
                    className={`px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      selectedCategoryId === category.id
                        ? 'bg-sky-500/15 border-sky-500/60 text-sky-700 dark:text-sky-300'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {category.shortLabel}
                  </button>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <div className="flex-1 min-w-0">
                  <select
                    id="dynamic-domain-select"
                    aria-label="Cybersecurity Domain"
                    value={effectiveSelectedDomain}
                    disabled={generating}
                    onChange={(e) => {
                      const nextDomain = e.target.value;
                      setActiveDraft((prev) => ({ ...prev, selectedDomain: nextDomain }));
                    }}
                    className="w-full px-3 py-2.5 min-h-[44px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500"
                  >
                    <option value="Any Domain">
                      {selectedCategoryId === 'all'
                        ? 'Any Domain — Auto-select across All Categories'
                        : `Any Domain — Auto-select in ${
                            DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === selectedCategoryId)
                              ?.shortLabel ?? 'Category'
                          }`}
                    </option>
                    {visibleDomainCategories.map((category) => (
                      <optgroup key={category.id} label={category.label}>
                        {category.domains.map((dom) => (
                          <option key={dom} value={dom}>
                            {dom}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={generating}
                  onClick={() => {
                    soundFX.click();
                    const picked = pickRandomDynamicDomain(
                      selectedCategoryId === 'all' ? undefined : selectedCategoryId
                    );
                    setActiveDraft((prev) => ({ ...prev, selectedDomain: picked }));
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] text-xs font-medium bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Shuffle className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                  Random Domain
                </button>
              </div>
            </div>

            {/* Primary Generate Action — single unified button below configuration with compact daily quota directly underneath */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-col sm:items-end gap-2">
              <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
                {!user && !isDifficultyAllowed && (
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-sky-50 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-slate-700 border border-sky-300 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    Sign In for {difficulty}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={generating || !isDifficultyAllowed}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {generating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Generating Challenge...
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      Generate New Challenge
                    </>
                  )}
                </button>
              </div>

              {entitlement && (
                <p
                  data-testid="dynamic-daily-quota-indicator"
                  className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 text-center sm:text-right"
                >
                  {isUnlimitedQuota ? (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                        Unlimited
                      </span>
                    </>
                  ) : (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      {dailyRemaining ?? 0} / {entitlement.dailyLimit ?? 0} available today
                    </>
                  )}
                </p>
              )}
            </div>
          </section>

          {/* Simple, Informative Generation Loading Card */}
          {generating && (() => {
            const loadingCopy = getSimpleLoadingStatus(genProgressCurrent, difficulty);
            return (
              <div
                className="bg-white dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-start justify-between gap-3"
                aria-live="polite"
              >
                <div className="flex items-start gap-3">
                  <Loader2 className="w-5 h-5 text-sky-600 dark:text-sky-400 animate-spin shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{loadingCopy.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{loadingCopy.detail}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {genElapsedSec}s
                  </span>
                  <button
                    type="button"
                    onClick={handleCancelGeneration}
                    className="px-3 py-1.5 min-h-[34px] text-xs font-medium bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg transition-colors whitespace-nowrap"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Generation Error Card */}
          {genError && (
            <div
              role="alert"
              className="bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-800/80 rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-rose-900 dark:text-rose-200">
                    {genErrorCode === 'generation_deadline_exceeded'
                      ? 'Challenge Generation Timed Out'
                      : 'Unable to Load Challenge'}
                  </p>
                  <p className="text-xs text-rose-800 dark:text-rose-200/90 leading-relaxed">{genError}</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!user && (
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Sign In
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={generating || !isDifficultyAllowed}
                  className="px-3.5 py-2 min-h-[40px] text-xs font-semibold bg-rose-500/15 dark:bg-rose-500/20 hover:bg-rose-500/25 dark:hover:bg-rose-500/30 border border-rose-500/40 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

        </div>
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
              <div className="lg:col-span-7 min-w-0 lg:sticky lg:top-20">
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
              <form onSubmit={handleSubmit} className="lg:col-span-5 min-w-0 space-y-5">
                <InvestigationTasksSection
                  subtitle="Graded against the scenario rubric; vendor-equivalent solutions earn full credit."
                >
                  <DynamicInvestigationTaskInputs
                    structuredReport={structuredReport}
                    onChangeStructuredField={(key, value) => {
                      setActiveDraft((prev) => {
                        const baseReport = hydrateStructuredReportFromAnswer(
                          prev.answer,
                          prev.structuredReport
                        );
                        const nextReport: StructuredReportDraft = {
                          ...baseReport,
                          [key]: value,
                        };
                        return {
                          ...prev,
                          answerFormat: 'structured',
                          structuredReport: nextReport,
                          answer: composeStructuredReport(nextReport),
                        };
                      });
                      if (evaluation) {
                        setModifiedAfterEvalKeys((prev) =>
                          prev.includes(key) ? prev : [...prev, key]
                        );
                      }
                      if (submitError) setSubmitError(null);
                    }}
                    recommendedSections={challenge.recommendedReportSections}
                    rubricBreakdown={evaluation?.rubricBreakdown}
                    modifiedAfterEvalKeys={modifiedAfterEvalKeys}
                    attemptsUsed={attemptsUsed}
                    maxAttempts={maxAttempts}
                    isCompleted={isCompleted}
                    disabled={submitting || viewingSolution}
                  />
                </InvestigationTasksSection>

                <InvestigationNotebookSection
                  inputId="investigation-notebook-input"
                  value={notes}
                  onChange={(nextNotes) =>
                    setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                  }
                  syncState={draftSyncState}
                />

                <SubmissionControlsSection
                  isResubmit={Boolean(evaluation?.canRetry)}
                  canSubmit={
                    !isCompleted &&
                    currentAnswerLength > 0 &&
                    currentAnswerLength <= 6000 &&
                    !viewingSolution
                  }
                  isSubmitting={submitting}
                  submittingLabel="Evaluating Answer..."
                  submittingDetail={
                    viewingSolution
                      ? 'Loading the official solution guide and technical explanation...'
                      : 'Grading your submission against the original scenario rubric...'
                  }
                  submitButtonType="submit"
                  error={submitError}
                  onRetry={
                    !isCompleted && currentAnswerLength > 0
                      ? () => void performSubmit()
                      : undefined
                  }
                  helperText={
                    isCompleted
                      ? 'Challenge review complete.'
                      : 'Graded against the scenario rubric; vendor-equivalent solutions earn full credit.'
                  }
                  showViewSolutionButton={!isCompleted}
                  canRevealSolution={!submitting && !viewingSolution && !confirmViewSolution}
                  isRevealingSolution={viewingSolution}
                  viewSolutionLabel={viewingSolution ? 'Loading Solution...' : 'View Solution'}
                  viewSolutionConfirmTitle="Reveal Official Solution?"
                  viewSolutionConfirmBody="Viewing the solution will end this challenge. You can review the full technical explanation and start a new challenge afterward."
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
                attemptSummary={
                  evaluation.canRetry
                    ? `Attempt ${attemptsUsed} of ${maxAttempts} · ${attemptsRemaining} remaining`
                    : `Attempt ${attemptsUsed} of ${maxAttempts}`
                }
                strengths={whatYouGotRight}
                gaps={whatYouMissed}
                nextSteps={recommendedNextSteps}
                rubricBreakdown={mappedRubricBreakdown}
                unsupportedAssumptions={unsupportedAssumptions}
                safetyWarnings={dangerousRecommendations}
                attemptHistory={mappedAttemptHistory}
              />
            )}

            {/* 9. Solution & Analysis (when unlocked) */}
            {solutionBreakdown && (
              <SolutionAndAnalysisSection
                analysis={buildDynamicSolutionAnalysis(challenge, solutionBreakdown)}
                variant="standalone"
                onSelectEvidence={handleSelectEvidenceFromAnalysis}
              />
            )}

            {/* Post-Evaluation / Post-Solution Navigation */}
            {(evaluation || solutionBreakdown) && (
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveSection('library');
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
                    setShowSetupView(true);
                  }}
                  disabled={generating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[42px] text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                  Start Another Challenge
                </button>
              </div>
            )}

            {/* Persistent Floating Hint & Ask Gemini Controls */}
            <FloatingWorkspaceActions
              hint={{
                hintsRevealed: challenge.hintsRevealed ?? 0,
                hintsTotal: challenge.hintsTotal ?? 3,
                revealedHints: challenge.revealedHints ?? [],
                revealingHint,
                revealDisabled: isCompleted,
                hintError,
                hintPenaltyNotice:
                  challenge.isReplay || challenge.unrankedPractice
                    ? 'Unranked Challenge Replay — revealing hints carries no official score penalty.'
                    : `Revealing a new hint deducts ${challenge.hintPenaltyPerHint ?? 75} pts from this challenge score.`,
                currentDeductionNotice:
                  !(challenge.isReplay || challenge.unrankedPractice) &&
                  (challenge.hintsRevealed ?? 0) > 0
                    ? `Current deduction applied: -${
                        (challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)
                      } pts`
                    : null,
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
              }}
            />

            {/* Single Ask Gemini Slide-Over Drawer (Desktop) / Fullscreen Chat (Mobile) */}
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
              sessionId={challenge.sessionId}
              challengeId={challenge.challengeId ?? undefined}
              isCompleted={isCompleted}
              sealedScenario={
                challenge.sealedScenario ??
                (challenge.challengeId
                  ? hydrationCacheRef.current.get(challenge.challengeId)?.sealedScenario ?? null
                  : null)
              }
              completionProof={
                evaluation?.completionProof ??
                (challenge.challengeId
                  ? hydrationCacheRef.current.get(challenge.challengeId)?.completionProof ?? null
                  : null)
              }
              clientSnapshot={
                challenge.challengeId
                  ? hydrationCacheRef.current.get(challenge.challengeId)?.clientSnapshot
                  : undefined
              }
              revealedHintsCount={challenge.hintsRevealed ?? 0}
              attemptsUsed={attemptsUsed}
              notes={notes}
              answerDraft={getEffectiveSubmissionAnswer()}
              knownArtifactIds={challenge.evidence.map((ev) => ev.id)}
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
          </div>
        )
      )}
    </div>
  );
}
