export type Difficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';

export type SecurityDomain =
  | 'Phishing & Email Auth'
  | 'Password Hashing'
  | 'Firewall ACLs'
  | 'Network Forensics'
  | 'SQL Injection'
  | 'DNS & TLS Trust'
  | 'Identity & JWT'
  | 'Ransomware Defense'
  | 'Cloud & SSRF'
  | 'Supply Chain APT';

export interface ThreatIntelBrief {
  id: string;
  title: string;
  mitreId: string;
  mitreTactic: string;
  actorPattern: string;
  cveOrCampaign: string;
  observedDate: string;
  severity: 'Moderate' | 'High' | 'Critical';
  summary: string;
  indicators: string[];
  defenseTakeaway: string;
}

export interface SupportingEvidenceItem {
  artifactId?: string;
  artifactLabel: string;
  finding: string;
  supportsConclusion?: string;
}

export interface UnifiedSolutionAnalysis {
  mitreId?: string;
  actorPattern?: string;
  incidentSummary: string;
  rootCause: string | null;
  supportingEvidence: SupportingEvidenceItem[];
  stepByStepSolution: string[];
  containment: string[];
  remediation: string[];
  recovery?: string[];
  verification: string[];
  keyTakeaways: string[];
  mitreTechniques?: string[];
  references?: Array<{ title: string; identifier: string }>;
}

export interface RoomDefinition {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  difficulty: Difficulty;
  domain: SecurityDomain;
  basePoints: number;
  parSeconds?: number;
  briefing: string;
  objective: string;
  image?: string;
  threatIntel: ThreatIntelBrief;
}

export type CampaignRoomOutcome = 'solved' | 'unsuccessful';

export interface RoomCompletionRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds?: number;
  hintsUsed: number;
  attempts: number;
  evaluatedAttempts?: number;
  outcome?: CampaignRoomOutcome;
  firstAttemptSuccess?: boolean;
  forfeited?: boolean;
  completedAt: string;
  verified?: boolean;
  solutionProof?: string;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  description: string;
  category: 'Mastery' | 'Speed' | 'Stealth' | 'Intel';
  iconName:
    | 'shield'
    | 'key'
    | 'activity'
    | 'layers'
    | 'lock'
    | 'cpu'
    | 'cloud'
    | 'terminal'
    | 'eye'
    | 'zap'
    | 'radar'
    | 'award';
}

export interface PlayerProgress {
  playerId: string;
  callsign: string;
  completedRooms: Record<number, RoomCompletionRecord>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  leaderboardHidden?: boolean;
  muted: boolean;
}

export interface LeaderboardEntry {
  uid?: string;
  playerId?: string;
  callsign: string;
  score: number;
  roomsCleared: number;
  roomsCompleted?: number;
  unsuccessfulRooms?: number;
  firstAttemptSolves?: number;
  totalTimeSeconds?: number;
  hintsUsed: number;
  achievementsUnlocked: number;
  verified?: boolean;
  updatedAt: string;
}

export interface PuzzleSolvePayload {
  mistakes: number;
  firstTryBonus?: boolean;
}

export interface Room3EvaluationTraceItem {
  id: string;
  label: string;
  srcIp: string;
  dstIp: string;
  dstLabel: string;
  protocol: 'TCP' | 'UDP' | 'ANY';
  port: number;
  actual: 'ALLOW' | 'DENY';
  matchedRule: string;
  pass: boolean;
}

export interface PuzzleVerifyResult {
  ok: boolean;
  error?: string;
  penaltyApplied?: boolean;
  isApplicationError?: boolean;
  attemptsUsed?: number;
  finalized?: boolean;
  evaluationTrace?: Room3EvaluationTraceItem[];
  solutionAnalysis?: UnifiedSolutionAnalysis | null;
  solutionProof?: string | null;
  roomScore?: number;
}

export interface PuzzleVerifyProps {
  onMistake?: () => void;
  onCaptureSolution?: (solution: Record<string, unknown>) => void;
  onVerifySolution?: (
    solution: Record<string, unknown>,
    payload: PuzzleSolvePayload
  ) => Promise<PuzzleVerifyResult>;
  saveProgressControl?: import('react').ReactNode;
  viewSolutionControl?: import('react').ReactNode;
  readOnly?: boolean;
  initialSavedState?: Record<string, unknown> | null;
  onDraftChange?: (draft: Record<string, unknown>) => void;
  attemptsRemaining?: number;
  maxAttempts?: number;
  isReplay?: boolean;
}

export type PlayMode = 'learning' | 'timed';

export type TopologyNodeType =
  | 'router'
  | 'switch'
  | 'firewall'
  | 'server'
  | 'endpoint'
  | 'segment'
  | 'cloud';

