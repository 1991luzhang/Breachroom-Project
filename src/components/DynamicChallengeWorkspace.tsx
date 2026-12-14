import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  Compass,
  FileText,
  FolderArchive,
  HelpCircle,
  History,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  MoreHorizontal,
  Network,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Shuffle,
  Sparkles,
  XCircle,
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
import { AskGeminiButton } from './AskGeminiButton';
import { AskGeminiPanel } from './AskGeminiPanel';
import { DynamicChallengeLibrary } from './DynamicChallengeLibrary';
import { EvidenceExplorer } from './EvidenceExplorer';
import {
  composeStructuredReport,
  EMPTY_STRUCTURED_REPORT,
  InvestigationNotebook,
  InvestigationReportForm,
} from './InvestigationReportForm';
import { NetworkTopologyViewer } from './NetworkTopologyViewer';
import {
  buildDynamicSolutionAnalysis,
  SolutionAndAnalysisSection,
} from './SolutionAndAnalysisSection';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

type WorkspaceTab = 'evidence' | 'topology' | 'report' | 'notes';
type DesktopSidePanel = 'report' | 'notes' | 'hidden';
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
  answerFormat: 'freeform',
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
  onSwitchToCampaign,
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
  const [uncontrolledStats, setUncontrolledStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats(uidScope)
  );

  const activeDraft = draft ?? uncontrolledDraft;
  const setActiveDraft = onDraftChange ?? setUncontrolledDraft;
  const dynamicStats = stats ?? uncontrolledStats;
  const setDynamicStats = onStatsChange ?? setUncontrolledStats;

  const {
    difficulty,
    selectedDomain,
    challenge,
    answer,
    evaluation,
  } = activeDraft;
  const answerFormat = activeDraft.answerFormat ?? 'freeform';
  const structuredReport: StructuredReportDraft =
    activeDraft.structuredReport ?? EMPTY_STRUCTURED_REPORT;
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
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('evidence');
  const [desktopSidePanel, setDesktopSidePanel] = useState<DesktopSidePanel>('report');
  const [desktopMainView, setDesktopMainView] = useState<'evidence' | 'topology'>('evidence');
  const [showSetupView, setShowSetupView] = useState(false);
  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const [briefingExpanded, setBriefingExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? !window.matchMedia('(max-width: 767px)').matches
      : true
  );
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 1023px)').matches
      : false
  );
  const [virtualKeyboardOpen, setVirtualKeyboardOpen] = useState(false);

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
  const evaluationRef = useRef<HTMLDivElement | null>(null);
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

  const hasTopology = Boolean(
    challenge?.topology && challenge.topology.nodes.length >= 2
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobileViewport(e.matches);
    setIsMobileViewport(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // Detect mobile virtual keyboard via actual visualViewport shrinkage so bottom action bar never disappears without an on-screen keyboard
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
      const shrunk =
        window.innerHeight - vv.height > 120 || vv.height < window.innerHeight * 0.8;
      setVirtualKeyboardOpen(shrunk);
    };
    const handleFocusChange = () => {
      window.setTimeout(checkViewport, 100);
    };
    checkViewport();
    vv?.addEventListener('resize', checkViewport);
    document.addEventListener('focusin', handleFocusChange);
    document.addEventListener('focusout', handleFocusChange);
    return () => {
      vv?.removeEventListener('resize', checkViewport);
      document.removeEventListener('focusin', handleFocusChange);
      document.removeEventListener('focusout', handleFocusChange);
    };
  }, [isMobileViewport]);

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
      setDesktopMainView('evidence');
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
    if (workspaceTab === 'topology' && !hasTopology) {
      setWorkspaceTab('evidence');
    }
    if (desktopMainView === 'topology' && !hasTopology) {
      setDesktopMainView('evidence');
    }
  }, [workspaceTab, desktopMainView, hasTopology]);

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
            const missingSealIds = mergedList
              .filter(
                (item) =>
                  backendIdSet.has(item.challengeId) &&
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
                    sealedScenario: sealed.sealedById[id] ?? null,
                    completionProof: sealed.completionProofsById[id] ?? null,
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
    if (!failed && authEpochRef.current === epoch && uidScopeRef.current === scopeAtStart) {
      await refreshLibrary();
    }
  }, [user, refreshLibrary, recordCloudSyncFailure]);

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
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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

  const getEffectiveSubmissionAnswer = () =>
    answerFormat === 'structured'
      ? composeStructuredReport(structuredReport)
      : answer.trim();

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
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer: localRec.draftState?.answer ?? localRec.lastSubmittedAnswer ?? '',
        answerFormat: localRec.draftState?.answerFormat ?? 'freeform',
        structuredReport: localRec.draftState?.structuredReport ?? { ...EMPTY_STRUCTURED_REPORT },
        notes: localRec.draftState?.notes ?? '',
        bookmarkedEvidenceIds: localRec.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: localRec.draftState?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: false,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: data.draftState?.answer ?? data.lastSubmittedAnswer ?? '',
        answerFormat: data.draftState?.answerFormat ?? 'freeform',
        structuredReport: data.draftState?.structuredReport ?? { ...EMPTY_STRUCTURED_REPORT },
        notes: data.draftState?.notes ?? '',
        bookmarkedEvidenceIds: data.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: data.draftState?.markedLines ?? {},
        evaluation: data.latestEvaluation,
        isReviewMode: false,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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
        answerFormat: 'freeform',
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
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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
      setActiveDraft((prev) => ({
        ...prev,
        difficulty: localRec.challenge.difficulty,
        challenge: localRec.challenge,
        answer: localRec.draftState?.answer ?? localRec.lastSubmittedAnswer ?? '',
        answerFormat: localRec.draftState?.answerFormat ?? 'freeform',
        structuredReport: localRec.draftState?.structuredReport ?? { ...EMPTY_STRUCTURED_REPORT },
        notes: localRec.draftState?.notes ?? '',
        bookmarkedEvidenceIds: localRec.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: localRec.draftState?.markedLines ?? {},
        evaluation: localRec.latestEvaluation,
        isReviewMode: true,
        reviewEntry: null,
        attemptHistory: localRec.attemptHistory,
      }));
      setActiveArtifactId(localRec.challenge.evidence[0]?.id ?? null);
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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

      setActiveDraft((prev) => ({
        ...prev,
        difficulty: data.challenge.difficulty,
        challenge: data.challenge,
        answer: data.draftState?.answer ?? data.lastSubmittedAnswer ?? '',
        answerFormat: data.draftState?.answerFormat ?? 'freeform',
        structuredReport: data.draftState?.structuredReport ?? { ...EMPTY_STRUCTURED_REPORT },
        notes: data.draftState?.notes ?? '',
        bookmarkedEvidenceIds: data.draftState?.bookmarkedEvidenceIds ?? [],
        markedLines: data.draftState?.markedLines ?? {},
        evaluation: evaluationWithSolution,
        isReviewMode: true,
        reviewEntry: data.entry,
        attemptHistory: data.attemptHistory,
      }));
      setActiveArtifactId(data.challenge.evidence[0]?.id ?? null);
      setWorkspaceTab('evidence');
      setDesktopSidePanel('report');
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
    setWorkspaceTab('evidence');
    setDesktopMainView('evidence');
  };

  const handleSelectEvidenceFromAnalysis = (artifactId: string) => {
    soundFX.click();
    setEvidenceFocusTarget({
      artifactId,
      nonce: Date.now(),
    });
    setActiveArtifactId(artifactId);
    setWorkspaceTab('evidence');
    setDesktopMainView('evidence');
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
    setWorkspaceTab('evidence');
    setDesktopMainView('evidence');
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

  const safeStats = dynamicStats ?? EMPTY_DYNAMIC_STATS;
  const isShowingActiveChallenge = Boolean(
    activeSection === 'generate' && challenge && !showSetupView
  );
  const dailyRemaining =
    entitlement && !entitlement.unlimitedQuota && entitlement.tier !== 'developer'
      ? Math.max(0, (entitlement.dailyLimit ?? 0) - entitlement.dailyUsed)
      : null;
  const quotaDepleted = dailyRemaining !== null && dailyRemaining <= 0;
  const showQuotaWarning = Boolean(quotaDepleted || (entitlement && !isDifficultyAllowed));
  const currentAnswerLength = getEffectiveSubmissionAnswer().length;

  const handleMobilePrimaryAction = () => {
    soundFX.click();
    if (isCompleted) {
      if (evaluationRef.current) {
        evaluationRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        setShowSetupView(true);
      }
      return;
    }
    if (currentAnswerLength === 0) {
      setWorkspaceTab('report');
      window.setTimeout(() => {
        const inputEl = document.getElementById(
          answerFormat === 'freeform' ? 'dynamic-answer-input' : 'structured-rootCause'
        );
        inputEl?.focus();
      }, 60);
      return;
    }
    void performSubmit();
  };

  return (
    <div className={`space-y-5 ${isShowingActiveChallenge ? 'pb-24 lg:pb-6' : ''}`}>
      {/* Compact Header: Setup/Library Mode vs. Active Investigation Mode */}
      {isShowingActiveChallenge && challenge ? (
        <header className="pb-4 border-b border-slate-200 dark:border-slate-800/90 space-y-2.5">
          {/* Subtle top back/library breadcrumb row */}
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowSetupView(true);
                }}
                className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Setup</span>
              </button>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">/</span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveSection('library');
                  void refreshLibrary();
                }}
                className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
              >
                <FolderArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>Challenge Library</span>
                {(libraryData?.summary?.total ?? 0) > 0 && (
                  <span className="font-mono text-[11px] text-slate-500">
                    ({libraryData?.summary?.total})
                  </span>
                )}
              </button>
              {onSwitchToCampaign && (
                <>
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700 hidden sm:inline">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      onSwitchToCampaign();
                    }}
                    className="hidden sm:inline-flex items-center gap-1 text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 transition-colors whitespace-nowrap"
                  >
                    Switch to Campaign Mode
                  </button>
                </>
              )}
            </div>

            {/* Subtle Saved & Cloud Sync indicator */}
            <div className="flex items-center gap-2.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
              {user && user.emailVerified && cloudSyncStatus === 'error' ? (
                <div className="inline-flex items-center gap-1.5 font-sans">
                  <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 font-medium">
                    <CloudOff className="w-3 h-3" />
                    <span>Sync Failed</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleRetryCloudSync()}
                    className="px-2 py-0.5 text-[11px] font-semibold bg-rose-500/15 dark:bg-rose-500/20 hover:bg-rose-500/25 dark:hover:bg-rose-500/30 border border-rose-500/40 dark:border-rose-500/50 text-rose-800 dark:text-rose-100 rounded transition-colors"
                  >
                    Retry
                  </button>
                </div>
              ) : user && user.emailVerified && cloudSyncStatus === 'syncing' ? (
                <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300 font-sans">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Syncing…</span>
                </span>
              ) : draftSyncState === 'saved' && !isReviewMode && !challenge.isReplay ? (
                <span className="text-emerald-700 dark:text-emerald-400/90">Draft saved</span>
              ) : user && user.emailVerified && cloudSyncStatus === 'synced' ? (
                <span
                  title={`Firebase project ${firebaseIdentity.projectId} (${firebaseIdentity.firestoreDatabaseId})`}
                  className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300/90 font-sans"
                >
                  <Cloud className="w-3 h-3" />
                  <span>Cloud synced</span>
                </span>
              ) : challenge.savedToLibrary && !isReviewMode ? (
                <span className="text-slate-500 dark:text-slate-400">Saved</span>
              ) : !user && guestSavedFlag === 'saved' && !isReviewMode ? (
                <span className="text-slate-500 dark:text-slate-400">Saved locally</span>
              ) : null}
            </div>
          </div>

          {/* Primary Compact Challenge Header Row */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h1 className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-slate-100 leading-snug break-words">
                {challenge.title}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span className="text-slate-800 dark:text-slate-200 font-medium">{challenge.domain}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-medium text-slate-700 dark:text-slate-300">{challenge.difficulty}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {isReviewMode
                    ? `Review · ${attemptsUsed}/${maxAttempts} attempts`
                    : isCompleted
                      ? `Completed · ${attemptsUsed}/${maxAttempts} attempts`
                      : `Attempts remaining: ${attemptsRemaining}/${maxAttempts}`}
                </span>
                {(challenge.isOfflinePractice || challenge.servedFromFallbackPool) && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-amber-700 dark:text-amber-300 font-medium">Offline Practice Challenge</span>
                  </>
                )}
              </div>
            </div>

            {/* Header Actions: Desktop Hint + Single Ask Gemini + Overflow Menu */}
            <div className="flex items-center gap-2 shrink-0">
              {!isMobileViewport && (
                <>
                  <button
                    type="button"
                    onClick={handleRevealHint}
                    disabled={
                      revealingHint ||
                      challenge.hintsRevealed >= challenge.hintsTotal ||
                      isCompleted
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-200 dark:border-slate-800 text-amber-700 dark:text-amber-300 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    {revealingHint
                      ? 'Unlocking...'
                      : `Hint (${challenge.hintsRevealed}/${challenge.hintsTotal})`}
                  </button>

                  <AskGeminiButton
                    active={showTutor}
                    onClick={() => {
                      soundFX.click();
                      if (showTutor) {
                        closeTutorDrawer();
                      } else {
                        openTutorDrawer();
                      }
                    }}
                  />
                </>
              )}

              {/* Overflow Menu for Secondary Metadata & Actions */}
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
                  className={`inline-flex items-center justify-center p-2 min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border transition-colors ${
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
                    {/* Secondary Metadata Summary */}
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
                          setWorkspaceTab('report');
                          setDesktopSidePanel('report');
                          setConfirmViewSolution(true);
                        }}
                        className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                      >
                        <BookOpen className="w-3.5 h-3.5" />
                        View Official Solution
                      </button>
                    )}

                    {onSwitchToCampaign && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          soundFX.click();
                          setShowHeaderMenu(false);
                          onSwitchToCampaign();
                        }}
                        className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 border-t border-slate-200 dark:border-slate-800 mt-1 pt-2"
                      >
                        <ArrowRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        Switch to Campaign Mode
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
                      className="w-full text-left px-3.5 py-2 min-h-[40px] text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 flex items-center gap-2.5"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to Home
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>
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
                  Home
                </button>
                {onSwitchToCampaign && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        onSwitchToCampaign();
                      }}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-300 transition-colors"
                    >
                      Switch to Campaign Mode
                    </button>
                  </>
                )}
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

              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-100">
                  Dynamic Challenge Mode · Train Your Skills
                </h1>
                {entitlement && (
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {entitlement.unlimitedQuota || entitlement.tier === 'developer' ? (
                      <>
                        {entitlement.tier.toUpperCase()} Quota:{' '}
                        <span className="text-emerald-700 dark:text-emerald-300 font-semibold">Unlimited</span>
                      </>
                    ) : (
                      <>
                        {entitlement.tier.toUpperCase()} Quota:{' '}
                        {dailyRemaining} / {entitlement.dailyLimit ?? 0} available today
                      </>
                    )}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Untimed AI-generated practice scenarios · Guided Gemini tutor · Personal learning statistics. Build your investigation skills here before competing in Campaign Mode.
              </p>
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
          {/* Prominent Quota / Access Warning ONLY when it actually blocks generation */}
          {showQuotaWarning && (
            <div
              role="alert"
              className="bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700/60 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-amber-950 dark:text-amber-100"
            >
              <span>
                {!isDifficultyAllowed
                  ? `${difficulty} difficulty requires a signed-in account. Switch to Easy/Medium or sign in free.`
                  : 'Daily generation quota reached. Resume or replay saved scenarios in your Challenge Library, or try again tomorrow.'}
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

            {/* Primary Generate Action — single unified button below configuration, full-width on mobile */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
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

          {/* Secondary Expandable Statistics, Quota & Instructions Disclosure */}
          <details className="bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800/90 rounded-xl group">
            <summary className="px-4 py-3.5 min-h-[44px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs font-semibold text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 select-none">
              <span>Statistics, Quota &amp; How It Works</span>
              <span className="inline-flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                <span>
                  {safeStats.challengesSolved}/{safeStats.challengesAttempted} solved ·{' '}
                  {safeStats.totalPoints.toLocaleString()} pts
                </span>
                <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 transition-transform group-open:rotate-180" />
              </span>
            </summary>

            <div className="px-4 pb-4 pt-2 border-t border-slate-200 dark:border-slate-800/80 space-y-4">
              <section
                aria-label="Dynamic Challenge Mode Scorecard"
                className="grid grid-cols-2 sm:grid-cols-4 gap-3"
              >
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Attempted</p>
                  <p className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {safeStats.challengesAttempted}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Solved</p>
                  <p className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {safeStats.challengesSolved}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Total Points</p>
                  <p className="text-lg font-bold font-mono text-sky-600 dark:text-sky-400 tabular-nums">
                    {safeStats.totalPoints.toLocaleString()}
                  </p>
                </div>
                <div className="space-y-0.5">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">Avg. Score</p>
                  <p className="text-lg font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {safeStats.averageScorePercent}%
                  </p>
                </div>
              </section>

              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Your challenges are automatically saved to your Challenge Library so you can resume
                or review them anytime.
              </p>

              {!user && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80 text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    Guest mode includes Easy &amp; Medium scenarios ({entitlement?.dailyLimit ?? 2}/day). Sign in for Hard, Expert, and cross-device storage.
                  </span>
                  <button
                    type="button"
                    onClick={onRequestSignIn}
                    className="text-sky-600 dark:text-sky-400 hover:text-sky-500 dark:hover:text-sky-300 font-semibold whitespace-nowrap"
                  >
                    Sign In Free →
                  </button>
                </div>
              )}
            </div>
          </details>
        </div>
      ) : (
        /* SECTION 3: ACTIVE INVESTIGATION WORKSPACE */
        challenge && (
          <div className={`space-y-4 ${generating ? 'opacity-60 pointer-events-none' : ''}`}>
            {/* Critical / Contextual Notices ONLY when relevant */}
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
                    <strong className="text-sky-950 dark:text-sky-200">Unranked Replay Practice:</strong> Replaying saved scenario. Original best score remains preserved.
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
                      Replay Practice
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
                {onSwitchToCampaign && (
                  <button
                    type="button"
                    onClick={onSwitchToCampaign}
                    className="text-amber-800 dark:text-amber-200 hover:text-amber-950 dark:hover:text-amber-100 font-semibold whitespace-nowrap"
                  >
                    Open Campaign Rooms →
                  </button>
                )}
              </div>
            )}

            {/* Streamlined Investigation Objective + Expandable Full Incident Briefing */}
            <section
              aria-label="Investigation Objective and Briefing"
              className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden"
            >
              <div className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="space-y-1 min-w-0 flex-1">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                    Objective
                  </span>
                  <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                    {challenge.objective}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setBriefingExpanded((v) => !v);
                  }}
                  aria-expanded={briefingExpanded}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[38px] text-xs font-medium bg-slate-50 dark:bg-slate-950/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start"
                >
                  <span>{briefingExpanded ? 'Hide Briefing' : 'Incident Briefing'}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${briefingExpanded ? 'rotate-180' : ''}`}
                  />
                </button>
              </div>

              <div
                className={
                  briefingExpanded
                    ? 'px-4 pb-3.5 pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-2'
                    : 'hidden'
                }
              >
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                  {challenge.briefing}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-mono text-slate-500">
                  {challenge.incidentId && <span>{challenge.incidentId}</span>}
                  {challenge.severity && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Severity: {challenge.severity}</span>
                    </>
                  )}
                  {challenge.environment && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{challenge.environment}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>Max {(challenge.maxScore ?? 1000).toLocaleString()} pts</span>
                </div>
              </div>
            </section>

            {/* Hint Error & Unlocked Hints */}
            {hintError && (
              <div className="flex items-center gap-2 p-3 rounded-lg border bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/70 text-rose-800 dark:text-rose-200 text-xs">
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                <span>{hintError}</span>
              </div>
            )}

            {(challenge.revealedHints ?? []).length > 0 && (
              <details
                open
                className="bg-amber-50/80 dark:bg-amber-950/15 border border-amber-200 dark:border-amber-800/50 rounded-xl group"
              >
                <summary className="px-4 py-2.5 min-h-[42px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs select-none">
                  <span className="font-semibold text-amber-800 dark:text-amber-300 inline-flex items-center gap-1.5">
                    <Lightbulb className="w-3.5 h-3.5" />
                    Hints ({challenge.hintsRevealed ?? 0}/{challenge.hintsTotal ?? 3})
                  </span>
                  <span className="inline-flex items-center gap-2 font-mono text-[11px] text-amber-700 dark:text-amber-400/80 tabular-nums">
                    <span>
                      -{(challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)} pts
                    </span>
                    <ChevronDown className="w-3.5 h-3.5 transition-transform group-open:rotate-180" />
                  </span>
                </summary>
                <div className="px-4 pb-3 pt-2 border-t border-amber-200 dark:border-amber-800/30 space-y-1.5">
                  {(challenge.revealedHints ?? []).map((hint, i) => (
                    <p
                      key={`${challenge.sessionId}-hint-${i}`}
                      className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed"
                    >
                      <span className="font-mono text-xs text-amber-700 dark:text-amber-300 mr-2">#{i + 1}</span>
                      {hint}
                    </p>
                  ))}
                </div>
              </details>
            )}

            {/* Unified Workspace Navigation Bar */}
            <div className="flex items-center justify-between gap-2">
              {/* Mobile Primary Navigation: Evidence, (Topology), Report, Notes */}
              <div
                role="tablist"
                aria-label="Investigation workspace panels"
                className="flex lg:hidden w-full items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === 'evidence'}
                  onClick={() => {
                    soundFX.click();
                    setWorkspaceTab('evidence');
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[42px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    workspaceTab === 'evidence'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>Evidence</span>
                </button>

                {hasTopology && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={workspaceTab === 'topology'}
                    onClick={() => {
                      soundFX.click();
                      setWorkspaceTab('topology');
                    }}
                    className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[42px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      workspaceTab === 'topology'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    <Network className="w-3.5 h-3.5 shrink-0" />
                    <span>Topology</span>
                  </button>
                )}

                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === 'report'}
                  onClick={() => {
                    soundFX.click();
                    setWorkspaceTab('report');
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[42px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    workspaceTab === 'report'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <ListChecks className="w-3.5 h-3.5 shrink-0" />
                  <span>Report</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={workspaceTab === 'notes'}
                  onClick={() => {
                    soundFX.click();
                    setWorkspaceTab('notes');
                  }}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[42px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    workspaceTab === 'notes'
                      ? 'bg-sky-500 text-slate-950'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <NotebookPen className="w-3.5 h-3.5 shrink-0" />
                  <span>Notes</span>
                </button>
              </div>

              {/* Desktop Workspace Bar: Evidence / (Topology) on Left + Collapsible Report / Notes Side Panel Toggle on Right */}
              <div className="hidden lg:flex w-full items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Primary investigation view"
                  className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={desktopMainView === 'evidence'}
                    onClick={() => {
                      soundFX.click();
                      setDesktopMainView('evidence');
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors ${
                      desktopMainView === 'evidence'
                        ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Evidence ({challenge.evidence.length})
                  </button>

                  {hasTopology && (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={desktopMainView === 'topology'}
                      onClick={() => {
                        soundFX.click();
                        setDesktopMainView('topology');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-semibold rounded-md transition-colors ${
                        desktopMainView === 'topology'
                          ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <Network className="w-3.5 h-3.5" />
                      Topology
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Side panel controls"
                  className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg"
                >
                  <button
                    type="button"
                    aria-pressed={desktopSidePanel === 'report'}
                    onClick={() => {
                      soundFX.click();
                      setDesktopSidePanel((cur) => (cur === 'report' ? 'hidden' : 'report'));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors ${
                      desktopSidePanel === 'report'
                        ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <ListChecks className="w-3.5 h-3.5" />
                    Report
                  </button>

                  <button
                    type="button"
                    aria-pressed={desktopSidePanel === 'notes'}
                    onClick={() => {
                      soundFX.click();
                      setDesktopSidePanel((cur) => (cur === 'notes' ? 'hidden' : 'notes'));
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors ${
                      desktopSidePanel === 'notes'
                        ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 font-semibold shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    <NotebookPen className="w-3.5 h-3.5" />
                    Notes
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setDesktopSidePanel((cur) => (cur === 'hidden' ? 'report' : 'hidden'));
                    }}
                    aria-label={
                      desktopSidePanel === 'hidden'
                        ? 'Show side panel'
                        : 'Hide side panel for full-width evidence'
                    }
                    title={
                      desktopSidePanel === 'hidden'
                        ? 'Show Report & Notes side panel'
                        : 'Hide side panel'
                    }
                    className="p-1.5 min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-md text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                  >
                    {desktopSidePanel === 'hidden' ? (
                      <PanelRightOpen className="w-3.5 h-3.5" />
                    ) : (
                      <PanelRightClose className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            </div>

            {/* Spacious Investigation Workspace Grid (Gemini is a slide-over drawer so Evidence NEVER gets squeezed!) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Primary Canvas: Evidence Explorer + Topology (kept mounted to preserve scroll/filter state) */}
              <div
                className={`space-y-5 min-w-0 ${
                  desktopSidePanel === 'hidden' ? 'lg:col-span-12' : 'lg:col-span-7 xl:col-span-8'
                }`}
              >
                <div
                  ref={evidenceSectionRef}
                  className={`${
                    workspaceTab === 'evidence' ? 'block' : 'hidden'
                  } ${desktopMainView === 'evidence' ? 'lg:block' : 'lg:hidden'}`}
                >
                  <EvidenceExplorer
                    evidence={challenge.evidence}
                    activeArtifactId={activeArtifactId}
                    onSelectArtifact={setActiveArtifactId}
                    bookmarkedIds={bookmarkedEvidenceIds}
                    onToggleBookmark={handleToggleBookmark}
                    markedLines={markedLines}
                    onToggleMarkLine={handleToggleMarkLine}
                    expanded={desktopSidePanel === 'hidden'}
                    onToggleExpanded={() =>
                      setDesktopSidePanel((cur) => (cur === 'hidden' ? 'report' : 'hidden'))
                    }
                    onAskGeminiAboutEvidence={handleAskGeminiAboutEvidence}
                    focusTarget={evidenceFocusTarget}
                  />
                </div>

                {hasTopology && challenge.topology && (
                  <div
                    className={`${
                      workspaceTab === 'topology' ? 'block' : 'hidden'
                    } ${desktopMainView === 'topology' ? 'lg:block' : 'lg:hidden'}`}
                  >
                    <NetworkTopologyViewer
                      topology={challenge.topology}
                      evidence={challenge.evidence}
                      onInspectEvidence={handleInspectEvidenceFromTopology}
                    />
                  </div>
                )}
              </div>

              {/* Collapsible Report & Notes Side Panel */}
              <div
                className={`space-y-4 min-w-0 ${
                  desktopSidePanel === 'hidden'
                    ? 'lg:hidden'
                    : 'lg:col-span-5 xl:col-span-4'
                }`}
              >
                <div
                  className={`${
                    workspaceTab === 'report' ? 'block' : 'hidden'
                  } ${desktopSidePanel === 'report' ? 'lg:block' : 'lg:hidden'}`}
                >
                  <InvestigationReportForm
                    answerFormat={answerFormat}
                    onChangeAnswerFormat={(nextFormat) =>
                      setActiveDraft((prev) => ({ ...prev, answerFormat: nextFormat }))
                    }
                    answer={answer}
                    onChangeAnswer={(nextValue) => {
                      setActiveDraft((prev) => ({ ...prev, answer: nextValue }));
                      if (submitError) setSubmitError(null);
                    }}
                    structuredReport={structuredReport}
                    onChangeStructuredField={(key, value) => {
                      setActiveDraft((prev) => ({
                        ...prev,
                        structuredReport: {
                          ...(prev.structuredReport ?? EMPTY_STRUCTURED_REPORT),
                          [key]: value,
                        },
                      }));
                      if (submitError) setSubmitError(null);
                    }}
                    recommendedSections={challenge.recommendedReportSections}
                    notes={notes}
                    onChangeNotes={(nextNotes) =>
                      setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                    }
                    showNotebookInline={false}
                    hideSubmitButton={isMobileViewport && !virtualKeyboardOpen}
                    attemptsUsed={attemptsUsed}
                    maxAttempts={maxAttempts}
                    isCompleted={isCompleted}
                    canRetry={Boolean(evaluation?.canRetry)}
                    submitting={submitting}
                    viewingSolution={viewingSolution}
                    confirmViewSolution={confirmViewSolution}
                    onOpenConfirmViewSolution={() => {
                      soundFX.click();
                      setConfirmViewSolution(true);
                    }}
                    onCancelConfirmViewSolution={() => {
                      soundFX.click();
                      setConfirmViewSolution(false);
                    }}
                    onConfirmViewSolution={() => {
                      void handleConfirmViewSolution();
                    }}
                    submitError={submitError}
                    onSubmit={handleSubmit}
                    onRetrySubmit={() => {
                      void performSubmit();
                    }}
                  />
                </div>

                {/* Investigation Notebook (mounted persistently for Notes tab on mobile & Notes panel on desktop) */}
                <div
                  className={`${
                    workspaceTab === 'notes' ? 'block' : 'hidden'
                  } ${desktopSidePanel === 'notes' ? 'lg:block' : 'lg:hidden'}`}
                >
                  <InvestigationNotebook
                    inputId="investigation-notebook-input"
                    notes={notes}
                    onChangeNotes={(nextNotes) =>
                      setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                    }
                  />
                </div>
              </div>
            </div>

            {/* Grading Loading State */}
            {(submitting || viewingSolution) && (
              <div
                role="status"
                aria-live="polite"
                className="bg-white dark:bg-slate-900/90 border border-sky-300 dark:border-sky-700/50 rounded-xl p-5 flex items-center gap-3.5"
              >
                <Loader2 className="w-5 h-5 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {viewingSolution
                      ? 'Loading the official solution guide and technical explanation...'
                      : 'Grading your submission against the original scenario rubric...'}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {viewingSolution
                      ? 'Retrieving the verified solution, key forensic evidence, and defensive guidance.'
                      : 'Analyzing technical accuracy, rubric categories, and next steps.'}
                  </p>
                </div>
              </div>
            )}

            {/* Progressive-Disclosure Evaluation Feedback */}
            {evaluation && resultMeta && (
              <section
                ref={evaluationRef}
                aria-label="Evaluation Results"
                className={`bg-white dark:bg-slate-900/80 border rounded-xl p-5 space-y-4 ${resultMeta.borderClass}`}
              >
                {/* Essential Summary First: Status, Score, Concise Feedback, Remaining Attempts */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800/90">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${resultMeta.iconBoxClass}`}
                    >
                      {resolvedStatus === 'correct' ? (
                        <CheckCircle2 className="w-5 h-5" />
                      ) : resolvedStatus === 'partially_correct' ? (
                        <ShieldAlert className="w-5 h-5" />
                      ) : (
                        <XCircle className="w-5 h-5" />
                      )}
                    </div>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          Result: {resultMeta.label}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                        <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          Attempt {attemptsUsed} of {maxAttempts}
                        </span>
                        {evaluation.canRetry && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="text-sky-700 dark:text-sky-300 font-medium">
                              {attemptsRemaining} remaining
                            </span>
                          </>
                        )}
                      </div>
                      <h4 className="sr-only">Explanation</h4>
                      <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                        {evaluation.feedback}
                      </p>
                    </div>
                  </div>

                  <div className="text-left sm:text-right space-y-0.5 shrink-0">
                    <div className="flex sm:justify-end items-baseline gap-2">
                      <span className="text-2xl font-bold font-mono text-sky-600 dark:text-sky-300 tabular-nums">
                        {evaluation.scorePercent ?? 0}%
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {(evaluation.score ?? 0).toLocaleString()} /{' '}
                        {(evaluation.maxScore ?? challenge.maxScore ?? 1000).toLocaleString()} pts
                      </span>
                    </div>
                    {evaluation.isReplay || evaluation.unrankedPractice ? (
                      <p className="text-xs font-mono text-sky-700 dark:text-sky-300">Unranked Replay (+0 pts)</p>
                    ) : (
                      !evaluation.alreadySubmitted &&
                      evaluation.pointsAwarded > 0 && (
                        <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                          +{evaluation.pointsAwarded.toLocaleString()} pts earned
                        </p>
                      )
                    )}
                  </div>
                </div>

                {/* Expandable Detailed Breakdowns */}
                <div className="divide-y divide-slate-200 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800/80 rounded-xl bg-slate-50 dark:bg-slate-950/50">
                  {/* Rubric Breakdown */}
                  {rubricBreakdown.length > 0 && (
                    <details className="group">
                      <summary className="px-4 py-3 min-h-[44px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white select-none">
                        <span className="inline-flex items-center gap-1.5">
                          <span>Rubric Breakdown</span>
                          <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
                            ({rubricBreakdown.length})
                          </span>
                        </span>
                        <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="px-4 pb-4 pt-1 grid grid-cols-1 md:grid-cols-2 gap-3">
                        {rubricBreakdown.map((item, idx) => {
                          const style = getRubricAssessmentStyles(item.assessment);
                          return (
                            <div
                              key={`rubric-${idx}-${item.category}`}
                              className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/80 rounded-lg p-3 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {item.category}
                                </span>
                                <span
                                  className={`font-mono tabular-nums font-semibold ${style.textClass}`}
                                >
                                  {style.label} · {item.scorePercent}%
                                </span>
                              </div>
                              <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${style.barClass}`}
                                  style={{
                                    width: `${Math.max(4, Math.min(100, item.scorePercent))}%`,
                                  }}
                                />
                              </div>
                              {item.rationale && (
                                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                                  {item.rationale}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  )}

                  {/* Detailed Feedback: What You Got Right, Missed, Explanation & Next Steps */}
                  <details className="group">
                    <summary className="px-4 py-3 min-h-[44px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white select-none">
                      <span>Detailed Feedback &amp; Next Steps</span>
                      <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="px-4 pb-4 pt-1 space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <h4 className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            What You Got Right
                          </h4>
                          {whatYouGotRight.length > 0 ? (
                            <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 list-disc list-inside leading-relaxed">
                              {whatYouGotRight.map((pt, idx) => (
                                <li key={`right-${idx}-${pt}`}>{pt}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-slate-500">
                              No validated technical concepts were identified in this attempt.
                            </p>
                          )}
                        </div>

                        <div className="space-y-2">
                          <h4 className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                            What You Missed
                          </h4>
                          {whatYouMissed.length > 0 ? (
                            <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 list-disc list-inside leading-relaxed">
                              {whatYouMissed.map((pt, idx) => (
                                <li key={`missed-${idx}-${pt}`}>{pt}</li>
                              ))}
                            </ul>
                          ) : (
                            <p className="text-xs text-emerald-700 dark:text-emerald-400">
                              All critical forensic findings and remediation points were covered.
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <Compass className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                          <h4 className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                            Recommended Next Steps
                          </h4>
                        </div>
                        {recommendedNextSteps.length > 0 ? (
                          <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-200 list-disc list-inside leading-relaxed">
                            {recommendedNextSteps.map((step, idx) => (
                              <li key={`next-${idx}-${step}`}>{step}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-xs text-slate-600 dark:text-slate-400">
                            Compare your findings directly against the forensic artifacts above before finalizing your answer.
                          </p>
                        )}
                      </div>
                    </div>
                  </details>

                  {/* Warnings & Unsupported Assumptions */}
                  {(unsupportedAssumptions.length > 0 || dangerousRecommendations.length > 0) && (
                    <details className="group">
                      <summary className="px-4 py-3 min-h-[44px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs font-semibold text-amber-800 dark:text-amber-300 hover:text-amber-950 dark:hover:text-amber-200 select-none">
                        <span>
                          Safety Warnings &amp; Assumptions (
                          {unsupportedAssumptions.length + dangerousRecommendations.length})
                        </span>
                        <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="px-4 pb-4 pt-1 grid grid-cols-1 md:grid-cols-2 gap-4">
                        {unsupportedAssumptions.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <HelpCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              <h4 className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                                Unsupported Assumptions
                              </h4>
                            </div>
                            <ul className="space-y-1 text-xs text-amber-950 dark:text-amber-100/90 list-disc list-inside leading-relaxed">
                              {unsupportedAssumptions.map((item, idx) => (
                                <li key={`assume-${idx}-${item}`}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {dangerousRecommendations.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <AlertOctagon className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                              <h4 className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                                Operational &amp; Safety Warnings
                              </h4>
                            </div>
                            <ul className="space-y-1 text-xs text-rose-950 dark:text-rose-100/90 list-disc list-inside leading-relaxed">
                              {dangerousRecommendations.map((item, idx) => (
                                <li key={`danger-${idx}-${item}`}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    </details>
                  )}

                  {/* Recorded Submission History */}
                  {attemptHistory.length > 0 && (
                    <details className="group">
                      <summary className="px-4 py-3 min-h-[44px] flex items-center justify-between gap-2 cursor-pointer list-none text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white select-none">
                        <span className="inline-flex items-center gap-1.5">
                          <History className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                          Recorded Submissions ({attemptHistory.length})
                        </span>
                        <ChevronDown className="w-4 h-4 text-slate-400 dark:text-slate-500 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="px-4 pb-4 pt-1 space-y-2.5">
                        {attemptHistory.map((item, idx) => (
                          <div
                            key={item.attemptId || `hist-${idx}`}
                            className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              <span>
                                {item.runMode === 'replay' ? 'Replay Practice' : 'Primary Run'} ·
                                Attempt {item.attemptNumber}
                              </span>
                              <span className="text-slate-800 dark:text-slate-200">
                                {item.evaluation.scorePercent ?? 0}% ({item.evaluation.score} pts)
                              </span>
                            </div>
                            {item.submittedAnswer && (
                              <p className="text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                                {item.submittedAnswer}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}

                  {/* Unified Solution & Analysis (accessible only after legitimate unlock) */}
                  {solutionBreakdown && (
                    <SolutionAndAnalysisSection
                      analysis={buildDynamicSolutionAnalysis(challenge, solutionBreakdown)}
                      variant="embedded"
                      onSelectEvidence={handleSelectEvidenceFromAnalysis}
                    />
                  )}
                </div>

                {/* Footer Actions */}
                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveSection('library');
                      void refreshLibrary();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[42px] text-xs font-medium bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <FolderArchive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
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
                    <RefreshCw className="w-3.5 h-3.5" />
                    Start Another Challenge
                  </button>
                </div>
              </section>
            )}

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

            {/* Compact Mobile Bottom Action Bar (hidden on desktop, hidden when Gemini or virtual keyboard is open) */}
            {isMobileViewport && !showTutor && !virtualKeyboardOpen && (
              <div
                role="region"
                aria-label="Investigation quick actions"
                className="fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
              >
                <div className="flex items-center gap-2 max-w-lg mx-auto">
                  <button
                    type="button"
                    onClick={handleMobilePrimaryAction}
                    disabled={submitting || viewingSolution || currentAnswerLength > 6000}
                    className="flex-1 min-w-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs sm:text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        Evaluating...
                      </>
                    ) : isCompleted ? (
                      <>
                        <BookOpen className="w-4 h-4 shrink-0" />
                        {evaluation ? 'View Results' : 'New Challenge'}
                      </>
                    ) : (
                      <>
                        <Send className="w-4 h-4 shrink-0" />
                        {evaluation?.canRetry ? 'Revise Answer' : 'Submit Answer'}
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleRevealHint}
                    disabled={
                      revealingHint ||
                      challenge.hintsRevealed >= challenge.hintsTotal ||
                      isCompleted
                    }
                    aria-label={`Reveal Hint (${challenge.hintsRevealed}/${challenge.hintsTotal})`}
                    title={`Hint (${challenge.hintsRevealed}/${challenge.hintsTotal})`}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 min-h-[44px] min-w-[52px] text-xs font-mono font-semibold bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 border border-slate-200 dark:border-slate-800 text-amber-700 dark:text-amber-300 rounded-lg transition-colors shrink-0"
                  >
                    <Lightbulb className="w-4 h-4 shrink-0" />
                    <span>
                      {challenge.hintsRevealed}/{challenge.hintsTotal}
                    </span>
                  </button>

                  <AskGeminiButton
                    active={showTutor}
                    onClick={() => {
                      soundFX.click();
                      openTutorDrawer();
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        )
      )}
    </div>
  );
}
