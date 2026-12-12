import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Compass,
  FileSearch,
  FileText,
  FolderArchive,
  HelpCircle,
  History,
  Lightbulb,
  ListChecks,
  Loader2,
  Lock,
  LogIn,
  Network,
  NotebookPen,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Volume2,
  VolumeX,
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
  Difficulty,
  DynamicChallengeEvaluation,
  DynamicChallengeStats,
  DynamicSessionDraft,
  EvaluationResultStatus,
  RubricCategoryAssessment,
  SavedChallengeLibraryQuery,
  SavedChallengeLibraryResponse,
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
  GenerateChallengeError,
  generateDynamicChallenge,
  giveUpDynamicChallenge,
  loadLocalDynamicStats,
  recordLocalDynamicStats,
  replaySavedChallenge,
  resumeSavedChallenge,
  revealDynamicChallengeHint,
  reviewSavedChallenge,
  saveChallengeDraftToServer,
  submitDynamicChallengeAnswer,
  toggleSavedChallengeFavorite,
} from '../utils/dynamicChallenges';
import { deleteTutorThreadFromFirestore } from '../utils/firestoreSync';
import {
  deleteGuestChallenge,
  getGuestChallengeRecord,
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
import { EvidenceExplorer } from './EvidenceExplorer';
import {
  composeStructuredReport,
  EMPTY_STRUCTURED_REPORT,
  InvestigationNotebook,
  InvestigationReportForm,
} from './InvestigationReportForm';
import { NetworkTopologyViewer } from './NetworkTopologyViewer';

const DIFFICULTIES: Difficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

type MobileWorkspaceTab = 'evidence' | 'topology' | 'report' | 'notes' | 'tutor';
type DynamicSectionTab = 'generate' | 'library';

const GENERATION_PROGRESS_STEPS = [
  {
    label: 'Designing incident architecture',
    detail: 'Establishing the network environment, device platforms, and root cause.',
  },
  {
    label: 'Building telemetry and device configs',
    detail: 'Generating correlated logs, configurations, and supporting evidence.',
  },
  {
    label: 'Running independent security review',
    detail: 'Solving the scenario from player evidence alone and verifying technical syntax.',
  },
  {
    label: 'Finalizing quality gate',
    detail: 'Confirming answer solvability, evidence consistency, and safe remediation.',
  },
] as const;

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
  muted: boolean;
  onToggleMute: () => void;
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
      borderClass: 'border-emerald-700/70',
      badgeClass: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300',
      iconBoxClass: 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400',
      textClass: 'text-emerald-400',
    };
  }
  if (status === 'partially_correct') {
    return {
      label: 'Partially Correct',
      headline: solutionViewed
        ? 'Partial Credit — Solution Guide Reviewed'
        : 'Partial Assessment — Revision Available',
      borderClass: 'border-amber-700/70',
      badgeClass: 'bg-amber-500/20 border-amber-500/50 text-amber-300',
      iconBoxClass: 'bg-amber-500/20 border-amber-500/50 text-amber-400',
      textClass: 'text-amber-400',
    };
  }
  return {
    label: 'Incorrect',
    headline: solutionViewed
      ? 'Solution Guide Reviewed'
      : 'Needs Further Investigation — Review & Retry',
    borderClass: 'border-rose-700/70',
    badgeClass: 'bg-rose-500/20 border-rose-500/50 text-rose-300',
    iconBoxClass: 'bg-rose-500/20 border-rose-500/50 text-rose-400',
    textClass: 'text-rose-400',
  };
}

function getRubricAssessmentStyles(assessment: RubricCategoryAssessment['assessment']) {
  switch (assessment) {
    case 'strong':
      return {
        label: 'Strong',
        textClass: 'text-emerald-400',
        barClass: 'bg-emerald-500',
      };
    case 'partial':
      return {
        label: 'Partial',
        textClass: 'text-amber-400',
        barClass: 'bg-amber-500',
      };
    case 'incorrect':
      return {
        label: 'Incorrect',
        textClass: 'text-rose-400',
        barClass: 'bg-rose-500',
      };
    case 'missing':
    default:
      return {
        label: 'Missing',
        textClass: 'text-slate-400',
        barClass: 'bg-slate-600',
      };
  }
}