export interface NetworkTopologyNode {
  id: string;
  label: string;
  type: TopologyNodeType;
  ipOrCidr?: string;
  zone?: string;
  role?: string;
  evidenceIds?: string[];
}

export interface NetworkTopologyLink {
  from: string;
  to: string;
  label?: string;
  protocol?: string;
}

export interface NetworkTopologyData {
  summary?: string;
  nodes: NetworkTopologyNode[];
  links: NetworkTopologyLink[];
}

export interface RubricCategoryAssessment {
  category: string;
  scorePercent: number;
  maxWeight: number;
  assessment: 'strong' | 'partial' | 'missing' | 'incorrect';
  rationale: string;
}

export type EvidenceFormatHint =
  | 'syslog'
  | 'config'
  | 'firewall'
  | 'pcap'
  | 'json'
  | 'yaml'
  | 'table'
  | 'text';

export interface DynamicEvidenceItem {
  id: string;
  label: string;
  category: string;
  content: string;
  formatHint?: EvidenceFormatHint;
  sourceDevice?: string;
  timezone?: string;
}

export type EvaluationResultStatus = 'correct' | 'partially_correct' | 'incorrect';

export type DynamicFieldType = 'single_select' | 'multi_select';

export interface DynamicFieldOption {
  id: string;
  label: string;
  description?: string;
}

export interface DynamicInvestigationField {
  id: string;
  label: string;
  prompt: string;
  type: DynamicFieldType;
  weight: number;
  required?: boolean;
  options: DynamicFieldOption[];
  expectedSelectionCount: number;
}

export interface DynamicFieldEvaluation {
  fieldId: string;
  label: string;
  earnedWeight: number;
  maxWeight: number;
  scorePercent: number;
  status: 'correct' | 'partial' | 'incorrect' | 'missing';
  feedback: string;
  critical?: boolean;
}

export interface DynamicOptionExplanation {
  optionId: string;
  label: string;
  correct: boolean;
  explanation: string;
}

export interface DynamicSolutionBreakdown {
  correctSolution: string;
  incidentSummary?: string;
  rootCause?: string | null;
  canonicalAnswersByField?: Record<string, string | string[]>;
  optionExplanationsByField?: Record<string, DynamicOptionExplanation[]>;
  supportingEvidence?: Array<{
    evidenceId?: string;
    artifactLabel: string;
    finding: string;
    supportsConclusion?: string;
  }>;
  stepByStepExplanation: string[];
  containmentSteps?: string[];
  remediationSteps?: string[];
  recoverySteps?: string[];
  verificationSteps?: string[];
  keyTakeaways?: string[];
  keyEvidence: string[];
  cybersecurityConcepts: string[];
  defensiveRecommendations: string[];
}

export interface DynamicChallengePublic {
  sessionId: string;
  challengeId?: string | null;
  incidentId?: string;
  environment?: string;
  severity?: 'Low' | 'Medium' | 'High' | 'Critical';
  title: string;
  domain: string;
  difficulty: Difficulty;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  investigationFields?: DynamicInvestigationField[];
  passingScorePercent?: number;
  recommendedReportSections?: string[];
  hintsTotal: number;
  hintsRevealed: number;
  revealedHints: string[];
  hintPenaltyPerHint: number;
  expiresAt: string;
  maxScore: number;
  attemptsUsed?: number;
  maxAttempts?: number;
  attemptsRemaining?: number;
  quotaRemainingDaily?: number | null;
  quotaRemainingMonthly?: number | null;
  unlimitedQuota?: boolean;
  servedFromFallbackPool?: boolean;
  servedFromValidatedPool?: boolean;
  isOfflinePractice?: boolean;
  isReplay?: boolean;
  unrankedPractice?: boolean;
  savedToLibrary?: boolean;
  libraryFull?: boolean;
  saveError?: boolean;
  libraryCount?: number;
  libraryLimit?: number;
  generatedAt?: string;
  version?: number;
  sealedScenario?: string | null;
}

export interface DynamicHintRevealResponse {
  sessionId: string;
  hintsTotal: number;
  hintsRevealed: number;
  revealedHints: string[];
  hintPenalty: number;
  locked: boolean;
}

export interface DynamicChallengeStats {
  challengesAttempted: number;
  challengesSolved: number;
  totalPoints: number;
  averageScorePercent: number;
  evaluatedSessionsCount?: number;
  updatedAt?: string;
}

export interface DynamicChallengeEvaluation {
  sessionId: string;
  resultStatus?: EvaluationResultStatus;
  correct: boolean;
  scorePercent?: number;
  passingScorePercent?: number;
  criticalGateFailed?: boolean;
  criticalRequirementsFailed?: string[];
  fieldResults?: DynamicFieldEvaluation[];
  score: number;
  pointsAwarded: number;
  maxScore: number;
  hintsUsed: number;
  hintPenalty: number;
  feedback: string;
  whatYouGotRight?: string[];
  whatYouMissed?: string[];
  unsupportedAssumptions?: string[];
  dangerousRecommendations?: string[];
  rubricBreakdown?: RubricCategoryAssessment[];
  keyPointsCovered: string[];
  keyPointsMissed: string[];
  recommendedNextSteps?: string[];
  attemptsUsed?: number;
  maxAttempts?: number;
  attemptsRemaining?: number;
  canRetry?: boolean;
  completed?: boolean;
  gaveUp?: boolean;
  isReplay?: boolean;
  unrankedPractice?: boolean;
  solutionBreakdown?: DynamicSolutionBreakdown | null;
  alreadySubmitted: boolean;
  dynamicStats?: DynamicChallengeStats;
  completionProof?: string | null;
  draftRevision?: number;
  draftPersisted?: boolean;
  draftConflict?: boolean;
  existingDraft?: SavedInvestigationDraft | null;
}

export type DynamicRunMode = 'primary' | 'replay';
export type SavedChallengeStatus = 'unfinished' | 'completed';
export type SavedChallengeSource = 'live_generated' | 'offline_practice';

export interface SavedInvestigationDraft {
  answer: string;
  answerFormat: 'selection';
  selectedAnswers?: Record<string, string | string[]>;
  optionOrderByField?: Record<string, string[]>;
  notes: string;
  bookmarkedEvidenceIds: string[];
  markedLines: Record<string, number[]>;
  elapsedSeconds?: number;
  playMode?: PlayMode;
  completed?: boolean;
  revision?: number;
  updatedAt?: string;
}

export interface SavedChallengeSummary {
  challengeId: string;
  incidentId: string;
  title: string;
  domain: string;
  difficulty: Difficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  environment: string;
  maxScore: number;
  source: SavedChallengeSource;
  version: number;
  generatedAt: string;
  status: SavedChallengeStatus;
  solved: boolean;
  gaveUp: boolean;
  solutionUnlocked: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  maxAttempts: number;
  replayCount: number;
  hintsRevealed: number;
  favorite: boolean;
  lastPlayedAt: string;
  completedAt: string | null;
  hasDraft: boolean;
  hasInProgressReplayDraft?: boolean;
  draftRevision?: number | null;
  draftCompleted?: boolean;
}

export interface SavedChallengeLibrarySummary {
  total: number;
  unfinished: number;
  completed: number;
  favorites: number;
  limit: number;
}