export function DynamicChallengeWorkspace({
  muted,
  onToggleMute,
  onBackHome,
  onSwitchToCampaign,
  onRequestSignIn,
  draft,
  onDraftChange,
  stats,
  onStatsChange,
}: Props) {
  const { user, getFreshToken } = useAuth();
  const [uncontrolledDraft, setUncontrolledDraft] = useState<DynamicSessionDraft>(
    INITIAL_DYNAMIC_DRAFT
  );
  const [uncontrolledStats, setUncontrolledStats] = useState<DynamicChallengeStats>(() =>
    loadLocalDynamicStats()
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
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState<string | null>(null);
  const [busyChallengeId, setBusyChallengeId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'resume' | 'replay' | 'review' | 'delete' | null>(null);
  const [draftSyncState, setDraftSyncState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [guestSavedFlag, setGuestSavedFlag] = useState<'saved' | 'full' | null>(null);

  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(() => {
    const matched = getCategoryForDomain(effectiveSelectedDomain);
    return matched ? matched.id : 'all';
  });
  const [activeArtifactId, setActiveArtifactId] = useState<string | null>(
    challenge?.evidence[0]?.id ?? null
  );
  const [evidenceExpanded, setEvidenceExpanded] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>('evidence');
  const [showTutor, setShowTutor] = useState(false);
  const [tutorSelectedEvidence, setTutorSelectedEvidence] =
    useState<TutorSelectedEvidence | null>(null);
  const [evidenceFocusTarget, setEvidenceFocusTarget] = useState<{
    artifactId: string;
    lineNumber?: number;
    nonce: number;
  } | null>(null);

  const [generating, setGenerating] = useState(false);
  const [genStageIndex, setGenStageIndex] = useState(0);
  const [genError, setGenError] = useState<string | null>(null);
  const [genErrorFallbackAvailable, setGenErrorFallbackAvailable] = useState(false);
  const [revealingHint, setRevealingHint] = useState(false);
  const [hintError, setHintError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [viewingSolution, setViewingSolution] = useState(false);
  const [confirmViewSolution, setConfirmViewSolution] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [entitlement, setEntitlement] = useState<AccountEntitlement | null>(null);

  const generatingRef = useRef(false);
  const evaluationRef = useRef<HTMLDivElement | null>(null);

  const isCompleted = Boolean(
    isReviewMode ||
      (evaluation &&
        (evaluation.completed || evaluation.gaveUp || evaluation.canRetry === false))
  );

  const hasTopology = Boolean(
    challenge?.topology && challenge.topology.nodes.length >= 2
  );

  useEffect(() => {
    setTutorSelectedEvidence(null);
    setEvidenceFocusTarget(null);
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
    if (mobileTab === 'topology' && !hasTopology) {
      setMobileTab('evidence');
    }
  }, [mobileTab, hasTopology]);

  useEffect(() => {
    if (!generating) {
      setGenStageIndex(0);
      return;
    }
    setGenStageIndex(0);
    const t1 = window.setTimeout(() => setGenStageIndex(1), 2400);
    const t2 = window.setTimeout(() => setGenStageIndex(2), 5400);
    const t3 = window.setTimeout(() => setGenStageIndex(3), 8800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [generating]);

  const refreshLibrary = useCallback(
    async (queryOverride?: SavedChallengeLibraryQuery) => {
      const effectiveQuery = queryOverride ?? libraryQuery;
      setLibraryError(null);
      if (!user) {
        setLibraryData(queryGuestChallengeLibrary(effectiveQuery));
        return;
      }
      setLibraryLoading(true);
      try {
        const token = await getFreshToken();
        if (!token) {
          setLibraryData(queryGuestChallengeLibrary(effectiveQuery));
          return;
        }
        const data = await fetchChallengeLibrary(effectiveQuery, token);
        setLibraryData(data);
      } catch (err) {
        setLibraryError(
          err instanceof Error ? err.message : 'Unable to load your saved challenges.'
        );
      } finally {
        setLibraryLoading(false);
      }
    },
    [getFreshToken, libraryQuery, user]
  );

  const refreshDynamicMetadata = useCallback(async () => {
    try {
      const token = await getFreshToken();
      const [entResult, statsResult] = await Promise.allSettled([
        fetchAccountEntitlements(token),
        fetchDynamicStats(token),
      ]);
      if (entResult.status === 'fulfilled') {
        setEntitlement(entResult.value);
      }
      if (statsResult.status === 'fulfilled') {
        setDynamicStats(statsResult.value);
      } else {
        setDynamicStats(loadLocalDynamicStats());
      }
    } catch {
      // Non-blocking quota & stats fetch
    }
  }, [getFreshToken, setDynamicStats]);

  useEffect(() => {
    void refreshDynamicMetadata();
  }, [refreshDynamicMetadata, user?.uid]);

  useEffect(() => {
    void refreshLibrary(libraryQuery);
  }, [refreshLibrary, libraryQuery, user?.uid]);

  // Debounced auto-save for investigation drafts (works even when Gemini quota is exhausted)
  const draftSignature = useMemo(() => {
    if (!challenge || isReviewMode || challenge.isReplay) return null;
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
    answer,
    answerFormat,
    structuredReport,
    notes,
    bookmarkedEvidenceIds,
    markedLines,
  ]);

  useEffect(() => {
    if (!challenge || !draftSignature || isReviewMode || challenge.isReplay) return;
    const timer = window.setTimeout(() => {
      const payload = {
        answer,
        answerFormat,
        structuredReport,
        notes,
        bookmarkedEvidenceIds,
        markedLines,
      };
      if (user && challenge.challengeId && challenge.savedToLibrary) {
        setDraftSyncState('saving');
        void getFreshToken()
          .then((token) =>
            token
              ? saveChallengeDraftToServer(challenge.challengeId!, payload, token)
              : null
          )
          .then(() => {
            setDraftSyncState('saved');
          })
          .catch(() => {
            setDraftSyncState('idle');
          });
      } else if (!user) {
        const localId = challenge.challengeId || challenge.sessionId;
        updateGuestChallengeDraft(localId, payload);
        setDraftSyncState('saved');
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [
    draftSignature,
    challenge,
    isReviewMode,
    user,
    getFreshToken,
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
  ): { message: string; fallbackAvailable: boolean } => {
    if (err instanceof GenerateChallengeError) {
      if (err.status === 403) {
        return { message: err.message, fallbackAvailable: false };
      }
      if (
        err.status === 429 &&
        /daily challenge limit|monthly challenge limit|rate limit exceeded|failed challenge generation/i.test(
          err.message
        )
      ) {
        return { message: err.message, fallbackAvailable: false };
      }
      if (err.errorCode === 'quality_gate_rejected') {
        return {
          message: err.message,
          fallbackAvailable: err.fallbackAvailable,
        };
      }
      return {
        message: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
        fallbackAvailable:
          err.fallbackAvailable || err.status >= 500 || err.status === 429,
      };
    }
    return {
      message: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
      fallbackAvailable: false,
    };
  };

  const handleGenerate = async (options?: { useFallbackPool?: boolean }) => {
    if (generatingRef.current || !isDifficultyAllowed) {
      return;
    }
    generatingRef.current = true;
    soundFX.click();
    setGenerating(true);
    setGenError(null);
    setGenErrorFallbackAvailable(false);
    setHintError(null);
    setSubmitError(null);
    setConfirmViewSolution(false);

    try {
      const token = await getFreshToken();
      let domainToRequest =
        effectiveSelectedDomain === 'Any Domain' ? undefined : effectiveSelectedDomain;
      if (effectiveSelectedDomain === 'Any Domain' && selectedCategoryId !== 'all') {
        domainToRequest = pickRandomDynamicDomain(selectedCategoryId);
      }

      const next = await generateDynamicChallenge(
        {
          difficulty,
          domain: domainToRequest,
          useFallbackPool: options?.useFallbackPool === true ? true : undefined,
        },
        token
      );
      if (!user) {
        const guestSave = saveGuestChallengeToLocalLibrary(next);
        setGuestSavedFlag(guestSave.saved ? 'saved' : guestSave.libraryFull ? 'full' : null);
      } else {
        setGuestSavedFlag(null);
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
      setMobileTab('evidence');
      setEvidenceExpanded(false);
      setTutorSelectedEvidence(null);
      setEvidenceFocusTarget(null);
      void refreshDynamicMetadata();
      void refreshLibrary();
    } catch (err) {
      soundFX.error();
      if (err instanceof GenerateChallengeError && err.status === 409) {
        return;
      }
      const formatted = formatCustomerGenerationError(err);
      setGenError(formatted.message);
      setGenErrorFallbackAvailable(formatted.fallbackAvailable);
    } finally {
      generatingRef.current = false;
      setGenerating(false);
    }
  };

  const recoverExpiredDynamicSession = async (token: string | null): Promise<string | null> => {
    if (!challenge || !user || !token || !challenge.challengeId || !challenge.savedToLibrary) {
      return null;
    }
    const data = challenge.isReplay
      ? await replaySavedChallenge(challenge.challengeId, token)
      : await resumeSavedChallenge(challenge.challengeId, token);
    const freshSessionId = data.challenge.sessionId;
    setActiveDraft((prev) =>
      prev.challenge
        ? {
            ...prev,
            challenge: {
              ...prev.challenge,
              sessionId: freshSessionId,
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
      revealingHint ||
      isCompleted
    ) {
      return;
    }
    soundFX.click();
    setRevealingHint(true);
    setHintError(null);
    try {
      const token = await getFreshToken();
      let res;
      try {
        res = await revealDynamicChallengeHint(challenge.sessionId, token);
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && err.status === 410) {
          const freshSessionId = await recoverExpiredDynamicSession(token);
          if (!freshSessionId) throw err;
          res = await revealDynamicChallengeHint(freshSessionId, token);
        } else {
          throw err;
        }
      }
      soundFX.hint();
      if (!user) {
        updateGuestChallengeHints(
          challenge.challengeId || challenge.sessionId,
          res.hintsRevealed,
          res.revealedHints
        );
      }
      setActiveDraft((prev) =>
        prev.challenge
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
      soundFX.error();
      setHintError(err instanceof Error ? err.message : 'Unable to reveal hint.');
    } finally {
      setRevealingHint(false);
    }
  };

  const getEffectiveSubmissionAnswer = () =>
    answerFormat === 'structured'
      ? composeStructuredReport(structuredReport)
      : answer.trim();

  const performSubmit = async () => {
    if (!challenge || isCompleted || submitting || viewingSolution) return;
    const trimmed = getEffectiveSubmissionAnswer();
    if (!trimmed) {
      soundFX.error();
      setSubmitError('Write your investigation findings before submitting.');
      return;
    }

    soundFX.click();
    setSubmitting(true);
    setSubmitError(null);
    setConfirmViewSolution(false);

    try {
      const token = await getFreshToken();
      let result: DynamicChallengeEvaluation;
      try {
        result = await submitDynamicChallengeAnswer(
          challenge.sessionId,
          { answer: trimmed },
          token
        );
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && err.status === 410) {
          const freshSessionId = await recoverExpiredDynamicSession(token);
          if (!freshSessionId) throw err;
          result = await submitDynamicChallengeAnswer(
            freshSessionId,
            { answer: trimmed },
            token
          );
        } else {
          throw err;
        }
      }
      setActiveDraft((prev) => ({
        ...prev,
        evaluation: result,
        challenge: prev.challenge
          ? {
              ...prev.challenge,
              attemptsUsed: result.attemptsUsed ?? (prev.challenge.attemptsUsed ?? 0) + 1,
              maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
              attemptsRemaining: result.attemptsRemaining ?? 0,
            }
          : prev.challenge,
      }));

      if (!user) {
        recordGuestChallengeEvaluation(
          challenge.challengeId || challenge.sessionId,
          trimmed,
          result
        );
      }

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result));
      }

      if (result.correct) {
        soundFX.unlock();
      } else {
        soundFX.hint();
      }
      void refreshLibrary();
      scrollToEvaluation();
    } catch (err) {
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
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performSubmit();
  };

  const handleConfirmViewSolution = async () => {
    if (!challenge || isCompleted || submitting || viewingSolution) return;
    soundFX.click();
    setConfirmViewSolution(false);
    setViewingSolution(true);
    setSubmitError(null);

    try {
      const token = await getFreshToken();
      let result: DynamicChallengeEvaluation;
      try {
        result = await giveUpDynamicChallenge(challenge.sessionId, token);
      } catch (err) {
        if (err instanceof DynamicChallengeApiError && err.status === 410) {
          const freshSessionId = await recoverExpiredDynamicSession(token);
          if (!freshSessionId) throw err;
          result = await giveUpDynamicChallenge(freshSessionId, token);
        } else {
          throw err;
        }
      }
      setActiveDraft((prev) => ({
        ...prev,
        evaluation: result,
        challenge: prev.challenge
          ? {
              ...prev.challenge,
              attemptsUsed: result.attemptsUsed ?? prev.challenge.attemptsUsed ?? 0,
              maxAttempts: result.maxAttempts ?? prev.challenge.maxAttempts ?? 3,
              attemptsRemaining: 0,
            }
          : prev.challenge,
      }));

      if (!user) {
        recordGuestChallengeEvaluation(
          challenge.challengeId || challenge.sessionId,
          '',
          result
        );
      }

      if (result.dynamicStats) {
        setDynamicStats(result.dynamicStats);
      } else {
        setDynamicStats(recordLocalDynamicStats(result));
      }

      soundFX.hint();
      void refreshLibrary();
      scrollToEvaluation();
    } catch (err) {
      soundFX.error();
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Unable to load the technical solution right now. Please try again.'
      );
    } finally {
      setViewingSolution(false);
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
      setMobileTab('evidence');
      setActiveSection('generate');
      return;
    }

    setBusyChallengeId(challengeId);
    setBusyAction('resume');
    try {
      const token = await getFreshToken();
      if (!token) throw new Error('Sign in to resume saved challenges.');
      const data = await resumeSavedChallenge(challengeId, token);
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
      setMobileTab('evidence');
      setEvidenceExpanded(false);
      setDraftSyncState('idle');
      setActiveSection('generate');
    } catch (err) {
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to resume saved challenge.');
    } finally {
      setBusyChallengeId(null);
      setBusyAction(null);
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

    setBusyChallengeId(challengeId);
    setBusyAction('replay');
    try {
      const token = await getFreshToken();
      if (!token) throw new Error('Sign in to replay saved challenges.');
      const data = await replaySavedChallenge(challengeId, token);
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
      setMobileTab('evidence');
      setEvidenceExpanded(false);
      setDraftSyncState('idle');
      setActiveSection('generate');
      void refreshLibrary();
    } catch (err) {
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to replay saved challenge.');
    } finally {
      setBusyChallengeId(null);
      setBusyAction(null);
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
      setMobileTab('evidence');
      setActiveSection('generate');
      return;
    }

    setBusyChallengeId(challengeId);
    setBusyAction('review');
    try {
      const token = await getFreshToken();
      if (!token) throw new Error('Sign in to review saved challenges.');
      const data = await reviewSavedChallenge(challengeId, token);
      const evaluationWithSolution: DynamicChallengeEvaluation | null = data.latestEvaluation
        ? {
            ...data.latestEvaluation,
            completed: true,
            canRetry: false,
            solutionBreakdown:
              data.latestEvaluation.solutionBreakdown ?? data.solutionBreakdown,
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
      setMobileTab('evidence');
      setEvidenceExpanded(false);
      setActiveSection('generate');
    } catch (err) {
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to open review.');
    } finally {
      setBusyChallengeId(null);
      setBusyAction(null);
    }
  };

  const handleToggleLibraryFavorite = async (challengeId: string, favorite: boolean) => {
    soundFX.click();
    if (!user) {
      toggleGuestChallengeFavorite(challengeId, favorite);
      setLibraryData(queryGuestChallengeLibrary(libraryQuery));
      return;
    }
    try {
      const token = await getFreshToken();
      if (!token) return;
      await toggleSavedChallengeFavorite(challengeId, favorite, token);
      void refreshLibrary();
    } catch (err) {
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
    setBusyChallengeId(challengeId);
    setBusyAction('delete');
    try {
      const token = await getFreshToken();
      if (!token) return;
      await deleteSavedChallengeFromServer(challengeId, token);
      clearLocalTutorThread(tutorKey, user.uid);
      if (user.emailVerified) {
        void deleteTutorThreadFromFirestore(user, tutorKey).catch(() => {});
      }
      if (challenge?.challengeId === challengeId) {
        setActiveDraft((prev) => ({
          ...prev,
          challenge: prev.challenge
            ? { ...prev.challenge, savedToLibrary: false }
            : prev.challenge,
        }));
      }
      void refreshLibrary();
    } catch (err) {
      soundFX.error();
      setLibraryError(err instanceof Error ? err.message : 'Unable to delete saved challenge.');
    } finally {
      setBusyChallengeId(null);
      setBusyAction(null);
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
    setMobileTab('evidence');
  };

  const handleAskGeminiAboutEvidence = (evidenceItem: TutorSelectedEvidence) => {
    setTutorSelectedEvidence(evidenceItem);
    setEvidenceExpanded(false);
    setShowTutor(true);
    setMobileTab('tutor');
  };

  const handleCiteEvidenceFromTutor = (target: TutorCitationTarget) => {
    soundFX.click();
    setEvidenceFocusTarget({
      artifactId: target.artifactId,
      lineNumber: target.lineNumber,
      nonce: Date.now(),
    });
    setActiveArtifactId(target.artifactId);
    if (mobileTab === 'tutor') {
      setMobileTab('evidence');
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

  return (
    <div className="space-y-6">
      {/* Top Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onBackHome();
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Home
            </button>

            {onSwitchToCampaign && (
              <>
                <span className="text-slate-700" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onSwitchToCampaign();
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 hover:text-sky-300 transition-colors"
                >
                  Switch to Campaign Mode
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="text-sky-400 font-semibold">Dynamic Challenge Mode</span>
            {entitlement && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-300">
                  {entitlement.unlimitedQuota || entitlement.tier === 'developer' ? (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      <span className="text-emerald-300 font-semibold">Unlimited</span>
                    </>
                  ) : (
                    <>
                      {entitlement.tier.toUpperCase()} Quota:{' '}
                      {Math.max(0, (entitlement.dailyLimit ?? 0) - entitlement.dailyUsed)} /{' '}
                      {entitlement.dailyLimit ?? 0} available today
                    </>
                  )}
                </span>
              </>
            )}
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-100 break-words">
            {challenge ? challenge.title : 'AI-Generated Incident Lab'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {challenge && (
            <>
              <button
                type="button"
                onClick={handleRevealHint}
                disabled={
                  revealingHint ||
                  challenge.hintsRevealed >= challenge.hintsTotal ||
                  isCompleted
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-800 text-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                {revealingHint
                  ? 'Unlocking Hint...'
                  : challenge.hintsRevealed >= challenge.hintsTotal
                  ? 'All Hints Shown'
                  : `Reveal Hint (${challenge.hintsRevealed}/${challenge.hintsTotal})`}
              </button>

              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  const next = !showTutor;
                  setShowTutor(next);
                  if (next) {
                    setEvidenceExpanded(false);
                    setMobileTab('tutor');
                  } else if (mobileTab === 'tutor') {
                    setMobileTab('evidence');
                  }
                }}
                aria-pressed={showTutor}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  showTutor
                    ? 'bg-sky-500/20 border-sky-500/60 text-sky-200'
                    : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-sky-300'
                }`}
              >
                <Bot className="w-3.5 h-3.5" />
                Ask Gemini
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="p-2.5 min-h-[40px] min-w-[40px] flex items-center justify-center bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors"
          >
            {muted ? (
              <VolumeX className="w-4 h-4 text-slate-500" />
            ) : (
              <Volume2 className="w-4 h-4 text-sky-400" />
            )}
          </button>
        </div>
      </div>

      {/* Dynamic Challenge Scorecard */}
      <section
        aria-label="Dynamic Challenge Mode Scorecard"
        className="grid grid-cols-2 lg:grid-cols-4 gap-4 bg-slate-900/80 border border-slate-800 rounded-xl p-5"
      >
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Challenges Attempted</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {safeStats.challengesAttempted}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Challenges Solved</p>
          <p className="text-2xl font-bold font-mono text-emerald-400 tabular-nums">
            {safeStats.challengesSolved}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Dynamic Challenge Points</p>
          <p className="text-2xl font-bold font-mono text-sky-400 tabular-nums">
            {safeStats.totalPoints.toLocaleString()}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-slate-400">Average Evaluation Score</p>
          <p className="text-2xl font-bold font-mono text-slate-100 tabular-nums">
            {safeStats.averageScorePercent}%
          </p>
        </div>
      </section>

      {/* Dynamic Challenge Mode Section Switcher: Generate New Challenge vs Challenge Library */}
      <nav
        aria-label="Dynamic Challenge Mode sections"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/80 border border-slate-800 rounded-xl p-2"
      >
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveSection('generate');
            }}
            aria-pressed={activeSection === 'generate'}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeSection === 'generate'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            Generate New Challenge
          </button>

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setActiveSection('library');
              void refreshLibrary();
            }}
            aria-pressed={activeSection === 'library'}
            className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
              activeSection === 'library'
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
            }`}
          >
            <FolderArchive className="w-4 h-4 shrink-0" />
            Challenge Library
            <span
              className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded ${
                activeSection === 'library'
                  ? 'bg-slate-950/20 text-slate-950'
                  : 'bg-slate-800 text-slate-200'
              }`}
            >
              {libraryData?.summary?.total ?? 0}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-x-3 gap-y-1 px-2 text-[11px] font-mono text-slate-400 tabular-nums">
          <span>
            Saved: <strong className="text-slate-200">{libraryData?.summary?.total ?? 0}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Unfinished:{' '}
            <strong className="text-amber-300">{libraryData?.summary?.unfinished ?? 0}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Completed:{' '}
            <strong className="text-emerald-400">{libraryData?.summary?.completed ?? 0}</strong>
          </span>
        </div>
      </nav>

      {activeSection === 'library' ? (
        <DynamicChallengeLibrary
          authenticated={Boolean(user)}
          libraryData={libraryData}
          loading={libraryLoading}
          error={libraryError}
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
            setActiveSection('generate');
          }}
          onRequestSignIn={onRequestSignIn}
          busyChallengeId={busyChallengeId}
          busyAction={busyAction}
        />
      ) : (
        <>
      {/* Scenario Generator Controls: Difficulty & Categorized Domains */}
      <section
        aria-label="Challenge configuration"
        className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-5"
      >
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-4">
            {/* Difficulty selector */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-400">Difficulty</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="font-mono text-[11px] text-slate-400">
                  {DIFFICULTY_METADATA[difficulty].artifactsRange}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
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
                      className={`inline-flex items-center gap-1 px-3 py-2 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        difficulty === level
                          ? 'bg-sky-500 text-slate-950 font-semibold'
                          : locked
                          ? 'text-slate-500 hover:text-slate-300'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      {locked && <Lock className="w-3 h-3" />}
                      {level}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Categorized Domain Picker */}
        <div className="pt-4 border-t border-slate-800/80 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">
              Domain Category &amp; Specialization ({ALL_DYNAMIC_DOMAINS.length} domains)
            </span>
            <span className="text-xs text-slate-400">
              {DIFFICULTY_METADATA[difficulty].summary}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={generating}
              onClick={() => handleSelectCategory('all')}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedCategoryId === 'all'
                  ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100'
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
                className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  selectedCategoryId === category.id
                    ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100'
                }`}
              >
                {category.shortLabel}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex-1 min-w-0">
              <label htmlFor="dynamic-domain-select" className="sr-only">
                Cybersecurity Domain
              </label>
              <select
                id="dynamic-domain-select"
                value={effectiveSelectedDomain}
                disabled={generating}
                onChange={(e) => {
                  const nextDomain = e.target.value;
                  setActiveDraft((prev) => ({ ...prev, selectedDomain: nextDomain }));
                }}
                className="w-full px-3 py-2.5 min-h-[42px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 focus:border-sky-500"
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
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[42px] text-xs font-medium bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5 text-sky-400" />
              Random Domain
            </button>
          </div>
          <p className="text-[11px] text-slate-400">
            <span className="text-slate-300 font-medium">Any Domain</span> automatically selects a
            topic when you generate; click{' '}
            <span className="text-slate-300 font-medium">Random Domain</span> to pick a specific
            specialization beforehand.
          </p>
        </div>

        {/* Primary Generate Action — placed below all challenge configuration options, full-width on mobile */}
        <div className="pt-4 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
          {!user && !isDifficultyAllowed && (
            <button
              type="button"
              onClick={onRequestSignIn}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-sky-500/40 text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
                Generate Challenge
              </>
            )}
          </button>
        </div>
      </section>

      {!user && (
        <div className="bg-slate-900/60 border border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
          <span>
            Guest access includes Easy &amp; Medium dynamic scenarios ({entitlement?.dailyLimit ?? 2}
            /day). Sign in for Hard and Expert challenges with higher daily quotas.
          </span>
          <button
            type="button"
            onClick={onRequestSignIn}
            className="text-sky-400 hover:text-sky-300 font-semibold whitespace-nowrap"
          >
            Sign In Free →
          </button>
        </div>
      )}

      {genError && (
        <div className="bg-rose-950/40 border border-rose-800/80 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-rose-200">
                Challenge Generation Unavailable
              </p>
              <p className="text-xs text-rose-200/90 leading-relaxed">{genError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!user && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (genErrorFallbackAvailable && isDifficultyAllowed) {
                  void handleGenerate({ useFallbackPool: true });
                } else if (onSwitchToCampaign) {
                  onSwitchToCampaign();
                } else {
                  onBackHome();
                }
              }}
              disabled={generating}
              className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Play Available Challenge
            </button>
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={generating || !isDifficultyAllowed}
              className="px-4 py-2 min-h-[40px] text-xs font-semibold bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/50 text-rose-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Try Again
            </button>
          </div>
        </div>
      )}

      {generating && !challenge && (
        <div
          className="bg-slate-900/75 border border-slate-800 rounded-xl p-8 sm:p-10 space-y-6"
          aria-live="polite"
        >
          <div className="text-center space-y-2">
            <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto" />
            <p className="text-base font-semibold text-slate-100">
              Generating &amp; validating a fresh {difficulty} cybersecurity scenario
            </p>
            <p className="text-xs text-slate-400 max-w-xl mx-auto">
              {GENERATION_PROGRESS_STEPS[genStageIndex]?.detail}
            </p>
          </div>
          <ol className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 max-w-4xl mx-auto">
            {GENERATION_PROGRESS_STEPS.map((step, idx) => {
              const isDone = idx < genStageIndex;
              const isActive = idx === genStageIndex;
              return (
                <li
                  key={step.label}
                  className={`rounded-lg border px-3.5 py-3 text-left transition-colors ${
                    isActive
                      ? 'border-sky-500/60 bg-sky-950/30 text-slate-100'
                      : isDone
                      ? 'border-emerald-500/40 bg-emerald-950/20 text-slate-200'
                      : 'border-slate-800 bg-slate-950/40 text-slate-500'
                  }`}
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    {isDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : isActive ? (
                      <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                    ) : (
                      <span className="w-3.5 h-3.5 text-[11px] font-mono text-slate-500 inline-flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                    )}
                    <span>{step.label}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {generating && challenge && (
        <div
          className="bg-sky-950/30 border border-sky-500/40 rounded-xl px-4 py-3 flex items-center gap-3 text-xs text-sky-100"
          aria-live="polite"
        >
          <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0" />
          <span>
            <strong className="font-semibold">
              {GENERATION_PROGRESS_STEPS[genStageIndex]?.label}:
            </strong>{' '}
            {GENERATION_PROGRESS_STEPS[genStageIndex]?.detail}
          </span>
        </div>
      )}

      {!generating && !challenge && !genError && (
        <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-10 text-center space-y-3">
          <Sparkles className="w-8 h-8 text-sky-400 mx-auto" />
          <h2 className="text-lg font-semibold text-slate-100">
            Ready for a Fresh Investigation
          </h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto leading-relaxed">
            Every Dynamic Challenge builds a quality-checked security incident with realistic
            artifacts and evidence-grounded rubric grading. Choose your difficulty and domain above,
            then select{' '}
            <span className="text-slate-200 font-medium">Generate Challenge</span> to begin.
          </p>
        </div>
      )}

      {challenge && (
        <div className={`space-y-6 ${generating ? 'opacity-60 pointer-events-none' : ''}`}>
          {/* Investigation Metadata Header */}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
            {challenge.incidentId && (
              <>
                <span className="font-mono font-semibold text-sky-400">
                  {challenge.incidentId}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span className="font-semibold text-slate-200">{challenge.difficulty}</span>
            <span aria-hidden="true">·</span>
            <span>{challenge.domain}</span>
            {(challenge.isOfflinePractice || challenge.servedFromFallbackPool) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300 font-semibold">Offline Practice Challenge</span>
              </>
            )}
            {challenge.severity && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    challenge.severity === 'Critical'
                      ? 'text-rose-400 font-semibold'
                      : challenge.severity === 'High'
                      ? 'text-amber-300 font-semibold'
                      : 'text-slate-300'
                  }
                >
                  Severity: {challenge.severity}
                </span>
              </>
            )}
            {challenge.environment && (
              <>
                <span aria-hidden="true">·</span>
                <span>{challenge.environment}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Max {(challenge.maxScore ?? 1000).toLocaleString()} pts
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-300">
              {isReviewMode
                ? `Review Archive · ${attemptsUsed}/${maxAttempts} attempts`
                : isCompleted
                ? `Attempts used: ${attemptsUsed}/${maxAttempts} · Completed`
                : `Attempts remaining: ${attemptsRemaining}/${maxAttempts}`}
            </span>
            {draftSyncState === 'saved' && !isReviewMode && !challenge.isReplay && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-400/90 font-mono">Draft saved</span>
              </>
            )}
          </div>

          {/* Subtle Auto-Save Confirmation / Library Notice */}
          {!isReviewMode && !challenge.isReplay && challenge.savedToLibrary && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-emerald-950/20 border border-emerald-800/50 text-xs text-emerald-200"
            >
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Saved to Challenge Library. Resume, review, or replay anytime without regenerating.
              </span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveSection('library');
                  void refreshLibrary();
                }}
                className="text-emerald-300 hover:text-emerald-200 font-semibold whitespace-nowrap"
              >
                Open Library →
              </button>
            </div>
          )}

          {!isReviewMode && !challenge.isReplay && !user && guestSavedFlag === 'saved' && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-slate-900/80 border border-slate-800 text-xs text-slate-300"
            >
              <span>
                Saved temporarily in this browser&apos;s Challenge Library. Sign in for permanent
                cross-device storage.
              </span>
              <button
                type="button"
                onClick={onRequestSignIn}
                className="text-sky-400 hover:text-sky-300 font-semibold whitespace-nowrap"
              >
                Sign In →
              </button>
            </div>
          )}

          {!isReviewMode && challenge.libraryFull && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-lg bg-amber-950/25 border border-amber-800/60 text-xs text-amber-200"
            >
              <span>
                Your Challenge Library is at capacity ({challenge.libraryCount ?? 100}/
                {challenge.libraryLimit ?? 100}). Delete an older challenge to auto-save new ones.
              </span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveSection('library');
                }}
                className="text-amber-300 hover:text-amber-100 font-semibold whitespace-nowrap"
              >
                Manage Library →
              </button>
            </div>
          )}

          {!isReviewMode && challenge.saveError && (
            <div
              role="status"
              className="px-3.5 py-2 rounded-lg bg-amber-950/25 border border-amber-800/60 text-xs text-amber-200"
            >
              Challenge is playable now, but could not be saved to your Challenge Library due to a
              temporary storage issue.
            </div>
          )}

          {/* Unranked Replay Practice Notice */}
          {(challenge.isReplay || challenge.unrankedPractice) && !isReviewMode && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 rounded-lg bg-sky-950/30 border border-sky-700/60 text-xs text-sky-100"
            >
              <span className="inline-flex items-center gap-2">
                <RotateCcw className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>
                  <strong className="text-sky-200">Unranked Replay Practice:</strong> Replaying the
                  exact saved scenario without regenerating evidence. Your original best score and
                  scorecard totals remain preserved.
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setActiveSection('library');
                }}
                className="text-sky-300 hover:text-sky-200 font-semibold whitespace-nowrap"
              >
                Back to Library
              </button>
            </div>
          )}

          {/* Review Mode Banner */}
          {isReviewMode && (
            <div
              role="status"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-lg bg-emerald-950/25 border border-emerald-700/60 text-xs text-emerald-100"
            >
              <div className="space-y-0.5">
                <p className="font-semibold text-emerald-200 inline-flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" />
                  Completed Investigation Review (Archived — No AI Quota Used)
                </p>
                <p className="text-emerald-100/85">
                  Inspect original evidence artifacts, your submitted answers, historical grading
                  feedback, and the unlocked technical debrief.
                </p>
              </div>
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
                  className="px-3 py-1.5 min-h-[34px] text-xs font-semibold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  Back to Library
                </button>
              </div>
            </div>
          )}

          {(challenge.isOfflinePractice || challenge.servedFromFallbackPool) && (
            <div
              role="status"
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-lg bg-amber-950/30 border border-amber-700/60 text-xs text-amber-100"
            >
              <p className="leading-relaxed">
                <span className="font-semibold text-amber-200">Offline Practice Challenge:</span>{' '}
                Live AI challenge generation is temporarily at capacity, so this prevalidated
                practice scenario was loaded. Your progress and the original 10-room Campaign
                remain fully available.
              </p>
              {onSwitchToCampaign && (
                <button
                  type="button"
                  onClick={onSwitchToCampaign}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-900/80 hover:bg-slate-800 border border-amber-600/50 text-amber-100 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Open Campaign Rooms
                </button>
              )}
            </div>
          )}

          {/* Incident Briefing & Objective */}
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-1.5">
              <h2 className="text-xs font-semibold text-slate-400">Incident Briefing</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {challenge.briefing}
              </p>
            </div>
            <div className="lg:col-span-5 space-y-1.5 lg:pl-5 lg:border-l border-slate-800">
              <h2 className="text-xs font-semibold text-sky-400">Investigation Objective</h2>
              <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                {challenge.objective}
              </p>
            </div>
          </div>

          {hintError && (
            <div className="flex items-center gap-2.5 p-3 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-xs">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{hintError}</span>
            </div>
          )}

          {(challenge.revealedHints ?? []).length > 0 && (
            <div className="bg-amber-950/20 border border-amber-800/60 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-amber-300">
                  Investigation Hints ({challenge.hintsRevealed ?? 0} of {challenge.hintsTotal ?? 3}{' '}
                  unlocked)
                </span>
                <span className="font-mono text-amber-400/80 tabular-nums">
                  -{(challenge.hintsRevealed ?? 0) * (challenge.hintPenaltyPerHint ?? 75)} pts server
                  deduction
                </span>
              </div>
              <div className="space-y-2">
                {(challenge.revealedHints ?? []).map((hint, i) => (
                  <p
                    key={`${challenge.sessionId}-hint-${i}`}
                    className="text-sm text-slate-200 leading-relaxed"
                  >
                    <span className="font-mono text-xs text-amber-300 mr-2">Hint {i + 1}:</span>
                    {hint}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Mobile Workspace Tab Switcher (visible below lg) */}
          <div
            role="tablist"
            aria-label="Investigation workspace panels"
            className="flex lg:hidden items-center gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-xl overflow-x-auto"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'evidence'}
              onClick={() => {
                soundFX.click();
                setMobileTab('evidence');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'evidence'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Evidence ({challenge.evidence.length})
            </button>
            {hasTopology && (
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'topology'}
                onClick={() => {
                  soundFX.click();
                  setMobileTab('topology');
                }}
                className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mobileTab === 'topology'
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Network className="w-3.5 h-3.5" />
                Topology
              </button>
            )}
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'report'}
              onClick={() => {
                soundFX.click();
                setMobileTab('report');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'report'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5" />
              Report
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'notes'}
              onClick={() => {
                soundFX.click();
                setMobileTab('notes');
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'notes'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <NotebookPen className="w-3.5 h-3.5" />
              Notes
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === 'tutor'}
              onClick={() => {
                soundFX.click();
                setMobileTab('tutor');
                setShowTutor(true);
                setEvidenceExpanded(false);
              }}
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 min-h-[44px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mobileTab === 'tutor'
                  ? 'bg-sky-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              Ask Gemini
            </button>
          </div>

          {/* Primary Investigation Workstation Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Main Investigation Columns (Evidence + Report) */}
            <div
              className={`${
                showTutor && !evidenceExpanded ? 'lg:col-span-8' : 'lg:col-span-12'
              } grid grid-cols-1 lg:grid-cols-12 gap-6 items-start min-w-0`}
            >
              {/* Evidence & Topology column */}
              <div
                className={`space-y-6 min-w-0 ${
                  showTutor || evidenceExpanded ? 'lg:col-span-12' : 'lg:col-span-7'
                }`}
              >
                <div className={mobileTab === 'evidence' ? 'block' : 'hidden lg:block'}>
                  <EvidenceExplorer
                    evidence={challenge.evidence}
                    activeArtifactId={activeArtifactId}
                    onSelectArtifact={setActiveArtifactId}
                    bookmarkedIds={bookmarkedEvidenceIds}
                    onToggleBookmark={handleToggleBookmark}
                    markedLines={markedLines}
                    onToggleMarkLine={handleToggleMarkLine}
                    expanded={evidenceExpanded}
                    onToggleExpanded={() => setEvidenceExpanded((v) => !v)}
                    onAskGeminiAboutEvidence={handleAskGeminiAboutEvidence}
                    focusTarget={evidenceFocusTarget}
                  />
                </div>

                {hasTopology && challenge.topology && (
                  <div className={mobileTab === 'topology' ? 'block' : 'hidden lg:block'}>
                    <NetworkTopologyViewer
                      topology={challenge.topology}
                      evidence={challenge.evidence}
                      onInspectEvidence={handleInspectEvidenceFromTopology}
                    />
                  </div>
                )}
              </div>

              {/* Report & Notebook column */}
              <div
                className={`space-y-4 min-w-0 ${
                  showTutor || evidenceExpanded ? 'lg:col-span-12' : 'lg:col-span-5'
                }`}
              >
                <div className={mobileTab === 'report' ? 'block' : 'hidden lg:block'}>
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
                    showNotebookInline={true}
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

                {/* Dedicated mobile Notes panel (below lg when Notes tab is active) */}
                {mobileTab === 'notes' && (
                  <div className="block lg:hidden">
                    <InvestigationNotebook
                      inputId="investigation-notebook-input-mobile"
                      notes={notes}
                      onChangeNotes={(nextNotes) =>
                        setActiveDraft((prev) => ({ ...prev, notes: nextNotes }))
                      }
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Single Ask Gemini Tutor Panel (Desktop Drawer + Mobile Tab) */}
            {(showTutor || mobileTab === 'tutor') && (
              <div
                className={`${mobileTab === 'tutor' ? 'block' : 'hidden'} ${
                  showTutor
                    ? evidenceExpanded
                      ? 'lg:block lg:col-span-12'
                      : 'lg:block lg:col-span-4 lg:sticky lg:top-6'
                    : 'lg:hidden'
                } min-w-0`}
              >
                <AskGeminiPanel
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
                  onClose={() => {
                    setShowTutor(false);
                    if (mobileTab === 'tutor') {
                      setMobileTab('evidence');
                    }
                  }}
                />
              </div>
            )}
          </div>

          {/* Grading Loading State */}
          {(submitting || viewingSolution) && (
            <div
              role="status"
              aria-live="polite"
              className="bg-slate-900/90 border border-sky-700/60 rounded-xl p-6 flex items-center gap-4"
            >
              <Loader2 className="w-6 h-6 text-sky-400 animate-spin shrink-0" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-100">
                  {viewingSolution
                    ? 'Loading the official solution guide and technical explanation...'
                    : 'Grading your submission against the original scenario rubric...'}
                </p>
                <p className="text-xs text-slate-400">
                  {viewingSolution
                    ? 'Retrieving the verified solution, key forensic evidence, and defensive guidance.'
                    : 'Analyzing technical accuracy, rubric categories, missed evidence, and tailored next steps.'}
                </p>
              </div>
            </div>
          )}

          {/* Evaluation & Technical Debrief Panel */}
          {evaluation && resultMeta && (
            <div
              ref={evaluationRef}
              className={`bg-slate-900 border rounded-xl p-6 space-y-6 ${resultMeta.borderClass}`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-800">
                <div className="flex items-start gap-3.5">
                  <div
                    className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${resultMeta.iconBoxClass}`}
                  >
                    {resolvedStatus === 'correct' ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : resolvedStatus === 'partially_correct' ? (
                      <ShieldAlert className="w-5 h-5" />
                    ) : (
                      <XCircle className="w-5 h-5" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 text-xs font-semibold border rounded-md ${resultMeta.badgeClass}`}
                      >
                        Result: {resultMeta.label}
                      </span>
                      <span className="text-xs font-mono text-slate-400 tabular-nums">
                        Attempt {attemptsUsed} of {maxAttempts}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-slate-100">{resultMeta.headline}</h3>
                  </div>
                </div>

                <div className="text-left sm:text-right space-y-0.5">
                  <p className="text-xs text-slate-400">
                    {evaluation.alreadySubmitted
                      ? 'Final Recorded Score'
                      : evaluation.hintPenalty > 0
                      ? `Score (-${evaluation.hintPenalty} hint penalty)`
                      : 'Score'}
                  </p>
                  <div className="flex sm:justify-end items-baseline gap-2.5">
                    <span className="text-2xl font-bold font-mono text-sky-300 tabular-nums">
                      {evaluation.scorePercent ?? 0}%
                    </span>
                    <span className="text-sm font-mono text-slate-300 tabular-nums">
                      ({(evaluation.score ?? 0).toLocaleString()} /{' '}
                      {(evaluation.maxScore ?? challenge.maxScore ?? 1000).toLocaleString()} pts)
                    </span>
                  </div>
                  {evaluation.isReplay || evaluation.unrankedPractice ? (
                    <p className="text-xs font-mono text-sky-300">
                      Unranked Replay Practice (+0 ranked pts)
                    </p>
                  ) : (
                    !evaluation.alreadySubmitted &&
                    evaluation.pointsAwarded > 0 && (
                      <p className="text-xs font-mono text-emerald-400 tabular-nums">
                        +{evaluation.pointsAwarded.toLocaleString()} pts earned
                      </p>
                    )
                  )}
                </div>
              </div>

              {evaluation.canRetry && (
                <div className="bg-sky-950/30 border border-sky-800/60 rounded-lg p-3.5 text-xs text-sky-200 leading-relaxed">
                  You have <span className="font-semibold font-mono">{attemptsRemaining}</span>{' '}
                  attempt{attemptsRemaining === 1 ? '' : 's'} remaining. Use the rubric feedback
                  below to refine your investigation, or select{' '}
                  <span className="font-semibold">View Solution</span> to study the complete
                  walkthrough.
                </div>
              )}

              {/* Per-category Rubric Breakdown */}
              {rubricBreakdown.length > 0 && (
                <section aria-label="Rubric Breakdown" className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-300">Rubric Breakdown</h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {rubricBreakdown.map((item, idx) => {
                      const style = getRubricAssessmentStyles(item.assessment);
                      return (
                        <div
                          key={`rubric-${idx}-${item.category}`}
                          className="bg-slate-950/70 border border-slate-800 rounded-lg p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-100">{item.category}</span>
                            <span className={`font-mono tabular-nums font-semibold ${style.textClass}`}>
                              {style.label} · {item.scorePercent}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${style.barClass}`}
                              style={{ width: `${Math.max(4, Math.min(100, item.scorePercent))}%` }}
                            />
                          </div>
                          {item.rationale && (
                            <p className="text-xs text-slate-300 leading-relaxed">
                              {item.rationale}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Explanation */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-1.5">
                <h4 className="text-xs font-semibold text-slate-300">Explanation</h4>
                <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                  {evaluation.feedback}
                </p>
              </div>

              {/* What You Got Right / What You Missed */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold text-emerald-400">What You Got Right</h4>
                  {whatYouGotRight.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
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

                <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold text-amber-400">What You Missed</h4>
                  {whatYouMissed.length > 0 ? (
                    <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
                      {whatYouMissed.map((pt, idx) => (
                        <li key={`missed-${idx}-${pt}`}>{pt}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-emerald-400">
                      All critical forensic findings and remediation points were covered.
                    </p>
                  )}
                </div>
              </div>

              {/* Unsupported Assumptions & Dangerous Recommendations Callouts */}
              {(unsupportedAssumptions.length > 0 || dangerousRecommendations.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {unsupportedAssumptions.length > 0 && (
                    <div className="bg-amber-950/25 border border-amber-800/60 rounded-lg p-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <HelpCircle className="w-4 h-4 text-amber-400 shrink-0" />
                        <h4 className="text-xs font-semibold text-amber-300">
                          Unsupported Assumptions
                        </h4>
                      </div>
                      <ul className="space-y-1.5 text-xs text-amber-100/90 list-disc list-inside leading-relaxed">
                        {unsupportedAssumptions.map((item, idx) => (
                          <li key={`assume-${idx}-${item}`}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {dangerousRecommendations.length > 0 && (
                    <div className="bg-rose-950/30 border border-rose-800/70 rounded-lg p-4 space-y-2">
                      <div className="flex items-center gap-2">
                        <AlertOctagon className="w-4 h-4 text-rose-400 shrink-0" />
                        <h4 className="text-xs font-semibold text-rose-300">
                          Operational &amp; Safety Warnings
                        </h4>
                      </div>
                      <ul className="space-y-1.5 text-xs text-rose-100/90 list-disc list-inside leading-relaxed">
                        {dangerousRecommendations.map((item, idx) => (
                          <li key={`danger-${idx}-${item}`}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Recommended Next Steps */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2">
                <div className="flex items-center gap-2">
                  <Compass className="w-4 h-4 text-sky-400 shrink-0" />
                  <h4 className="text-xs font-semibold text-sky-300">Recommended Next Steps</h4>
                </div>
                {recommendedNextSteps.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-200 list-disc list-inside leading-relaxed">
                    {recommendedNextSteps.map((step, idx) => (
                      <li key={`next-${idx}-${step}`}>{step}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-400">
                    Compare your findings directly against the forensic artifacts above before
                    finalizing your answer.
                  </p>
                )}
              </div>

              {/* Recorded Attempt History (Review & Resumed Investigations) */}
              {attemptHistory.length > 0 && (
                <section
                  aria-label="Submitted Answer History"
                  className="pt-4 border-t border-slate-800 space-y-3"
                >
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-sky-400 shrink-0" />
                    <h4 className="text-xs font-semibold text-slate-200">
                      Recorded Submissions ({attemptHistory.length})
                    </h4>
                  </div>
                  <div className="space-y-2.5">
                    {attemptHistory.map((item, idx) => (
                      <div
                        key={item.attemptId || `hist-${idx}`}
                        className="bg-slate-950/70 border border-slate-800 rounded-lg p-3.5 space-y-1.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] text-slate-400">
                          <span>
                            {item.runMode === 'replay' ? 'Replay Practice' : 'Primary Run'} · Attempt{' '}
                            {item.attemptNumber}
                          </span>
                          <span className="text-slate-200">
                            {item.evaluation.scorePercent ?? 0}% ({item.evaluation.score} pts)
                          </span>
                        </div>
                        {item.submittedAnswer && (
                          <p className="text-slate-200 whitespace-pre-wrap leading-relaxed">
                            {item.submittedAnswer}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Official Technical Debrief */}
              {solutionBreakdown && (
                <section className="pt-5 border-t border-slate-800 space-y-4">
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" />
                    <h4 className="text-base font-bold text-slate-100">
                      Official Solution &amp; Technical Debrief
                    </h4>
                  </div>

                  <div className="bg-emerald-950/20 border border-emerald-800/60 rounded-lg p-4 space-y-1.5">
                    <h5 className="text-xs font-semibold text-emerald-300">Correct Solution</h5>
                    <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {solutionBreakdown.correctSolution}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <ListChecks className="w-4 h-4 text-sky-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Step-by-Step Technical Explanation
                        </h5>
                      </div>
                      <ol className="space-y-2 text-xs text-slate-300 list-decimal list-inside leading-relaxed">
                        {solutionBreakdown.stepByStepExplanation.map((step, idx) => (
                          <li key={`step-${idx}-${step}`}>{step}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <FileSearch className="w-4 h-4 text-amber-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Key Evidence Supporting the Solution
                        </h5>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed">
                        {solutionBreakdown.keyEvidence.map((ev, idx) => (
                          <li key={`ev-${idx}-${ev}`}>{ev}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <h5 className="text-xs font-semibold text-slate-200">
                        Relevant Cybersecurity Concepts
                      </h5>
                      <div className="flex flex-wrap gap-2">
                        {solutionBreakdown.cybersecurityConcepts.map((concept, idx) => (
                          <span
                            key={`concept-${idx}-${concept}`}
                            className="inline-flex items-center px-2.5 py-1 text-xs font-medium bg-slate-900 border border-slate-700 text-sky-300 rounded-md"
                          >
                            {concept}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                        <h5 className="text-xs font-semibold text-slate-200">
                          Real-World Defensive Recommendations
                        </h5>
                      </div>
                      <ul className="space-y-1.5 text-xs text-slate-300 list-disc list-inside leading-relaxed">
                        {solutionBreakdown.defensiveRecommendations.map((rec, idx) => (
                          <li key={`def-${idx}-${rec}`}>{rec}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </section>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setActiveSection('library');
                    void refreshLibrary();
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <FolderArchive className="w-4 h-4 text-sky-400" />
                  View Challenge Library
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={generating}
                  className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-4 h-4" />
                  Start Another Challenge
                </button>
              </div>
            </div>
          )}
        </div>
      )}
        </>
      )}
    </div>
  );
}