export interface SavedChallengeLibraryQuery {
  q?: string;
  domain?: string;
  difficulty?: Difficulty | 'all';
  status?: 'all' | SavedChallengeStatus;
  favoriteOnly?: boolean;
  dateRange?: 'all' | '7d' | '30d' | '90d';
  sortBy?: 'lastPlayedAt' | 'generatedAt' | 'bestScore' | 'title';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface SavedChallengeLibraryResponse {
  items: SavedChallengeSummary[];
  totalFiltered: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: SavedChallengeLibrarySummary;
  deletedIds?: string[];
}

export interface SavedChallengeAttemptRecord {
  attemptId: string;
  challengeId: string;
  sessionId: string;
  uid: string;
  runMode: DynamicRunMode;
  attemptNumber: number;
  submittedAnswer: string;
  evaluation: DynamicChallengeEvaluation;
  createdAt: string;
}

export interface ResumeChallengeResponse {
  challenge: DynamicChallengePublic;
  draftState: SavedInvestigationDraft | null;
  latestEvaluation: DynamicChallengeEvaluation | null;
  lastSubmittedAnswer: string | null;
  attemptHistory: SavedChallengeAttemptRecord[];
  entry: SavedChallengeSummary;
}

export interface ReplayChallengeResponse {
  challenge: DynamicChallengePublic;
  entry: SavedChallengeSummary;
  draftState?: SavedInvestigationDraft | null;
}

export interface ReviewChallengeResponse {
  challenge: DynamicChallengePublic;
  entry: SavedChallengeSummary;
  draftState: SavedInvestigationDraft | null;
  latestEvaluation: DynamicChallengeEvaluation | null;
  lastSubmittedAnswer: string | null;
  attemptHistory: SavedChallengeAttemptRecord[];
  solutionBreakdown: DynamicSolutionBreakdown | null;
  completionProof?: string | null;
}

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface ClientRehydrationSnapshot {
  status: SavedChallengeStatus;
  solved: boolean;
  gaveUp: boolean;
  solutionUnlocked: boolean;
  bestScore: number;
  bestScorePercent: number;
  attemptsCount: number;
  maxAttempts: number;
  replayCount: number;
  hintsRevealed: number;
  favorite: boolean;
  lastPlayedAt: string;
  completedAt: string | null;
  draftState: SavedInvestigationDraft | null;
  latestEvaluation: DynamicChallengeEvaluation | null;
  lastSubmittedAnswer: string | null;
  attemptHistory: SavedChallengeAttemptRecord[];
}

export interface DynamicSessionDraft {
  difficulty: Difficulty;
  selectedDomain: string;
  playMode?: PlayMode;
  challenge: DynamicChallengePublic | null;
  answer: string;
  answerFormat?: 'selection';
  selectedAnswers?: Record<string, string | string[]>;
  optionOrderByField?: Record<string, string[]>;
  notes?: string;
  bookmarkedEvidenceIds?: string[];
  markedLines?: Record<string, number[]>;
  evaluation: DynamicChallengeEvaluation | null;
  elapsedSeconds?: number;
  isReviewMode?: boolean;
  reviewEntry?: SavedChallengeSummary | null;
  attemptHistory?: SavedChallengeAttemptRecord[];
}

export type GenerationProgressStage =
  | 'checking_pool'
  | 'designing_incident'
  | 'generating_evidence'
  | 'validating_deterministically'
  | 'solving_independently'
  | 'reviewing_accuracy'
  | 'correcting_inconsistencies'
  | 'revalidating_corrections'
  | 'redesigning_incident'
  | 'saving_challenge';

export interface GenerationProgressEvent {
  stage: GenerationProgressStage;
  label: string;
  detail: string;
  elapsedMs: number;
  attempt?: number;
  correctionRound?: number;
}

export interface PoolAvailabilityResponse {
  hasUnseenMatch: boolean;
  unseenCount: number;
  totalMatchingCount: number;
  instantServeEnabled: boolean;
  byDifficulty: Record<
    Difficulty,
    {
      total: number;
      unseen: number;
      domains: Record<string, { total: number; unseen: number }>;
    }
  >;
}

export interface GenerateDynamicChallengeRequest {
  difficulty: Difficulty;
  domain?: string;
  useFallbackPool?: boolean;
  preferValidatedPool?: boolean;
  forceFresh?: boolean;
  encounteredSignatures?: import('../../shared/scenarioFingerprint').EncounterScenarioSignature[];
}

export interface SubmitDynamicChallengeRequest {
  answers?: Record<string, string | string[]>;
  answer?: string;
}

export interface TutorQuotaSummary {
  unlimited: boolean;
  dailyUsed: number;
  dailyLimit: number | null;
  monthlyUsed: number;
  monthlyLimit: number | null;
  dailyResetAt?: string;
  monthlyResetAt?: string;
}

export interface AccountEntitlement {
  authenticated: boolean;
  tier: 'guest' | 'free' | 'pro' | 'developer';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'expired';
  unlimitedQuota?: boolean;
  isDeveloper?: boolean;
  dailyUsed: number;
  dailyLimit: number | null;
  monthlyUsed: number;
  monthlyLimit: number | null;
  dailyResetAt?: string;
  monthlyResetAt?: string;
  tutorQuota?: TutorQuotaSummary;
  allowedDifficulties: Difficulty[];
  currentPeriodEnd: string | null;
  canGenerateDynamic?: boolean;
  modeAccess?: import('../../shared/guestEntitlements').ModeAccessPolicy;
}

export type TutorChallengeType = 'general' | 'dynamic' | 'campaign' | 'academy';
export type TutorConversationMode = 'active_learning' | 'post_completion';

export interface TutorSelectedEvidence {
  artifactId: string;
  label: string;
  category?: string;
  formatHint?: EvidenceFormatHint;
  lineNumber?: number;
  excerpt?: string;
}

export interface TutorCitationTarget {
  artifactId: string;
  lineNumber?: number;
}

export interface TutorMessageRecord {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: string;
  mode: TutorConversationMode;
  selectedEvidence?: TutorSelectedEvidence | null;
  model?: string;
  sharedNotes?: boolean;
  sharedAnswerDraft?: boolean;
}

export interface TutorThreadSummary {
  threadKey: string;
  challengeType: TutorChallengeType;
  challengeTitle: string;
  domain: string;
  lastMode: TutorConversationMode;
  messageCount: number;
  updatedAt: string;
}

export interface TutorChatProgressContext {
  notes?: string;
  answerDraft?: string;
  revealedHintsCount?: number;
  attemptsUsed?: number;
  solvedProof?: Record<string, unknown>;
}

export interface TutorChatStreamRequest {
  challengeType: TutorChallengeType;
  sessionId?: string;
  challengeId?: string;
  roomId?: number;
  question: string;
  history: Array<{
    role: 'user' | 'assistant';
    text: string;
    sharedNotes?: boolean;
    sharedAnswerDraft?: boolean;
  }>;
  selectedEvidence?: TutorSelectedEvidence | null;
  clientProgress?: TutorChatProgressContext;
  sealedScenario?: string | null;
  completionProof?: string | null;
  clientSnapshot?: ClientRehydrationSnapshot;
  stream?: boolean;
}

