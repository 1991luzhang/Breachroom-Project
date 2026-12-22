import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { readFirebaseConfigFallback, type ServerConfig } from './config';
import {
  ACCOUNT_DELETION_COMPLETED_TTL_MS,
  ACCOUNT_DELETION_LEASE_TTL_MS,
  AccountDeletionBlockedError,
  AccountDeletionLeaseLostError,
  AccountDeletionUnavailableError,
  buildUserRateLimitBucketKeys,
  extractUidFromRateLimitBucketKey,
  FIRESTORE_DELETE_BATCH_SIZE,
  isFirebasePermissionOrConfigError,
  VALID_FIREBASE_UID_RE,
  type AccountDeletionStatusRecord,
} from './accountDeletion';
import type {
  GuestEligibilityRecord,
  UserLegalAcceptanceRecord,
} from '../shared/eligibility';
import {
  CAMPAIGN_ROOM_SPECS,
  type CampaignRoomOutcome,
  MAX_CAMPAIGN_ROOM_ATTEMPTS,
  type ServerRoomCompletionRecord,
  VALID_INTEL_IDS,
  calculateCampaignRoomScore,
  computeServerAchievements,
  getVerifiedCompletedRooms,
  isFirstAttemptSolveRecord,
  isSolvedRoomRecord,
} from './campaignSpecs';
import type { ChallengeDifficulty, SubscriptionEntitlementRecord } from './entitlements';
import type {
  NetworkTopologyData,
  RubricCategoryAssessment,
  ScenarioRubricCategory,
} from './scenarioQuality';
import {
  isRemediationDisguisedAsRootCause,
  type CanonicalScenario,
  type ScenarioQualityAssuranceAudit,
  type SupportingEvidenceFinding,
} from './scenarioPipeline';
import {
  normalizeScenarioKey,
  SEED_FALLBACK_POOL_SCENARIOS,
  type ValidatedPoolScenario,
} from './fallbackPool';
import {
  buildDynamicUnlockedOptionAnalysis,
  hasSelectionGradingTasks,
  type DynamicFieldEvaluation,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
  type DynamicOptionExplanation,
} from './dynamicGrader';
import {
  buildScenarioSignature,
  findDuplicateInHistory,
  legacyScenarioKeyToSignature,
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  mergeEncounterSignatures,
  sanitizeEncounterSignature,
  type EncounterScenarioSignature,
} from '../shared/scenarioFingerprint';
import { hasExplicitLegacyDynamicMarker } from '../shared/dynamicSelection';
import type {
  RawFirestoreTutorThreadExport,
  RawStoreUserExportData,
} from './accountExport';

export function buildSignatureFromServerScenario(item: {
  id?: string | null;
  challengeId?: string | null;
  sessionId?: string | null;
  difficulty: ChallengeDifficulty;
  domain: string;
  title: string;
  briefing?: string | null;
  objective: string;
  evidence?: DynamicEvidenceItem[] | null;
  rootCause?: string | null;
  expectedAnswer?: string | null;
  explanation?: string | null;
  evaluationCriteria?: string[] | null;
  remediationSteps?: string[] | null;
  containmentSteps?: string[] | null;
  defensiveRecommendations?: string[] | null;
  generatedAt?: string | null;
  validatedAt?: string | null;
}): EncounterScenarioSignature {
  return buildScenarioSignature({
    id: item.challengeId || item.id || item.sessionId || undefined,
    difficulty: item.difficulty,
    domain: item.domain,
    title: item.title,
    briefing: item.briefing,
    objective: item.objective,
    evidence: item.evidence,
    rootCause: item.rootCause,
    expectedAnswer: item.expectedAnswer,
    explanation: item.explanation,
    evaluationCriteria: item.evaluationCriteria,
    remediationSteps: item.remediationSteps,
    containmentSteps: item.containmentSteps,
    defensiveRecommendations: item.defensiveRecommendations,
    seenAt: item.generatedAt || item.validatedAt || undefined,
  });
}

export type DynamicSessionStatus = 'active' | 'grading' | 'completed' | 'failed';
export type CampaignSessionStatus = 'active' | 'completed';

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

export interface DynamicSolutionBreakdown {
  correctSolution: string;
  incidentSummary?: string;
  rootCause?: string | null;
  canonicalAnswersByField?: Record<string, string | string[]>;
  optionExplanationsByField?: Record<string, DynamicOptionExplanation[]>;
  supportingEvidence?: SupportingEvidenceFinding[];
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

export interface DynamicEvaluationPayload {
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
  playMode?: 'learning' | 'timed';
  completed?: boolean;
  revision?: number;
  updatedAt: string;
}

export interface SaveChallengeDraftResult {
  status: 'ok' | 'conflict' | 'not_found' | 'forbidden' | 'deleted';
  revision?: number;
  updatedAt?: string;
  existingDraft?: SavedInvestigationDraft | null;
}

export interface SavedScenarioRecord {
  challengeId: string;
  incidentId: string;
  ownerUid: string;
  version: number;
  generatedAt: string;
  source: SavedChallengeSource;
  title: string;
  domain: string;
  difficulty: ChallengeDifficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  environment: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  investigationFields?: DynamicInvestigationField[];
  gradingRules?: DynamicFieldGradingRule[];
  recommendedReportSections?: string[];
  maxScore: number;
  hints: [string, string, string];
  expectedAnswer: string;
  acceptableAlternativeAnswers?: string[];
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  incidentSummary?: string;
  rootCause?: string;
  supportingEvidence?: SupportingEvidenceFinding[];
  stepByStepExplanation?: string[];
  containmentSteps?: string[];
  remediationSteps?: string[];
  recoverySteps?: string[];
  verificationSteps?: string[];
  keyTakeaways?: string[];
  keyEvidenceSupportingSolution?: string[];
  cybersecurityConcepts?: string[];
  defensiveRecommendations?: string[];
  canonicalScenario?: CanonicalScenario;
  qualityAssurance?: ScenarioQualityAssuranceAudit;
}

export interface UserSavedChallengeEntry {
  entryId: string;
  challengeId: string;
  uid: string;
  incidentId: string;
  title: string;
  domain: string;
  difficulty: ChallengeDifficulty;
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
  activeSessionId: string | null;
  draftState: SavedInvestigationDraft | null;
  latestEvaluation: DynamicEvaluationPayload | null;
  lastSubmittedAnswer: string | null;
}

export interface UserSavedChallengeSummary {
  challengeId: string;
  incidentId: string;
  title: string;
  domain: string;
  difficulty: ChallengeDifficulty;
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

export interface SavedChallengeAttemptRecord {
  attemptId: string;
  challengeId: string;
  sessionId: string;
  uid: string;
  runMode: DynamicRunMode;
  attemptNumber: number;
  submittedAnswer: string;
  evaluation: DynamicEvaluationPayload;
  createdAt: string;
}

export interface SavedLibraryQuery {
  q?: string;
  domain?: string;
  difficulty?: ChallengeDifficulty | 'all';
  status?: 'all' | SavedChallengeStatus;
  favoriteOnly?: boolean;
  dateRange?: 'all' | '7d' | '30d' | '90d';
  sortBy?: 'lastPlayedAt' | 'generatedAt' | 'bestScore' | 'title';
  sortOrder?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export interface SavedLibraryPageResult {
  items: UserSavedChallengeSummary[];
  totalFiltered: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    total: number;
    unfinished: number;
    completed: number;
    favorites: number;
    limit: number;
  };
}

export interface DynamicChallengeStats {
  challengesAttempted: number;
  challengesSolved: number;
  totalPoints: number;
  averageScorePercent: number;
  evaluatedSessionsCount: number;
  totalScorePercentSum: number;
  updatedAt: string;
}

export interface DynamicChallengeSession {
  sessionId: string;
  challengeId?: string;
  runMode?: DynamicRunMode;
  isReplay?: boolean;
  generatedAt?: string;
  version?: number;
  incidentId?: string;
  environment?: string;
  severity?: 'Low' | 'Medium' | 'High' | 'Critical';
  ownerType: 'user' | 'guest';
  ownerId: string;
  createdAt: number;
  expiresAt: number;
  difficulty: ChallengeDifficulty;
  domain: string;
  title: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology?: NetworkTopologyData | null;
  investigationFields?: DynamicInvestigationField[];
  gradingRules?: DynamicFieldGradingRule[];
  recommendedReportSections?: string[];
  hints: [string, string, string];
  hintsRevealed: number;
  expectedAnswer: string;
  acceptableAlternativeAnswers?: string[];
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  incidentSummary?: string;
  rootCause?: string;
  supportingEvidence?: SupportingEvidenceFinding[];
  stepByStepExplanation?: string[];
  containmentSteps?: string[];
  remediationSteps?: string[];
  recoverySteps?: string[];
  verificationSteps?: string[];
  keyTakeaways?: string[];
  keyEvidenceSupportingSolution?: string[];
  cybersecurityConcepts?: string[];
  defensiveRecommendations?: string[];
  canonicalScenario?: CanonicalScenario;
  qualityAssurance?: ScenarioQualityAssuranceAudit;
  maxScore: number;
  attemptsUsed?: number;
  maxAttempts?: number;
  bestPointsAwarded?: number;
  bestScorePercent?: number;
  statsAttemptRecorded?: boolean;
  statsSolvedRecorded?: boolean;
  gaveUp?: boolean;
  servedFromFallbackPool?: boolean;
  servedFromValidatedPool?: boolean;
  status: DynamicSessionStatus;
  gradingStartedAt: number | null;
  gradingLockExpiresAt: number | null;
  gradingLockId: string | null;
  retryCount: number;
  cachedEvaluation: DynamicEvaluationPayload | null;
}

export interface CampaignSession {
  sessionId: string;
  uid: string;
  roomId: number;
  startedAt: number;
  expiresAt: number;
  hintsRevealed: number;
  mistakes: number;
  isReplay?: boolean;
  status: CampaignSessionStatus;
  completedAt: number | null;
}

export interface ActiveCampaignRoomState {
  roomId: number;
  attemptsUsed: number;
  hintsRevealed: number;
  startedAt: number;
}

export interface CampaignRoomSavedDraftRecord {
  roomId: number;
  puzzleState: Record<string, unknown>;
  notes?: string;
  isReplay: boolean;
  completed?: boolean;
  hintsRevealed?: number;
  attemptsUsed?: number;
  updatedAt: string;
}

export interface CampaignRoomDraftSlots {
  roomId: number;
  officialDraft: CampaignRoomSavedDraftRecord | null;
  replayDraft: CampaignRoomSavedDraftRecord | null;
}

export interface SaveCampaignRoomDraftResult {
  status: 'ok' | 'invalid_room' | 'locked' | 'official_locked' | 'stale' | 'payload_too_large';
  drafts: CampaignRoomDraftSlots;
}

export interface PendingQuotaReservation {
  dailyDate: string;
  monthlyDate: string;
  expiresAtMs: number;
}

export interface UsageQuotaRecord {
  subjectKey: string;
  dailyDate: string;
  dailyCount: number;
  dailyFailedCount?: number;
  dailyTokens?: number;
  reservedDailyTokens?: number;
  monthlyDate: string;
  monthlyCount: number;
  monthlyTokens?: number;
  reservedMonthlyTokens?: number;
  pendingReservations?: Record<string, PendingQuotaReservation>;
  committedReservationIds?: string[];
  totalTokens: number;
  expiresAt?: number;
  updatedAt: string;
}

export interface VerifiedLeaderboardEntry {
  uid: string;
  callsign: string;
  score: number;
  roomsCleared: number;
  roomsCompleted?: number;
  unsuccessfulRooms?: number;
  firstAttemptSolves?: number;
  totalTimeSeconds: number;
  hintsUsed: number;
  achievementsUnlocked: number;
  verified: true;
  updatedAt: string;
}

export interface UserServerProgress {
  uid: string;
  callsign: string;
  completedRooms: Record<number, ServerRoomCompletionRecord>;
  activeRoomStates?: Record<number, ActiveCampaignRoomState>;
  roomDrafts?: Record<number, CampaignRoomDraftSlots>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  migratedLocalAt: string | null;
  leaderboardHidden?: boolean;
  updatedAt: string;
}

export interface DeletedChallengeTombstoneRecord {
  uid: string;
  challengeId: string;
  deletedAt: string;
  cleanupComplete: boolean;
  updatedAt: string;
}

export class ChallengeDeletedError extends Error {
  readonly code = 'challenge_deleted';
  readonly challengeId: string;

  constructor(challengeId: string, message = 'This challenge has been permanently deleted.') {
    super(message);
    this.name = 'ChallengeDeletedError';
    this.challengeId = challengeId;
  }
}

export interface RevealHintResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked' | 'all_revealed' | 'deleted';
  hintsRevealed?: number;
  revealedHints?: string[];
  hintPenalty?: number;
}

export interface BeginGradingResult {
  status: 'acquired' | 'not_found' | 'forbidden' | 'expired' | 'already_completed' | 'in_progress' | 'retry_exhausted' | 'deleted';
  lockId?: string;
  session?: DynamicChallengeSession;
  cachedEvaluation?: DynamicEvaluationPayload;
}

export interface GiveUpSessionResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'in_progress' | 'deleted';
  evaluation?: DynamicEvaluationPayload;
}

export interface StartCampaignSessionResult {
  status: 'ok' | 'locked' | 'invalid_room';
  session?: CampaignSession;
  isReplay?: boolean;
  finalizedRecord?: ServerRoomCompletionRecord | null;
  maxAttempts?: number;
  roomDrafts?: CampaignRoomDraftSlots | null;
}

export interface CampaignHintResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked' | 'all_revealed';
  roomId?: number;
  hintsRevealed?: number;
}

export interface CampaignMistakeResult {
  status: 'ok' | 'finalized_unsuccessful' | 'not_found' | 'forbidden' | 'expired' | 'locked';
  roomId?: number;
  mistakes?: number;
  attemptsUsed?: number;
  attemptsRemaining?: number | null;
  maxAttempts?: number;
  isReplay?: boolean;
  hintsUsed?: number;
  progress?: UserServerProgress;
  leaderboardRank?: number | null;
}

export interface ForfeitCampaignRoomResult {
  status: 'ok' | 'already_finalized' | 'locked' | 'invalid_room';
  progress?: UserServerProgress;
  roomScore?: number;
  pointsAwarded?: number;
  outcome?: CampaignRoomOutcome;
  forfeited?: boolean;
  hintsUsed?: number;
  attemptsUsed?: number;
  leaderboardRank?: number | null;
}

export interface CompleteVerifiedCampaignResult {
  status:
    | 'ok'
    | 'finalized_unsuccessful'
    | 'not_found'
    | 'forbidden'
    | 'room_mismatch'
    | 'expired'
    | 'already_completed'
    | 'locked'
    | 'invalid_solution';
  progress?: UserServerProgress;
  roomScore?: number;
  pointsAwarded?: number;
  isReplay?: boolean;
  outcome?: CampaignRoomOutcome;
  firstAttemptSuccess?: boolean;
  attemptsUsed?: number;
  attemptsRemaining?: number | null;
  maxAttempts?: number;
  elapsedSeconds?: number;
  hintsUsed?: number;
  mistakes?: number;
  newlyUnlocked?: string[];
  leaderboardRank?: number | null;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  quotaScope?: 'daily' | 'monthly' | 'failed_cap';
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
}

export interface QuotaReservationResult extends QuotaCheckResult {
  reservationId?: string;
}

export interface QuotaCommitResult {
  committed: boolean;
  alreadyCommitted: boolean;
  dailyUsed: number;
  monthlyUsed: number;
}

const DEFAULT_QUOTA_RESERVATION_LEASE_TTL_MS = 90_000;

function sanitizePendingQuotaReservations(
  raw: Record<string, PendingQuotaReservation> | undefined,
  nowMs: number,
  dailyDate: string,
  monthlyDate: string
): {
  active: Record<string, PendingQuotaReservation>;
  activeDailyCount: number;
  activeMonthlyCount: number;
} {
  const active: Record<string, PendingQuotaReservation> = {};
  let activeDailyCount = 0;
  let activeMonthlyCount = 0;
  if (!raw || typeof raw !== 'object') {
    return { active, activeDailyCount, activeMonthlyCount };
  }
  for (const [id, entry] of Object.entries(raw)) {
    if (
      !id ||
      !entry ||
      typeof entry.expiresAtMs !== 'number' ||
      !Number.isFinite(entry.expiresAtMs) ||
      entry.expiresAtMs <= nowMs
    ) {
      continue;
    }
    active[id] = {
      dailyDate: entry.dailyDate,
      monthlyDate: entry.monthlyDate,
      expiresAtMs: entry.expiresAtMs,
    };
    if (entry.dailyDate === dailyDate) activeDailyCount += 1;
    if (entry.monthlyDate === monthlyDate) activeMonthlyCount += 1;
  }
  return { active, activeDailyCount, activeMonthlyCount };
}

export interface GlobalQuotaLimits {
  dailyRequestLimit: number;
  monthlyRequestLimit: number;
  dailyTokenLimit: number;
  monthlyTokenLimit: number;
}

export interface GlobalQuotaCheckResult {
  allowed: boolean;
  reason?: string;
  dailyRequests: number;
  monthlyRequests: number;
  dailyTokens: number;
  monthlyTokens: number;
}

export interface GlobalBudgetReservationResult {
  allowed: boolean;
  reason?: string;
  reservedDailyTokens: number;
  reservedMonthlyTokens: number;
  dailyRequests: number;
  monthlyRequests: number;
  dailyTokens: number;
  monthlyTokens: number;
}

export interface GlobalFeedbackReservationResult {
  allowed: boolean;
  dailyDate: string;
  used: number;
  limit: number;
  remaining: number;
  resetAtUtc: string;
  retryAfterSeconds: number;
}

export interface GlobalFeedbackUsageSnapshot {
  dailyDate: string;
  used: number;
  limit: number;
  remaining: number;
  exhausted: boolean;
  resetAtUtc: string;
}

export interface GlobalFeedbackRefundResult {
  refunded: boolean;
  dailyDate: string;
  used: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export interface CleanupResult {
  deletedDynamicSessions: number;
  deletedCampaignSessions: number;
  deletedRateLimits: number;
  deletedUsageQuotas: number;
  deletedGuestEligibility?: number;
  deletedAccountDeletionStatuses?: number;
}

export type AccountDeletionLeaseAcquisition =
  | {
      status: 'acquired';
      leaseId: string;
      record: AccountDeletionStatusRecord;
    }
  | {
      status: 'in_progress';
      retryAfterSeconds: number;
      record: AccountDeletionStatusRecord;
    }
  | {
      status: 'already_completed';
      record: AccountDeletionStatusRecord;
    };

export interface AccountDeletionExecutionSummary {
  deletedDocumentsCount: number;
  anonymizedGuestSnapshotsCount: number;
  batchesCommitted: number;
}

export interface AccountDeletionVerificationResult {
  verified: boolean;
  remainingLocations: string[];
}

export interface ClaimedGuestSnapshotRecord {
  snapshotId: string;
  claimedByUid: string;
  claimedAt: string;
}

export interface IsolationAuditAccountEntry {
  uid: string;
  callsign: string;
  totalCompletedRooms: number;
  verifiedRoomsCount: number;
  unverifiedRoomsCount: number;
  unverifiedRoomIds: number[];
  verifiedRoomIds: number[];
  migratedLocalAt: string | null;
  hasLeaderboardEntry: boolean;
  leaderboardVerified: boolean;
  leaderboardRoomsCleared: number;
  anomalyFlags: string[];
}

export interface IsolationAuditReport {
  generatedAt: string;
  mode: 'local-atomic' | 'firestore-admin';
  totalAccounts: number;
  contaminatedAccountsCount: number;
  verifiedProtectedAccountsCount: number;
  claimedGuestSnapshotsCount: number;
  accounts: IsolationAuditAccountEntry[];
}

export interface IsolationRemediationAccountOutcome {
  uid: string;
  callsign: string;
  strippedRoomIds: number[];
  preservedVerifiedRoomIds: number[];
  clearedMigratedLocalAt: boolean;
  removedUnverifiedLeaderboardEntry: boolean;
  preservedVerifiedLeaderboardEntry: boolean;
}

export interface IsolationRemediationResult {
  dryRun: boolean;
  executedAt: string;
  mode: 'local-atomic' | 'firestore-admin';
  accountsScanned: number;
  accountsModified: number;
  totalUnverifiedRoomsStripped: number;
  totalVerifiedRoomsPreserved: number;
  accounts: IsolationRemediationAccountOutcome[];
}

export interface PersistenceStore {
  readonly mode: 'local-atomic' | 'firestore-admin';
  healthCheck(): Promise<{ ok: boolean; mode: string }>;
  consumeRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  getUsageQuota(subjectKey: string, nowMs?: number): Promise<UsageQuotaRecord>;
  reserveGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    options?: {
      maxDailyFailed?: number;
      leaseTtlMs?: number;
      nowMs?: number;
      reservationId?: string;
    }
  ): Promise<QuotaReservationResult>;
  commitGenerationQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<QuotaCommitResult>;
  releaseGenerationQuota(
    subjectKey: string,
    reservationId: string,
    options?: { countAsFailure?: boolean; nowMs?: number }
  ): Promise<boolean>;
  checkAndConsumeGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    maxDailyFailed?: number
  ): Promise<QuotaCheckResult>;
  refundGenerationQuota(subjectKey: string, options?: { countAsFailure?: boolean }): Promise<void>;
  recordTokenUsage(subjectKey: string, tokens: number): Promise<void>;
  getTutorUsageQuota(subjectKey: string, nowMs?: number): Promise<UsageQuotaRecord>;
  reserveTutorQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    options?: {
      leaseTtlMs?: number;
      nowMs?: number;
      reservationId?: string;
    }
  ): Promise<QuotaReservationResult>;
  commitTutorQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<QuotaCommitResult>;
  releaseTutorQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<boolean>;
  checkAndConsumeTutorQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number
  ): Promise<QuotaCheckResult>;
  refundTutorQuota(subjectKey: string): Promise<void>;
  recordTutorTokenUsage(subjectKey: string, tokens: number): Promise<void>;
  reserveGlobalGeminiAttemptBudget(
    limits: GlobalQuotaLimits,
    reserveTokens: number,
    options?: {
      reserveRequestHeadroom?: number;
      reserveTokenHeadroom?: number;
      nowMs?: number;
    }
  ): Promise<GlobalBudgetReservationResult>;
  reconcileGlobalGeminiAttemptBudget(params: {
    reservedDailyTokens: number;
    reservedMonthlyTokens: number;
    chargedTokens: number;
  }): Promise<void>;
  checkAndConsumeGlobalGeminiQuota(limits: GlobalQuotaLimits): Promise<GlobalQuotaCheckResult>;
  recordGlobalTokenUsage(tokens: number): Promise<void>;
  getGlobalGeminiUsage(): Promise<{
    dailyDate: string;
    dailyRequests: number;
    monthlyDate: string;
    monthlyRequests: number;
    dailyTokens: number;
    monthlyTokens: number;
    reservedDailyTokens: number;
    reservedMonthlyTokens: number;
    totalTokens: number;
  }>;
  reserveGlobalFeedbackQuota(
    dailyLimit: number,
    nowMs?: number
  ): Promise<GlobalFeedbackReservationResult>;
  refundGlobalFeedbackQuota(
    expectedDailyDate?: string,
    nowMs?: number
  ): Promise<GlobalFeedbackRefundResult>;
  getGlobalFeedbackUsage(
    dailyLimit: number,
    nowMs?: number
  ): Promise<GlobalFeedbackUsageSnapshot>;
  getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null>;
  getDynamicStats(subjectKey: string): Promise<DynamicChallengeStats>;
  createDynamicSession(session: DynamicChallengeSession): Promise<void>;
  getDynamicSessionById(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    nowMs?: number
  ): Promise<DynamicChallengeSession | null>;
  saveGeneratedChallengeToLibrary(params: {
    uid: string;
    scenario: SavedScenarioRecord;
    maxAttempts: number;
    maxSavedPerUser: number;
    initialSessionId: string;
  }): Promise<{
    saved: boolean;
    libraryFull?: boolean;
    deleted?: boolean;
    count: number;
    limit: number;
    entry?: UserSavedChallengeEntry;
  }>;
  listUserSavedChallenges(
    uid: string,
    query: SavedLibraryQuery,
    limitCap: number
  ): Promise<SavedLibraryPageResult>;
  isSavedChallengeDeleted(uid: string, challengeId: string): Promise<boolean>;
  getDeletedChallengeIds(uid: string): Promise<string[]>;
  getSavedChallengeForOwner(
    uid: string,
    challengeId: string
  ): Promise<{
    status: 'ok' | 'not_found' | 'forbidden' | 'deleted';
    scenario?: SavedScenarioRecord;
    entry?: UserSavedChallengeEntry;
    attempts?: SavedChallengeAttemptRecord[];
  }>;
  saveChallengeDraft(
    uid: string,
    challengeId: string,
    draft: SavedInvestigationDraft,
    options?: { expectedRevision?: number }
  ): Promise<SaveChallengeDraftResult>;
  setChallengeFavorite(
    uid: string,
    challengeId: string,
    favorite: boolean
  ): Promise<{ status: 'ok' | 'not_found' | 'forbidden' | 'deleted'; entry?: UserSavedChallengeEntry }>;
  deleteSavedChallenge(uid: string, challengeId: string): Promise<'ok' | 'not_found' | 'forbidden'>;
  recordSavedChallengeHintReveal(
    uid: string,
    challengeId: string,
    hintsRevealed: number
  ): Promise<void>;
  recordSavedChallengeAttempt(params: {
    uid: string;
    challengeId: string;
    sessionId: string;
    runMode: DynamicRunMode;
    attemptNumber: number;
    submittedAnswer: string;
    evaluation: DynamicEvaluationPayload;
    isFinal: boolean;
    gaveUp?: boolean;
  }): Promise<void>;
  recordSavedChallengeReplayStart(
    uid: string,
    challengeId: string,
    sessionId: string,
    options?: { preserveDraft?: boolean }
  ): Promise<void>;
  recordSavedChallengeSessionLink(uid: string, challengeId: string, sessionId: string): Promise<void>;
  upsertRehydratedSavedChallenge(params: {
    uid: string;
    scenario: SavedScenarioRecord;
    entry: Omit<UserSavedChallengeEntry, 'entryId'>;
    attempts?: SavedChallengeAttemptRecord[];
    maxSavedPerUser: number;
  }): Promise<{
    status: 'ok' | 'forbidden' | 'deleted';
    scenario: SavedScenarioRecord;
    entry: UserSavedChallengeEntry;
    attempts: SavedChallengeAttemptRecord[];
  }>;
  getRecentSessionTitles(limit?: number): Promise<string[]>;
  saveValidatedPoolScenario(scenario: ValidatedPoolScenario): Promise<void>;
  getValidatedPoolScenarios(difficulty?: ChallengeDifficulty): Promise<ValidatedPoolScenario[]>;
  getCompletedScenarioKeys(subjectKey: string): Promise<string[]>;
  markScenarioCompleted(
    subjectKey: string,
    difficulty: ChallengeDifficulty,
    title: string
  ): Promise<void>;
  getEncounteredScenarioKeys(subjectKey: string): Promise<string[]>;
  markScenarioEncountered(
    subjectKey: string,
    difficulty: ChallengeDifficulty,
    title: string
  ): Promise<void>;
  getEncounterScenarioSignatures(subjectKey: string): Promise<EncounterScenarioSignature[]>;
  recordEncounterScenarioSignatures(
    subjectKey: string,
    signatures: EncounterScenarioSignature[]
  ): Promise<EncounterScenarioSignature[]>;
  revealDynamicHint(sessionId: string, ownerType: 'user' | 'guest', ownerId: string): Promise<RevealHintResult>;
  beginSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    maxRetries: number,
    lockTtlMs?: number,
    nowMs?: number
  ): Promise<BeginGradingResult>;
  completeSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    lockId: string,
    evaluation: DynamicEvaluationPayload
  ): Promise<boolean>;
  failSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    lockId: string,
    options?: { countAsRetry?: boolean }
  ): Promise<boolean>;
  giveUpDynamicSession(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    nowMs?: number
  ): Promise<GiveUpSessionResult>;
  startCampaignSession(params: {
    uid: string;
    roomId: number;
    sessionTtlMs?: number;
    nowMs?: number;
  }): Promise<StartCampaignSessionResult>;
  revealCampaignHint(
    sessionId: string,
    uid: string,
    nowMs?: number,
    targetHintsRevealed?: number
  ): Promise<CampaignHintResult>;
  recordCampaignMistake(sessionId: string, uid: string, nowMs?: number): Promise<CampaignMistakeResult>;
  forfeitCampaignRoom(params: {
    uid: string;
    roomId: number;
    sessionId?: string;
    callsign?: string;
    nowMs?: number;
  }): Promise<ForfeitCampaignRoomResult>;
  completeVerifiedCampaignSession(params: {
    uid: string;
    roomId: number;
    sessionId: string;
    callsign?: string;
    solutionValid: boolean;
    nowMs?: number;
  }): Promise<CompleteVerifiedCampaignResult>;
  getUserProgress(uid: string): Promise<UserServerProgress | null>;
  saveCampaignRoomDraft(params: {
    uid: string;
    roomId: number;
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
    nowMs?: number;
  }): Promise<SaveCampaignRoomDraftResult>;
  markIntelRead(uid: string, intelId: string): Promise<UserServerProgress>;
  migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    guestSnapshotId?: string;
    completedRooms: Record<
      string,
      {
        elapsedSeconds?: number;
        hintsUsed: number;
        mistakes?: number;
        bestScore?: number;
        outcome?: CampaignRoomOutcome;
        forfeited?: boolean;
        evaluatedAttempts?: number;
        firstAttemptSuccess?: boolean;
        completedAt?: string;
      }
    >;
    readIntelIds: string[];
  }): Promise<{
    progress: UserServerProgress;
    importedRoomsCount: number;
    skippedRoomsCount: number;
    alreadyMigrated: boolean;
    alreadyClaimedByOtherAccount?: boolean;
    claimedByUid?: string;
  }>;
  auditCampaignIsolation(): Promise<IsolationAuditReport>;
  remediateCampaignIsolation(options?: {
    dryRun?: boolean;
    targetUids?: string[];
    stripUnverifiedMigrations?: boolean;
  }): Promise<IsolationRemediationResult>;
  updateCallsignAndPublish(uid: string, callsign?: string): Promise<{
    entries: VerifiedLeaderboardEntry[];
    rank: number | null;
    totalRankedPlayers: number;
    progress: UserServerProgress;
    invalidCallsign?: boolean;
  }>;
  withdrawFromLeaderboard(uid: string): Promise<{
    entries: VerifiedLeaderboardEntry[];
    rank: null;
    totalRankedPlayers: number;
    progress: UserServerProgress;
    withdrawn: boolean;
  }>;
  getLeaderboard(limit?: number): Promise<VerifiedLeaderboardEntry[]>;
  getLeaderboardRank(uid: string): Promise<{ rank: number | null; totalRankedPlayers: number }>;
  getUserLegalAcceptance(uid: string): Promise<UserLegalAcceptanceRecord | null>;
  saveUserLegalAcceptance(record: UserLegalAcceptanceRecord): Promise<UserLegalAcceptanceRecord>;
  getGuestEligibilityByHash(tokenHash: string): Promise<GuestEligibilityRecord | null>;
  saveGuestEligibility(record: GuestEligibilityRecord): Promise<GuestEligibilityRecord>;
  exportUserAccountData(uid: string, nowMs?: number): Promise<RawStoreUserExportData>;
  verifyAccountDeletionStorageCapability(uid: string): Promise<{ available: true }>;
  isAccountDeletionBlocked(uid: string, nowMs?: number): Promise<boolean>;
  getAccountDeletionStatus(uid: string): Promise<AccountDeletionStatusRecord | null>;
  acquireAccountDeletionLease(uid: string, nowMs?: number): Promise<AccountDeletionLeaseAcquisition>;
  updateAccountDeletionStage(
    uid: string,
    leaseId: string,
    stage: string,
    nowMs?: number
  ): Promise<void>;
  markAccountDeletionFailed(
    uid: string,
    leaseId: string,
    stage: string,
    nowMs?: number
  ): Promise<void>;
  finalizeAccountDeletion(
    uid: string,
    leaseId: string,
    nowMs?: number
  ): Promise<AccountDeletionStatusRecord>;
  deleteUserAccountData(
    uid: string,
    leaseId: string,
    options?: { nowMs?: number; nowFn?: () => number; maxBatchSize?: number }
  ): Promise<AccountDeletionExecutionSummary>;
  verifyUserAccountDataDeleted(uid: string): Promise<AccountDeletionVerificationResult>;
  cleanupExpiredRecords(options?: { nowMs?: number; quotaRetentionDays?: number; maxBatch?: number }): Promise<CleanupResult>;
  flush(): Promise<void>;
}

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;
const GLOBAL_GEMINI_KEY = '__global_gemini__';
const GLOBAL_FEEDBACK_KEY = '__global_feedback__';

export function isValidCallsign(raw: string): boolean {
  return CALLSIGN_REGEX.test(raw.trim());
}

function getDateKeys(now = new Date()): { dailyDate: string; monthlyDate: string } {
  const iso = now.toISOString();
  return {
    dailyDate: iso.slice(0, 10),
    monthlyDate: iso.slice(0, 7),
  };
}

function getNextUtcMidnightInfo(nowMs: number): { resetAtUtc: string; retryAfterSeconds: number } {
  const d = new Date(nowMs);
  const nextMidnightMs = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
    0,
    0,
    0,
    0
  );
  return {
    resetAtUtc: new Date(nextMidnightMs).toISOString(),
    retryAfterSeconds: Math.max(1, Math.ceil((nextMidnightMs - nowMs) / 1000)),
  };
}

function sortLeaderboard(entries: VerifiedLeaderboardEntry[]): VerifiedLeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.roomsCleared !== a.roomsCleared) return b.roomsCleared - a.roomsCleared;
    if (b.score !== a.score) return b.score - a.score;
    if (a.hintsUsed !== b.hintsUsed) return a.hintsUsed - b.hintsUsed;
    return (a.updatedAt || '').localeCompare(b.updatedAt || '');
  });
}

export function normalizeHistoricalServerProgress(
  profile: UserServerProgress
): UserServerProgress {
  const normalizedRooms: Record<number, ServerRoomCompletionRecord> = {};
  for (const [rawId, rec] of Object.entries(profile.completedRooms ?? {})) {
    const roomId = Number(rawId);
    if (!CAMPAIGN_ROOM_SPECS[roomId] || !rec || typeof rec !== 'object') continue;
    const solved = isSolvedRoomRecord(rec);
    const outcome: CampaignRoomOutcome = solved ? 'solved' : 'unsuccessful';
    const bestScore = solved ? Math.max(250, Math.round(Number(rec.bestScore ?? 250))) : 0;
    const firstAttemptSuccess = solved ? isFirstAttemptSolveRecord(rec) : false;
    normalizedRooms[roomId] = {
      ...rec,
      roomId,
      bestScore,
      outcome,
      firstAttemptSuccess,
      forfeited: rec.forfeited === true,
    };
  }
  const normalizedDrafts: Record<number, CampaignRoomDraftSlots> = {};
  if (profile.roomDrafts && typeof profile.roomDrafts === 'object') {
    for (const [rawId, slots] of Object.entries(profile.roomDrafts)) {
      const roomId = Number(rawId);
      if (!CAMPAIGN_ROOM_SPECS[roomId] || !slots || typeof slots !== 'object') continue;
      const cleanOfficial = sanitizeStoredCampaignDraft(roomId, slots.officialDraft, false);
      const cleanReplay = sanitizeStoredCampaignDraft(roomId, slots.replayDraft, true);
      if (cleanOfficial || cleanReplay) {
        normalizedDrafts[roomId] = {
          roomId,
          officialDraft: cleanOfficial,
          replayDraft: cleanReplay,
        };
      }
    }
  }
  return {
    ...profile,
    leaderboardHidden: profile.leaderboardHidden === true,
    completedRooms: normalizedRooms,
    roomDrafts: normalizedDrafts,
  };
}

const MAX_CAMPAIGN_DRAFT_STATE_BYTES = 24_000;
const MAX_CAMPAIGN_DRAFT_NOTES_CHARS = 8_000;

function parseDraftTimestampMs(iso: unknown): number {
  if (typeof iso !== 'string' || !iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function sanitizeStoredCampaignDraft(
  roomId: number,
  raw: unknown,
  expectedIsReplay: boolean
): CampaignRoomSavedDraftRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (!rec.puzzleState || typeof rec.puzzleState !== 'object' || Array.isArray(rec.puzzleState)) {
    return null;
  }
  const updatedAt =
    typeof rec.updatedAt === 'string' && Number.isFinite(Date.parse(rec.updatedAt))
      ? rec.updatedAt
      : new Date(0).toISOString();
  const out: CampaignRoomSavedDraftRecord = {
    roomId,
    puzzleState: rec.puzzleState as Record<string, unknown>,
    isReplay: expectedIsReplay,
    updatedAt,
  };
  if (typeof rec.notes === 'string') {
    out.notes = rec.notes.slice(0, MAX_CAMPAIGN_DRAFT_NOTES_CHARS);
  }
  if (typeof rec.completed === 'boolean') {
    out.completed = rec.completed;
  }
  if (typeof rec.hintsRevealed === 'number' && Number.isFinite(rec.hintsRevealed)) {
    out.hintsRevealed = Math.max(0, Math.min(3, Math.floor(rec.hintsRevealed)));
  }
  if (typeof rec.attemptsUsed === 'number' && Number.isFinite(rec.attemptsUsed)) {
    out.attemptsUsed = Math.max(0, Math.min(3, Math.floor(rec.attemptsUsed)));
  }
  return out;
}

function buildEmptyDraftSlots(roomId: number): CampaignRoomDraftSlots {
  return { roomId, officialDraft: null, replayDraft: null };
}

function applyCampaignRoomDraftToProfile(
  profile: UserServerProgress,
  params: {
    roomId: number;
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
    nowMs: number;
  }
): { result: SaveCampaignRoomDraftResult; mutated: boolean } {
  const { roomId, isReplay, nowMs } = params;
  const currentSlots = profile.roomDrafts?.[roomId]
    ? {
        roomId,
        officialDraft: sanitizeStoredCampaignDraft(
          roomId,
          profile.roomDrafts[roomId].officialDraft,
          false
        ),
        replayDraft: sanitizeStoredCampaignDraft(
          roomId,
          profile.roomDrafts[roomId].replayDraft,
          true
        ),
      }
    : buildEmptyDraftSlots(roomId);

  let serializedState = '{}';
  try {
    serializedState = JSON.stringify(params.puzzleState ?? {});
  } catch {
    return {
      result: { status: 'payload_too_large', drafts: currentSlots },
      mutated: false,
    };
  }
  if (Buffer.byteLength(serializedState, 'utf8') > MAX_CAMPAIGN_DRAFT_STATE_BYTES) {
    return {
      result: { status: 'payload_too_large', drafts: currentSlots },
      mutated: false,
    };
  }

  const parsedPuzzleState = JSON.parse(serializedState) as Record<string, unknown>;
  const safeNotes =
    typeof params.notes === 'string'
      ? params.notes.slice(0, MAX_CAMPAIGN_DRAFT_NOTES_CHARS)
      : undefined;

  const existingSlot = isReplay ? currentSlots.replayDraft : currentSlots.officialDraft;
  const existingRecord = profile.completedRooms?.[roomId];
  const isOfficiallyVerified = Boolean(existingRecord && existingRecord.verified === true);

  // Never overwrite a completed/finalized official attempt record once verified.
  if (!isReplay && isOfficiallyVerified && existingSlot?.completed === true) {
    return {
      result: { status: 'official_locked', drafts: currentSlots },
      mutated: false,
    };
  }

  const existingMs = parseDraftTimestampMs(existingSlot?.updatedAt);
  const incomingMs = parseDraftTimestampMs(params.updatedAt);

  if (existingSlot && incomingMs > 0 && incomingMs < existingMs) {
    return {
      result: { status: 'stale', drafts: currentSlots },
      mutated: false,
    };
  }

  const effectiveMs =
    incomingMs > 0
      ? Math.max(incomingMs, existingMs)
      : Math.max(nowMs, existingMs + 1);
  const effectiveIso = new Date(effectiveMs).toISOString();

  const nextDraft: CampaignRoomSavedDraftRecord = {
    roomId,
    puzzleState: parsedPuzzleState,
    ...(safeNotes !== undefined ? { notes: safeNotes } : {}),
    isReplay: Boolean(isReplay),
    completed: Boolean(params.completed),
    ...(typeof params.hintsRevealed === 'number' && Number.isFinite(params.hintsRevealed)
      ? { hintsRevealed: Math.max(0, Math.min(3, Math.floor(params.hintsRevealed))) }
      : {}),
    ...(typeof params.attemptsUsed === 'number' && Number.isFinite(params.attemptsUsed)
      ? { attemptsUsed: Math.max(0, Math.min(3, Math.floor(params.attemptsUsed))) }
      : {}),
    updatedAt: effectiveIso,
  };

  const nextSlots: CampaignRoomDraftSlots = {
    roomId,
    officialDraft: isReplay ? currentSlots.officialDraft : nextDraft,
    replayDraft: isReplay ? nextDraft : currentSlots.replayDraft,
  };

  profile.roomDrafts = {
    ...(profile.roomDrafts ?? {}),
    [roomId]: nextSlots,
  };
  profile.updatedAt = new Date(nowMs).toISOString();
  return {
    result: { status: 'ok', drafts: nextSlots },
    mutated: true,
  };
}

function summarizeProgressForLeaderboard(
  progress: UserServerProgress
): Omit<VerifiedLeaderboardEntry, 'verified'> & { verifiedRoomsCount: number } {
  const normalized = normalizeHistoricalServerProgress(progress);
  const verifiedRooms = getVerifiedCompletedRooms(normalized.completedRooms);
  const records = Object.values(verifiedRooms);
  const solvedRecords = records.filter((r) => isSolvedRoomRecord(r));
  return {
    uid: normalized.uid,
    callsign: normalized.callsign,
    score: solvedRecords.reduce((sum, r) => sum + r.bestScore, 0),
    roomsCleared: solvedRecords.length,
    roomsCompleted: records.length,
    unsuccessfulRooms: records.length - solvedRecords.length,
    firstAttemptSolves: solvedRecords.filter((r) => isFirstAttemptSolveRecord(r)).length,
    totalTimeSeconds: records.reduce((sum, r) => sum + r.bestTimeSeconds, 0),
    hintsUsed: records.reduce((sum, r) => sum + r.hintsUsed, 0),
    achievementsUnlocked: normalized.unlockedAchievements.length,
    updatedAt: new Date().toISOString(),
    verifiedRoomsCount: records.length,
  };
}

function buildIsolationAuditEntry(
  profile: UserServerProgress,
  lbEntry?: VerifiedLeaderboardEntry | null
): IsolationAuditAccountEntry {
  const verifiedRoomIds: number[] = [];
  const unverifiedRoomIds: number[] = [];
  for (const [rawId, rec] of Object.entries(profile.completedRooms ?? {})) {
    const roomId = Number(rawId);
    if (!Number.isInteger(roomId) || !rec || typeof rec !== 'object') continue;
    if (rec.verified === true) {
      verifiedRoomIds.push(roomId);
    } else {
      unverifiedRoomIds.push(roomId);
    }
  }
  verifiedRoomIds.sort((a, b) => a - b);
  unverifiedRoomIds.sort((a, b) => a - b);

  const anomalyFlags: string[] = [];
  if (unverifiedRoomIds.length > 0 && profile.migratedLocalAt) {
    anomalyFlags.push('unverified_migrated_rooms');
  } else if (unverifiedRoomIds.length > 0) {
    anomalyFlags.push('unverified_rooms_without_migration_marker');
  }
  if (verifiedRoomIds.length > 0 && unverifiedRoomIds.length > 0) {
    anomalyFlags.push('mixed_verified_and_unverified_rooms');
  }
  if (lbEntry && verifiedRoomIds.length === 0) {
    anomalyFlags.push('unverified_leaderboard_entry');
  }
  if (lbEntry && profile.leaderboardHidden === true) {
    anomalyFlags.push('withdrawn_user_still_on_leaderboard');
  }

  return {
    uid: profile.uid,
    callsign: profile.callsign || '',
    totalCompletedRooms: verifiedRoomIds.length + unverifiedRoomIds.length,
    verifiedRoomsCount: verifiedRoomIds.length,
    unverifiedRoomsCount: unverifiedRoomIds.length,
    unverifiedRoomIds,
    verifiedRoomIds,
    migratedLocalAt: profile.migratedLocalAt ?? null,
    hasLeaderboardEntry: Boolean(lbEntry),
    leaderboardVerified: Boolean(lbEntry?.verified),
    leaderboardRoomsCleared: lbEntry?.roomsCleared ?? 0,
    anomalyFlags,
  };
}

function recomputeSafeAchievementsFromVerifiedRooms(
  verifiedRooms: Record<number, ServerRoomCompletionRecord>,
  readIntelIds: string[],
  previousAchievements: string[]
): string[] {
  const base = new Set(computeServerAchievements(verifiedRooms, readIntelIds));
  if (previousAchievements.includes('speedrunner')) {
    const qualifiesSpeedrunner = Object.values(verifiedRooms).some(
      (r) => r && isSolvedRoomRecord(r) && (r.hintsUsed ?? 0) === 0 && isFirstAttemptSolveRecord(r)
    );
    if (qualifiesSpeedrunner) {
      base.add('speedrunner');
    }
  }
  if (previousAchievements.includes('containment_commander')) {
    const room8 = verifiedRooms[8];
    if (room8 && isSolvedRoomRecord(room8) && isFirstAttemptSolveRecord(room8)) {
      base.add('containment_commander');
    }
  }
  return Array.from(base);
}

function isRoomUnlockedForProgress(completed: Record<number, ServerRoomCompletionRecord>, roomId: number): boolean {
  if (roomId === 1) return true;
  return completed[roomId - 1]?.verified === true || completed[roomId]?.verified === true;
}

function computeQuotaExpiryMs(nowMs: number, retentionDays: number): number {
  return nowMs + retentionDays * 86_400_000;
}

function stripDuplicateLeadingNumbering(text: string): string {
  return text
    .replace(/^(?:\s*(?:\d+[.)]\s+|step\s+\d+\s*[:.\-–—]\s+|[-•*]\s+))+/i, '')
    .trim();
}

function replaceInlineEvidenceIdsWithLabels(
  text: string,
  evidenceById: Map<string, DynamicEvidenceItem>
): string {
  if (!text) return '';
  let result = text.replace(/\(\s*(ev-\d+)\s*\)/gi, (_m, id: string) => {
    const ev = evidenceById.get(id.toLowerCase());
    return ev ? `(${ev.label})` : '';
  });
  result = result.replace(/\b(ev-\d+)\b/gi, (match, id: string) => {
    const ev = evidenceById.get(id.toLowerCase());
    return ev ? ev.label : match;
  });
  return result.replace(/\s{2,}/g, ' ').trim();
}

function normalizeCleanStepList(
  items: string[] | undefined,
  evidenceById: Map<string, DynamicEvidenceItem>
): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const cleaned = replaceInlineEvidenceIdsWithLabels(
      stripDuplicateLeadingNumbering(raw),
      evidenceById
    );
    if (!cleaned) continue;
    const key = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function resolveSupportingEvidenceFromSession(
  session: Pick<
    DynamicChallengeSession,
    | 'evidence'
    | 'supportingEvidence'
    | 'keyEvidenceSupportingSolution'
    | 'canonicalScenario'
  >,
  evidenceById: Map<string, DynamicEvidenceItem>
): SupportingEvidenceFinding[] {
  const evidenceByLabel = new Map(
    session.evidence.map((ev) => [ev.label.trim().toLowerCase(), ev])
  );

  // 1. Prefer explicit structured supportingEvidence
  if (Array.isArray(session.supportingEvidence) && session.supportingEvidence.length > 0) {
    const normalized: SupportingEvidenceFinding[] = [];
    for (const item of session.supportingEvidence) {
      const matched =
        (item.evidenceId ? evidenceById.get(item.evidenceId.toLowerCase()) : undefined) ??
        (item.artifactLabel ? evidenceByLabel.get(item.artifactLabel.trim().toLowerCase()) : undefined);
      const artifactLabel =
        matched?.label ||
        replaceInlineEvidenceIdsWithLabels(item.artifactLabel || '', evidenceById);
      const finding = replaceInlineEvidenceIdsWithLabels(
        (item.finding || '').replace(/^\s*ev-\d+\s*[:\-–—]\s*/i, ''),
        evidenceById
      );
      const supportsConclusion = replaceInlineEvidenceIdsWithLabels(
        (item.supportsConclusion || '').replace(/^\s*ev-\d+\s*[:\-–—]\s*/i, ''),
        evidenceById
      );
      if (!artifactLabel || (!finding && !supportsConclusion)) continue;
      normalized.push({
        ...(matched?.id ? { evidenceId: matched.id } : item.evidenceId ? { evidenceId: item.evidenceId } : {}),
        artifactLabel,
        finding: finding || supportsConclusion,
        supportsConclusion,
      });
    }
    if (normalized.length > 0) return normalized;
  }

  // 2. Derive accurately from canonicalScenario.evidenceRelationships when stored
  if (session.canonicalScenario?.evidenceRelationships?.length) {
    const canonicalItems: SupportingEvidenceFinding[] = [];
    for (const rel of session.canonicalScenario.evidenceRelationships) {
      if (rel.isDistractor) continue;
      const matched = evidenceById.get(rel.evidenceId.toLowerCase());
      const artifactLabel = matched?.label || `${rel.sourceDevice} ${rel.artifactType}`.trim();
      const finding = replaceInlineEvidenceIdsWithLabels(rel.provesWhat, evidenceById);
      if (!artifactLabel || !finding) continue;
      canonicalItems.push({
        ...(matched?.id ? { evidenceId: matched.id } : {}),
        artifactLabel,
        finding,
        supportsConclusion:
          session.canonicalScenario.rootCause.summary
            ? `Corroborates the confirmed root cause on ${session.canonicalScenario.rootCause.primaryDeviceOrComponent}.`
            : '',
      });
    }
    if (canonicalItems.length > 0) return canonicalItems;
  }

  // 3. Upgrade legacy keyEvidenceSupportingSolution lines (stripping raw "ev-1:" prefixes and resolving clickable IDs)
  if (
    Array.isArray(session.keyEvidenceSupportingSolution) &&
    session.keyEvidenceSupportingSolution.length > 0
  ) {
    const upgraded: SupportingEvidenceFinding[] = [];
    for (const rawLine of session.keyEvidenceSupportingSolution) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      const prefixMatch = trimmed.match(/^\s*(ev-\d+)\s*[:\-–—]\s*(.+)$/i);
      if (prefixMatch) {
        const matched = evidenceById.get(prefixMatch[1].toLowerCase());
        const body = replaceInlineEvidenceIdsWithLabels(prefixMatch[2].trim(), evidenceById);
        upgraded.push({
          ...(matched?.id ? { evidenceId: matched.id } : {}),
          artifactLabel: matched?.label || 'Evidence Artifact',
          finding: body,
          supportsConclusion: '',
        });
        continue;
      }
      // Try matching an existing evidence label at the start of the string or inside it
      let matchedEv: DynamicEvidenceItem | undefined;
      for (const ev of session.evidence) {
        if (trimmed.toLowerCase().includes(ev.label.toLowerCase())) {
          matchedEv = ev;
          break;
        }
      }
      const cleaned = replaceInlineEvidenceIdsWithLabels(trimmed, evidenceById);
      if (matchedEv) {
        const strippedBody = cleaned
          .replace(new RegExp(`^${matchedEv.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[:\\-–—]?\\s*`, 'i'), '')
          .trim();
        upgraded.push({
          evidenceId: matchedEv.id,
          artifactLabel: matchedEv.label,
          finding: strippedBody || cleaned,
          supportsConclusion: '',
        });
      } else {
        upgraded.push({
          artifactLabel: 'Investigation Evidence',
          finding: cleaned,
          supportsConclusion: '',
        });
      }
    }
    if (upgraded.length > 0) return upgraded;
  }

  return session.evidence.slice(0, 4).map((ev) => ({
    evidenceId: ev.id,
    artifactLabel: ev.label,
    finding: `${ev.category} artifact reviewed during the investigation.`,
    supportsConclusion: '',
  }));
}

export function buildSessionSolutionBreakdown(
  session: Pick<
    DynamicChallengeSession,
    | 'domain'
    | 'difficulty'
    | 'title'
    | 'expectedAnswer'
    | 'explanation'
    | 'evaluationCriteria'
    | 'evidence'
    | 'incidentSummary'
    | 'rootCause'
    | 'supportingEvidence'
    | 'stepByStepExplanation'
    | 'containmentSteps'
    | 'remediationSteps'
    | 'recoverySteps'
    | 'verificationSteps'
    | 'keyTakeaways'
    | 'keyEvidenceSupportingSolution'
    | 'cybersecurityConcepts'
    | 'defensiveRecommendations'
    | 'canonicalScenario'
    | 'investigationFields'
    | 'gradingRules'
  >
): DynamicSolutionBreakdown {
  const safeEvidence = Array.isArray(session.evidence) ? session.evidence : [];
  const evidenceById = new Map<string, DynamicEvidenceItem>(
    safeEvidence
      .filter((ev): ev is DynamicEvidenceItem => Boolean(ev && typeof ev.id === 'string'))
      .map((ev) => [ev.id.toLowerCase(), ev])
  );

  const supportingEvidence = resolveSupportingEvidenceFromSession(session, evidenceById);
  const keyEvidence =
    Array.isArray(session.supportingEvidence) && session.supportingEvidence.length > 0
      ? supportingEvidence.map((item) =>
          item.supportsConclusion
            ? `${item.artifactLabel}: ${item.finding} ${item.supportsConclusion}`
            : `${item.artifactLabel}: ${item.finding}`
        )
      : Array.isArray(session.keyEvidenceSupportingSolution) &&
          session.keyEvidenceSupportingSolution.length > 0
        ? session.keyEvidenceSupportingSolution
            .filter((line): line is string => typeof line === 'string' && line.trim().length > 0)
            .map((line) => replaceInlineEvidenceIdsWithLabels(line.trim(), evidenceById))
            .filter(Boolean)
        : supportingEvidence.map((item) =>
            item.supportsConclusion
              ? `${item.artifactLabel}: ${item.finding} ${item.supportsConclusion}`
              : `${item.artifactLabel}: ${item.finding}`
          );

  // Determine Root Cause without silently inventing missing root cause on legacy records
  const explicitRootCause =
    typeof session.rootCause === 'string' &&
    session.rootCause.trim().length > 0 &&
    !isRemediationDisguisedAsRootCause(session.rootCause)
      ? replaceInlineEvidenceIdsWithLabels(session.rootCause.trim(), evidenceById)
      : null;

  const canonicalRootCause =
    !explicitRootCause && session.canonicalScenario?.rootCause?.summary
      ? replaceInlineEvidenceIdsWithLabels(
          [
            session.canonicalScenario.rootCause.summary.trim(),
            session.canonicalScenario.rootCause.mechanism?.trim(),
          ]
            .filter(Boolean)
            .join(' '),
          evidenceById
        )
      : null;

  const resolvedRootCause = explicitRootCause ?? canonicalRootCause;

  // Incident Summary: prefer explicit summary, else derive from canonicalScenario, else use explanation if distinct (never copy raw briefing)
  const incidentSummary =
    typeof session.incidentSummary === 'string' && session.incidentSummary.trim().length > 0
      ? replaceInlineEvidenceIdsWithLabels(session.incidentSummary.trim(), evidenceById)
      : session.canonicalScenario?.rootCause?.summary
        ? replaceInlineEvidenceIdsWithLabels(
            `Investigation of ${session.canonicalScenario.title} confirmed a ${session.canonicalScenario.domain} security failure on ${session.canonicalScenario.rootCause.primaryDeviceOrComponent}: ${session.canonicalScenario.rootCause.summary}`,
            evidenceById
          )
        : session.explanation?.trim()
          ? replaceInlineEvidenceIdsWithLabels(session.explanation.trim(), evidenceById)
          : undefined;

  const stepByStepExplanation = normalizeCleanStepList(
    session.stepByStepExplanation && session.stepByStepExplanation.length > 0
      ? session.stepByStepExplanation
      : session.canonicalScenario?.incidentTimeline?.length
        ? session.canonicalScenario.incidentTimeline.map(
            (ev) => `${ev.actorOrDevice}: ${ev.event}`
          )
        : session.explanation?.trim()
          ? [session.explanation.trim()]
          : [],
    evidenceById
  );

  const containmentSteps = normalizeCleanStepList(session.containmentSteps, evidenceById);

  const remediationSteps = normalizeCleanStepList(
    session.remediationSteps && session.remediationSteps.length > 0
      ? session.remediationSteps
      : session.canonicalScenario?.remediationSteps?.length
        ? session.canonicalScenario.remediationSteps
            .slice()
            .sort((a, b) => a.stepOrder - b.stepOrder)
            .map((s) => `${s.targetDeviceOrControl}: ${s.action}`)
        : session.defensiveRecommendations && session.defensiveRecommendations.length > 0
          ? session.defensiveRecommendations
          : [],
    evidenceById
  );

  const recoverySteps = normalizeCleanStepList(session.recoverySteps, evidenceById);

  const verificationSteps = normalizeCleanStepList(
    session.verificationSteps && session.verificationSteps.length > 0
      ? session.verificationSteps
      : session.canonicalScenario?.expectedPostRemediationBehavior ?? [],
    evidenceById
  );

  const keyTakeaways = normalizeCleanStepList(
    session.keyTakeaways && session.keyTakeaways.length > 0
      ? session.keyTakeaways
      : session.cybersecurityConcepts && session.cybersecurityConcepts.length > 0
        ? session.cybersecurityConcepts
        : [],
    evidenceById
  );

  const cybersecurityConcepts =
    session.cybersecurityConcepts && session.cybersecurityConcepts.length > 0
      ? session.cybersecurityConcepts
      : [session.domain, `${session.difficulty} Incident Analysis`];

  const defensiveRecommendations =
    remediationSteps.length > 0
      ? remediationSteps
      : session.defensiveRecommendations && session.defensiveRecommendations.length > 0
        ? normalizeCleanStepList(session.defensiveRecommendations, evidenceById)
        : session.evaluationCriteria && session.evaluationCriteria.length > 0
          ? normalizeCleanStepList(session.evaluationCriteria, evidenceById)
          : [];

  const expectedAnswerText = typeof session.expectedAnswer === 'string' ? session.expectedAnswer : '';

  const hasSelectionTasks =
    Array.isArray(session.investigationFields) &&
    session.investigationFields.length > 0 &&
    Array.isArray(session.gradingRules) &&
    session.gradingRules.length > 0;

  let canonicalAnswersByField: Record<string, string | string[]> | undefined;
  let optionExplanationsByField: Record<string, DynamicOptionExplanation[]> | undefined;
  if (hasSelectionTasks) {
    const unlockedAnalysis = buildDynamicUnlockedOptionAnalysis(
      session.investigationFields!,
      session.gradingRules!
    );
    canonicalAnswersByField = unlockedAnalysis.canonicalAnswersByField;
    optionExplanationsByField = Object.fromEntries(
      Object.entries(unlockedAnalysis.optionExplanationsByField).map(([fieldId, items]) => [
        fieldId,
        items.map((item) => ({
          ...item,
          explanation: replaceInlineEvidenceIdsWithLabels(item.explanation, evidenceById),
        })),
      ])
    );
  }

  return {
    correctSolution: expectedAnswerText,
    ...(incidentSummary ? { incidentSummary } : {}),
    rootCause: resolvedRootCause,
    ...(canonicalAnswersByField ? { canonicalAnswersByField } : {}),
    ...(optionExplanationsByField ? { optionExplanationsByField } : {}),
    supportingEvidence,
    stepByStepExplanation,
    ...(containmentSteps.length > 0 ? { containmentSteps } : {}),
    ...(remediationSteps.length > 0 ? { remediationSteps } : {}),
    ...(recoverySteps.length > 0 ? { recoverySteps } : {}),
    ...(verificationSteps.length > 0 ? { verificationSteps } : {}),
    ...(keyTakeaways.length > 0 ? { keyTakeaways } : {}),
    keyEvidence,
    cybersecurityConcepts,
    defensiveRecommendations,
  };
}

function buildUserEntryId(uid: string, challengeId: string): string {
  return `${uid}__${challengeId}`;
}

function getDraftRevision(draft: SavedInvestigationDraft | null | undefined): number {
  const rev = draft?.revision;
  return typeof rev === 'number' && Number.isInteger(rev) && rev >= 0 ? rev : 0;
}

function toFirestoreThreadDocId(threadKey: string): string {
  const sanitized = threadKey.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '');
  return (sanitized || 'thread').slice(0, 128);
}

export function resolveEffectiveDynamicDraft(entry: {
  draftState?: SavedInvestigationDraft | null;
  replayDraftState?: SavedInvestigationDraft | null;
}): SavedInvestigationDraft | null {
  const primary =
    entry.draftState && typeof entry.draftState === 'object' ? entry.draftState : null;
  const legacyReplay = (
    entry as { replayDraftState?: SavedInvestigationDraft | null }
  ).replayDraftState;
  const replay = legacyReplay && typeof legacyReplay === 'object' ? legacyReplay : null;
  if (!primary && !replay) return null;
  if (!primary) return replay;
  if (!replay) return primary;
  const primaryRev =
    typeof primary.revision === 'number' && Number.isInteger(primary.revision) && primary.revision >= 0
      ? primary.revision
      : null;
  const replayRev =
    typeof replay.revision === 'number' && Number.isInteger(replay.revision) && replay.revision >= 0
      ? replay.revision
      : null;
  if (primaryRev !== null && replayRev !== null && primaryRev !== replayRev) {
    return replayRev > primaryRev ? replay : primary;
  }
  if (primaryRev !== null && primaryRev > 0 && replayRev === null) {
    return primary;
  }
  if (replayRev !== null && replayRev > 0 && primaryRev === null) {
    return replay;
  }
  const primaryTs = primary.updatedAt ? Date.parse(primary.updatedAt) : NaN;
  const replayTs = replay.updatedAt ? Date.parse(replay.updatedAt) : NaN;
  if (Number.isFinite(replayTs) && (!Number.isFinite(primaryTs) || replayTs >= primaryTs)) {
    return replay;
  }
  return primary;
}

export function summarizeSavedChallengeEntry(
  entry: UserSavedChallengeEntry,
  attempts?: SavedChallengeAttemptRecord[]
): UserSavedChallengeSummary {
  const draft = resolveEffectiveDynamicDraft(entry);
  const markedLinesCount =
    draft?.markedLines && typeof draft.markedLines === 'object' && !Array.isArray(draft.markedLines)
      ? Object.keys(draft.markedLines).length
      : 0;
  const selectedAnswerValues =
    draft?.selectedAnswers &&
    typeof draft.selectedAnswers === 'object' &&
    !Array.isArray(draft.selectedAnswers)
      ? Object.values(draft.selectedAnswers)
      : [];
  const hasSelectedAnswers = selectedAnswerValues.some((v) =>
    Array.isArray(v) ? v.length > 0 : typeof v === 'string' && v.trim().length > 0
  );
  const hasDraft = Boolean(
    draft &&
      ((typeof draft.answer === 'string' && draft.answer.trim().length > 0) ||
        hasSelectedAnswers ||
        (typeof draft.notes === 'string' && draft.notes.trim().length > 0) ||
        (Array.isArray(draft.bookmarkedEvidenceIds) && draft.bookmarkedEvidenceIds.length > 0) ||
        markedLinesCount > 0)
  );
  const hasInProgressReplayDraft = Boolean(
    entry.status === 'completed' && draft && draft.completed !== true && hasDraft
  );
  const maxScore = typeof entry.maxScore === 'number' && entry.maxScore > 0 ? entry.maxScore : 1000;
  const bestScore = typeof entry.bestScore === 'number' ? entry.bestScore : 0;
  const explicitBestPct =
    typeof entry.bestScorePercent === 'number' && Number.isFinite(entry.bestScorePercent)
      ? Math.min(100, Math.max(0, Math.round(entry.bestScorePercent)))
      : 0;
  const evalBestPct =
    entry.latestEvaluation &&
    !entry.latestEvaluation.gaveUp &&
    typeof entry.latestEvaluation.scorePercent === 'number'
      ? Math.min(100, Math.max(0, Math.round(entry.latestEvaluation.scorePercent)))
      : 0;
  let attemptsBestPct = 0;
  if (Array.isArray(attempts)) {
    for (const att of attempts) {
      if (!att || att.evaluation?.gaveUp) continue;
      if (typeof att.evaluation?.scorePercent === 'number' && Number.isFinite(att.evaluation.scorePercent)) {
        attemptsBestPct = Math.max(
          attemptsBestPct,
          Math.min(100, Math.max(0, Math.round(att.evaluation.scorePercent)))
        );
      }
    }
  }
  const directBestPct = Math.max(explicitBestPct, evalBestPct, attemptsBestPct);
  const resolvedBestScorePercent =
    directBestPct > 0
      ? directBestPct
      : bestScore > 0
        ? Math.min(100, Math.max(0, Math.round((bestScore / maxScore) * 100)))
        : 0;

  return {
    challengeId: entry.challengeId,
    incidentId: entry.incidentId ?? 'INC-001',
    title: entry.title ?? 'Untitled Challenge',
    domain: entry.domain ?? 'Security Operations',
    difficulty: entry.difficulty ?? 'Medium',
    severity: entry.severity ?? 'Medium',
    environment: entry.environment ?? 'Enterprise Production Network',
    maxScore,
    source: entry.source ?? 'live_generated',
    version: typeof entry.version === 'number' ? entry.version : 1,
    generatedAt: entry.generatedAt || entry.lastPlayedAt || new Date().toISOString(),
    status: entry.status === 'completed' ? 'completed' : 'unfinished',
    solved: Boolean(entry.solved),
    gaveUp: Boolean(entry.gaveUp),
    solutionUnlocked: Boolean(entry.solutionUnlocked),
    bestScore,
    bestScorePercent: resolvedBestScorePercent,
    attemptsCount: typeof entry.attemptsCount === 'number' ? entry.attemptsCount : 0,
    maxAttempts: typeof entry.maxAttempts === 'number' ? entry.maxAttempts : 3,
    replayCount: typeof entry.replayCount === 'number' ? entry.replayCount : 0,
    hintsRevealed: typeof entry.hintsRevealed === 'number' ? entry.hintsRevealed : 0,
    favorite: Boolean(entry.favorite),
    lastPlayedAt: entry.lastPlayedAt || entry.generatedAt || new Date().toISOString(),
    completedAt: entry.completedAt ?? null,
    hasDraft,
    hasInProgressReplayDraft,
    draftRevision:
      draft &&
      typeof draft.revision === 'number' &&
      Number.isInteger(draft.revision) &&
      draft.revision >= 0
        ? draft.revision
        : null,
    ...(draft ? { draftCompleted: draft.completed === true } : {}),
  };
}

function filterAndPaginateSavedChallenges(
  entries: UserSavedChallengeEntry[],
  query: SavedLibraryQuery,
  limitCap: number
): SavedLibraryPageResult {
  const summary = {
    total: entries.length,
    unfinished: entries.filter((e) => e.status === 'unfinished').length,
    completed: entries.filter((e) => e.status === 'completed').length,
    favorites: entries.filter((e) => e.favorite).length,
    limit: limitCap,
  };

  let filtered = entries;

  if (query.q && query.q.trim().length > 0) {
    const q = query.q.trim().toLowerCase();
    filtered = filtered.filter(
      (e) =>
        (e.title ?? '').toLowerCase().includes(q) ||
        (e.domain ?? '').toLowerCase().includes(q) ||
        (e.incidentId ?? '').toLowerCase().includes(q) ||
        (e.environment ?? '').toLowerCase().includes(q)
    );
  }

  if (query.domain && query.domain !== 'all' && query.domain !== 'Any') {
    const targetDomain = query.domain.toLowerCase();
    filtered = filtered.filter((e) => (e.domain ?? '').toLowerCase().includes(targetDomain));
  }

  if (query.difficulty && query.difficulty !== 'all') {
    filtered = filtered.filter((e) => e.difficulty === query.difficulty);
  }

  if (query.status && query.status !== 'all') {
    filtered = filtered.filter((e) => e.status === query.status);
  }

  if (query.favoriteOnly) {
    filtered = filtered.filter((e) => Boolean(e.favorite));
  }

  if (query.dateRange && query.dateRange !== 'all') {
    const days = query.dateRange === '7d' ? 7 : query.dateRange === '30d' ? 30 : 90;
    const cutoff = Date.now() - days * 86_400_000;
    filtered = filtered.filter((e) => {
      const ts = Date.parse(e.generatedAt ?? '');
      return Number.isFinite(ts) && ts >= cutoff;
    });
  }

  const sortBy = query.sortBy ?? 'lastPlayedAt';
  const sortOrder = query.sortOrder ?? (sortBy === 'title' ? 'asc' : 'desc');
  const dir = sortOrder === 'asc' ? 1 : -1;

  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'title') {
      return (a.title ?? '').localeCompare(b.title ?? '') * dir;
    }
    if (sortBy === 'bestScore') {
      const aScore = a.bestScore ?? 0;
      const bScore = b.bestScore ?? 0;
      if (aScore !== bScore) return (aScore - bScore) * dir;
      return (a.lastPlayedAt ?? '').localeCompare(b.lastPlayedAt ?? '') * -1;
    }
    if (sortBy === 'generatedAt') {
      return (a.generatedAt ?? '').localeCompare(b.generatedAt ?? '') * dir;
    }
    return (a.lastPlayedAt ?? '').localeCompare(b.lastPlayedAt ?? '') * dir;
  });

  const pageSize = Math.min(100, Math.max(1, Math.floor(query.pageSize ?? 12)));
  const totalFiltered = sorted.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const page = Math.min(totalPages, Math.max(1, Math.floor(query.page ?? 1)));
  const start = (page - 1) * pageSize;

  return {
    items: sorted.slice(start, start + pageSize).map((entry) => summarizeSavedChallengeEntry(entry)),
    totalFiltered,
    page,
    pageSize,
    totalPages,
    summary,
  };
}

function emptyDynamicStats(nowMs = Date.now()): DynamicChallengeStats {
  return {
    challengesAttempted: 0,
    challengesSolved: 0,
    totalPoints: 0,
    averageScorePercent: 0,
    evaluatedSessionsCount: 0,
    totalScorePercentSum: 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function getSessionLinkedChallengeId(session: Partial<DynamicChallengeSession> & Record<string, unknown>): string | undefined {
  if (typeof session.challengeId === 'string' && session.challengeId.trim()) {
    return session.challengeId.trim();
  }
  const legacySavedId = (session as { savedChallengeId?: unknown }).savedChallengeId;
  if (typeof legacySavedId === 'string' && legacySavedId.trim()) {
    return legacySavedId.trim();
  }
  return undefined;
}

function recomputeSubjectDynamicStats(
  entries: UserSavedChallengeEntry[],
  sessions: DynamicChallengeSession[],
  nowMs = Date.now()
): DynamicChallengeStats {
  const byChallenge = new Map<
    string,
    {
      attempted: boolean;
      solved: boolean;
      bestScore: number;
      evaluated: boolean;
      bestScorePercent: number;
    }
  >();

  for (const entry of entries) {
    if (!entry?.challengeId) continue;
    const maxScore = typeof entry.maxScore === 'number' && entry.maxScore > 0 ? entry.maxScore : 1000;
    const bestScore =
      typeof entry.bestScore === 'number' && Number.isFinite(entry.bestScore)
        ? Math.max(0, Math.round(entry.bestScore))
        : 0;
    const rawEvalPct =
      entry.latestEvaluation &&
      !entry.latestEvaluation.gaveUp &&
      typeof entry.latestEvaluation.scorePercent === 'number' &&
      Number.isFinite(entry.latestEvaluation.scorePercent)
        ? Math.min(100, Math.max(0, Math.round(entry.latestEvaluation.scorePercent)))
        : 0;
    const rawEntryPct =
      typeof entry.bestScorePercent === 'number' && Number.isFinite(entry.bestScorePercent)
        ? Math.min(100, Math.max(0, Math.round(entry.bestScorePercent)))
        : 0;
    const resolvedPct =
      Math.max(rawEntryPct, rawEvalPct) > 0
        ? Math.max(rawEntryPct, rawEvalPct)
        : bestScore > 0
          ? Math.min(100, Math.max(0, Math.round((bestScore / maxScore) * 100)))
          : 0;
    const hasEval = Boolean(
      (entry.latestEvaluation && !entry.latestEvaluation.gaveUp) ||
        bestScore > 0 ||
        rawEntryPct > 0 ||
        (typeof entry.attemptsCount === 'number' && entry.attemptsCount > 0)
    );
    const attempted = Boolean(
      hasEval ||
        entry.solved ||
        entry.gaveUp ||
        entry.status === 'completed' ||
        (typeof entry.lastSubmittedAnswer === 'string' && entry.lastSubmittedAnswer.trim().length > 0)
    );
    byChallenge.set(entry.challengeId, {
      attempted,
      solved: Boolean(entry.solved || entry.latestEvaluation?.correct),
      bestScore,
      evaluated: hasEval,
      bestScorePercent: hasEval ? resolvedPct : 0,
    });
  }

  for (const session of sessions) {
    if (!session || session.isReplay || session.runMode === 'replay') continue;
    const key = getSessionLinkedChallengeId(session as unknown as Record<string, unknown>) || session.sessionId;
    if (!key) continue;
    const existing = byChallenge.get(key);
    const bestScore =
      typeof session.bestPointsAwarded === 'number' && Number.isFinite(session.bestPointsAwarded)
        ? Math.max(0, Math.round(session.bestPointsAwarded))
        : session.cachedEvaluation && !session.cachedEvaluation.gaveUp
          ? Math.max(0, Math.round(session.cachedEvaluation.score ?? 0))
          : 0;
    const hasEval =
      typeof session.bestScorePercent === 'number' ||
      Boolean(session.cachedEvaluation && !session.cachedEvaluation.gaveUp);
    const evalPct =
      typeof session.bestScorePercent === 'number' && Number.isFinite(session.bestScorePercent)
        ? Math.min(100, Math.max(0, Math.round(session.bestScorePercent)))
        : session.cachedEvaluation &&
            !session.cachedEvaluation.gaveUp &&
            typeof session.cachedEvaluation.scorePercent === 'number'
          ? Math.min(100, Math.max(0, Math.round(session.cachedEvaluation.scorePercent)))
          : 0;
    byChallenge.set(key, {
      attempted: Boolean(
        existing?.attempted ||
          session.statsAttemptRecorded ||
          hasEval ||
          session.gaveUp ||
          session.status === 'completed'
      ),
      solved: Boolean(
        existing?.solved || session.statsSolvedRecorded || session.cachedEvaluation?.correct
      ),
      bestScore: Math.max(existing?.bestScore ?? 0, bestScore),
      evaluated: Boolean(existing?.evaluated || hasEval),
      bestScorePercent: Math.max(existing?.bestScorePercent ?? 0, hasEval ? evalPct : 0),
    });
  }

  let challengesAttempted = 0;
  let challengesSolved = 0;
  let totalPoints = 0;
  let evaluatedSessionsCount = 0;
  let totalScorePercentSum = 0;
  for (const item of byChallenge.values()) {
    if (item.attempted) challengesAttempted += 1;
    if (item.solved) challengesSolved += 1;
    totalPoints += item.bestScore;
    if (item.evaluated) {
      evaluatedSessionsCount += 1;
      totalScorePercentSum += item.bestScorePercent;
    }
  }
  return {
    challengesAttempted,
    challengesSolved,
    totalPoints,
    evaluatedSessionsCount,
    totalScorePercentSum,
    averageScorePercent:
      evaluatedSessionsCount > 0 ? Math.round(totalScorePercentSum / evaluatedSessionsCount) : 0,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function applyDynamicStatsForEvaluation(
  prevStats: DynamicChallengeStats | undefined,
  session: DynamicChallengeSession,
  evaluation: DynamicEvaluationPayload,
  nowMs = Date.now()
): {
  nextStats: DynamicChallengeStats;
  nextBestScorePercent: number;
} {
  const base = prevStats ?? emptyDynamicStats(nowMs);
  const deltaAttempted = session.statsAttemptRecorded ? 0 : 1;
  const isSolvedNow = Boolean(evaluation.correct);
  const deltaSolved = !session.statsSolvedRecorded && isSolvedNow ? 1 : 0;

  const prevBestPoints = session.bestPointsAwarded ?? 0;
  const nextBestPoints = Math.max(prevBestPoints, evaluation.score);
  const deltaPoints = Math.max(0, nextBestPoints - prevBestPoints);

  const evalPercent =
    typeof evaluation.scorePercent === 'number'
      ? Math.min(100, Math.max(0, Math.round(evaluation.scorePercent)))
      : evaluation.correct
      ? 100
      : 0;
  const hadEvaluation = typeof session.bestScorePercent === 'number';
  const prevBestPercent = session.bestScorePercent ?? 0;
  const nextBestPercent = hadEvaluation ? Math.max(prevBestPercent, evalPercent) : evalPercent;
  const deltaEvaluatedCount = hadEvaluation ? 0 : 1;
  const deltaScorePercent = hadEvaluation
    ? Math.max(0, nextBestPercent - prevBestPercent)
    : nextBestPercent;

  const evaluatedSessionsCount = base.evaluatedSessionsCount + deltaEvaluatedCount;
  const totalScorePercentSum = base.totalScorePercentSum + deltaScorePercent;

  return {
    nextBestScorePercent: nextBestPercent,
    nextStats: {
      challengesAttempted: base.challengesAttempted + deltaAttempted,
      challengesSolved: base.challengesSolved + deltaSolved,
      totalPoints: base.totalPoints + deltaPoints,
      evaluatedSessionsCount,
      totalScorePercentSum,
      averageScorePercent:
        evaluatedSessionsCount > 0 ? Math.round(totalScorePercentSum / evaluatedSessionsCount) : 0,
      updatedAt: new Date(nowMs).toISOString(),
    },
  };
}

function applyDynamicStatsForSolutionView(
  prevStats: DynamicChallengeStats | undefined,
  session: DynamicChallengeSession,
  nowMs = Date.now()
): DynamicChallengeStats {
  const base = prevStats ?? emptyDynamicStats(nowMs);
  const deltaAttempted = session.statsAttemptRecorded ? 0 : 1;
  return {
    ...base,
    challengesAttempted: base.challengesAttempted + deltaAttempted,
    updatedAt: new Date(nowMs).toISOString(),
  };
}

function buildGiveUpEvaluation(session: DynamicChallengeSession): DynamicEvaluationPayload {
  const prev = session.cachedEvaluation;
  const breakdown = buildSessionSolutionBreakdown(session);
  const attemptsUsed = 0;
  const maxAttempts = session.maxAttempts ?? 3;
  const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
  return {
    sessionId: session.sessionId,
    resultStatus: prev?.resultStatus ?? 'incorrect',
    correct: false,
    scorePercent: prev?.scorePercent ?? 0,
    score: isReplay ? 0 : session.bestPointsAwarded ?? prev?.score ?? 0,
    pointsAwarded: 0,
    maxScore: session.maxScore,
    hintsUsed: session.hintsRevealed,
    hintPenalty: session.hintsRevealed * 75,
    feedback:
      prev?.feedback ??
      'Solution guide opened for learning review. Examine the technical walkthrough, key evidence, and defensive controls below.',
    whatYouGotRight: prev?.whatYouGotRight ?? prev?.keyPointsCovered ?? [],
    whatYouMissed: prev?.whatYouMissed ?? prev?.keyPointsMissed ?? [],
    keyPointsCovered: prev?.keyPointsCovered ?? [],
    keyPointsMissed: prev?.keyPointsMissed ?? [],
    recommendedNextSteps:
      prev?.recommendedNextSteps && prev.recommendedNextSteps.length > 0
        ? prev.recommendedNextSteps
        : [
            'Walk through the step-by-step technical explanation below and map each point back to the forensic evidence artifacts.',
          ],
    attemptsUsed,
    maxAttempts,
    attemptsRemaining: 0,
    canRetry: false,
    completed: true,
    gaveUp: true,
    isReplay,
    unrankedPractice: isReplay,
    solutionBreakdown: breakdown,
    alreadySubmitted: false,
  };
}

export function buildTutorQuotaKey(subjectKey: string): string {
  return subjectKey.startsWith('tutor:') ? subjectKey : `tutor:${subjectKey}`;
}

export class LocalAtomicStore implements PersistenceStore {
  public readonly mode = 'local-atomic' as const;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly sessions = new Map<string, DynamicChallengeSession>();
  private readonly campaignSessions = new Map<string, CampaignSession>();
  private readonly rateLimits = new Map<string, { count: number; windowStart: number; expiresAt: number }>();
  private readonly quotas = new Map<string, UsageQuotaRecord>();
  private readonly dynamicStats = new Map<string, DynamicChallengeStats>();
  private readonly entitlements = new Map<string, SubscriptionEntitlementRecord>();
  private readonly users = new Map<string, UserServerProgress>();
  private readonly leaderboard = new Map<string, VerifiedLeaderboardEntry>();
  private readonly claimedGuestSnapshots = new Map<string, ClaimedGuestSnapshotRecord>();
  private readonly recentTitles: string[] = [];
  private readonly validatedPool = new Map<string, ValidatedPoolScenario>();
  private readonly completedScenarios = new Map<string, string[]>();
  private readonly encounteredScenarios = new Map<string, string[]>();
  private readonly encounterSignatures = new Map<string, EncounterScenarioSignature[]>();
  private readonly savedScenarios = new Map<string, SavedScenarioRecord>();
  private readonly userSavedChallenges = new Map<string, UserSavedChallengeEntry>();
  private readonly challengeAttempts = new Map<string, SavedChallengeAttemptRecord[]>();
  private readonly deletedChallenges = new Map<string, DeletedChallengeTombstoneRecord>();
  private readonly legalAcceptances = new Map<string, UserLegalAcceptanceRecord>();
  private readonly guestEligibility = new Map<string, GuestEligibilityRecord>();
  private tombstoneReadError: Error | null = null;

  private readonly files: {
    sessions: string;
    campaignSessions: string;
    quotas: string;
    dynamicStats: string;
    entitlements: string;
    users: string;
    leaderboard: string;
    claimedGuestSnapshots: string;
    validatedPool: string;
    completedScenarios: string;
    encounteredScenarios: string;
    encounterSignatures: string;
    savedScenarios: string;
    userSavedChallenges: string;
    challengeAttempts: string;
    deletedChallenges: string;
    legalAcceptances: string;
    guestEligibility: string;
  };

  constructor(private readonly config: ServerConfig) {
    this.files = {
      sessions: path.join(config.dataDir, 'dynamic-sessions.json'),
      campaignSessions: path.join(config.dataDir, 'campaign-sessions.json'),
      quotas: path.join(config.dataDir, 'usage-quotas.json'),
      dynamicStats: path.join(config.dataDir, 'dynamic-stats.json'),
      entitlements: path.join(config.dataDir, 'entitlements.json'),
      users: path.join(config.dataDir, 'users-progress.json'),
      leaderboard: path.join(config.dataDir, 'verified-leaderboard.json'),
      claimedGuestSnapshots: path.join(config.dataDir, 'claimed-guest-snapshots.json'),
      validatedPool: path.join(config.dataDir, 'validated-fallback-pool.json'),
      completedScenarios: path.join(config.dataDir, 'completed-scenarios.json'),
      encounteredScenarios: path.join(config.dataDir, 'encountered-scenarios.json'),
      encounterSignatures: path.join(config.dataDir, 'encounter-signatures.json'),
      savedScenarios: path.join(config.dataDir, 'saved-scenarios.json'),
      userSavedChallenges: path.join(config.dataDir, 'user-saved-challenges.json'),
      challengeAttempts: path.join(config.dataDir, 'dynamic-attempts.json'),
      deletedChallenges: path.join(config.dataDir, 'deleted-dynamic-challenges.json'),
      legalAcceptances: path.join(config.dataDir, 'legal-acceptances.json'),
      guestEligibility: path.join(config.dataDir, 'guest-eligibility-tokens.json'),
    };
    this.ensureDir();
    this.hydrateFromDisk();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.config.dataDir)) {
      fs.mkdirSync(this.config.dataDir, { recursive: true });
    }
  }

  private readJsonFile<T>(filePath: string, fallback: T): T {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    this.ensureDir();
    const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  }

  private assertTombstonesAvailable(): void {
    if (this.tombstoneReadError) {
      throw new Error(
        `Deletion tombstone store is unavailable: ${this.tombstoneReadError.message}`
      );
    }
  }

  private hydrateFromDisk(): void {
    const now = Date.now();
    // Hydrate durable deletion tombstones FIRST so deleted challenges never resurrect on restart
    if (fs.existsSync(this.files.deletedChallenges)) {
      try {
        const rawText = fs.readFileSync(this.files.deletedChallenges, 'utf-8');
        const parsed = JSON.parse(rawText) as unknown;
        if (!Array.isArray(parsed)) {
          throw new Error('Corrupted deleted-dynamic-challenges.json format (expected array).');
        }
        for (const item of parsed) {
          if (
            item &&
            typeof item === 'object' &&
            typeof (item as DeletedChallengeTombstoneRecord).uid === 'string' &&
            typeof (item as DeletedChallengeTombstoneRecord).challengeId === 'string'
          ) {
            const rec = item as DeletedChallengeTombstoneRecord;
            this.deletedChallenges.set(buildUserEntryId(rec.uid, rec.challengeId), {
              uid: rec.uid,
              challengeId: rec.challengeId,
              deletedAt: typeof rec.deletedAt === 'string' ? rec.deletedAt : new Date(now).toISOString(),
              cleanupComplete: Boolean(rec.cleanupComplete),
              updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : new Date(now).toISOString(),
            });
          }
        }
      } catch (err) {
        this.tombstoneReadError =
          err instanceof Error ? err : new Error('Failed to load deletion tombstones.');
      }
    }

    const rawSessions = this.readJsonFile<DynamicChallengeSession[]>(this.files.sessions, []);
    let sessionsDirty = false;
    const purgedLegacySubjects = new Set<string>();
    const purgedLegacySessionIds = new Set<string>();
    const purgedLegacyChallengeIds = new Set<string>();

    const validRawSessions: DynamicChallengeSession[] = [];
    if (Array.isArray(rawSessions)) {
      for (const s of rawSessions) {
        if (!s || typeof s.sessionId !== 'string') {
          sessionsDirty = true;
          continue;
        }
        const linkedCid = getSessionLinkedChallengeId(
          s as unknown as Record<string, unknown>
        );
        if (!hasSelectionGradingTasks(s)) {
          sessionsDirty = true;
          purgedLegacySessionIds.add(s.sessionId);
          if (linkedCid) purgedLegacyChallengeIds.add(linkedCid);
          if (s.ownerType && s.ownerId) {
            purgedLegacySubjects.add(`${s.ownerType}:${s.ownerId}`);
          }
          continue;
        }
        if (s.expiresAt <= now) {
          sessionsDirty = true;
          continue;
        }
        if (s.status === 'grading') {
          s.status = 'failed';
          s.gradingStartedAt = null;
          s.gradingLockExpiresAt = null;
          s.gradingLockId = null;
        } else {
          s.gradingLockExpiresAt = s.gradingLockExpiresAt ?? null;
          s.gradingLockId = s.gradingLockId ?? null;
        }
        validRawSessions.push(s);
      }
    } else {
      sessionsDirty = true;
    }

    const rawCampaignSessions = this.readJsonFile<CampaignSession[]>(this.files.campaignSessions, []);
    for (const cs of rawCampaignSessions) {
      if (cs && typeof cs.sessionId === 'string' && cs.expiresAt > now) {
        this.campaignSessions.set(cs.sessionId, cs);
      }
    }

    const rawQuotas = this.readJsonFile<UsageQuotaRecord[]>(this.files.quotas, []);
    for (const q of rawQuotas) {
      if (q && typeof q.subjectKey === 'string') {
        if (q.subjectKey === GLOBAL_GEMINI_KEY) {
          // Clear any leftover in-flight reservations after process restart
          q.reservedDailyTokens = 0;
          q.reservedMonthlyTokens = 0;
        }
        this.quotas.set(q.subjectKey, q);
      }
    }

    const rawDynamicStats = this.readJsonFile<Record<string, DynamicChallengeStats>>(
      this.files.dynamicStats,
      {}
    );
    if (rawDynamicStats && typeof rawDynamicStats === 'object') {
      for (const [key, st] of Object.entries(rawDynamicStats)) {
        if (st && typeof st.challengesAttempted === 'number') {
          this.dynamicStats.set(key, st);
        }
      }
    }

    const rawEnts = this.readJsonFile<SubscriptionEntitlementRecord[]>(this.files.entitlements, []);
    for (const e of rawEnts) {
      if (e && typeof e.uid === 'string') this.entitlements.set(e.uid, e);
    }

    const rawUsers = this.readJsonFile<UserServerProgress[]>(this.files.users, []);
    for (const u of rawUsers) {
      if (u && typeof u.uid === 'string') this.users.set(u.uid, u);
    }

    const rawLb = this.readJsonFile<VerifiedLeaderboardEntry[]>(this.files.leaderboard, []);
    for (const entry of rawLb) {
      if (entry && typeof entry.uid === 'string' && entry.verified === true && entry.roomsCleared > 0) {
        this.leaderboard.set(entry.uid, entry);
      }
    }

    const rawClaimedSnapshots = this.readJsonFile<ClaimedGuestSnapshotRecord[]>(
      this.files.claimedGuestSnapshots,
      []
    );
    for (const claim of rawClaimedSnapshots) {
      if (
        claim &&
        typeof claim.snapshotId === 'string' &&
        typeof claim.claimedByUid === 'string'
      ) {
        this.claimedGuestSnapshots.set(claim.snapshotId, claim);
      }
    }

    const rawLegalAcceptances = this.readJsonFile<UserLegalAcceptanceRecord[]>(
      this.files.legalAcceptances,
      []
    );
    if (Array.isArray(rawLegalAcceptances)) {
      for (const rec of rawLegalAcceptances) {
        if (rec && typeof rec.uid === 'string' && typeof rec.termsVersion === 'string') {
          this.legalAcceptances.set(rec.uid, rec);
        }
      }
    }

    const rawGuestEligibility = this.readJsonFile<GuestEligibilityRecord[]>(
      this.files.guestEligibility,
      []
    );
    if (Array.isArray(rawGuestEligibility)) {
      for (const rec of rawGuestEligibility) {
        if (
          rec &&
          typeof rec.tokenHash === 'string' &&
          typeof rec.expiresAtMs === 'number' &&
          rec.expiresAtMs > now
        ) {
          this.guestEligibility.set(rec.tokenHash, rec);
        }
      }
    }

    const rawPool = this.readJsonFile<ValidatedPoolScenario[]>(this.files.validatedPool, []);
    let poolDirty = false;
    if (Array.isArray(rawPool)) {
      for (const item of rawPool) {
        if (item && typeof item.title === 'string' && typeof item.difficulty === 'string' && hasSelectionGradingTasks(item)) {
          const key = normalizeScenarioKey(item.difficulty, item.title);
          this.validatedPool.set(key, item);
        } else {
          poolDirty = true;
        }
      }
    } else {
      poolDirty = true;
    }

    const rawCompleted = this.readJsonFile<Record<string, string[]>>(
      this.files.completedScenarios,
      {}
    );
    if (rawCompleted && typeof rawCompleted === 'object') {
      for (const [subjectKey, keys] of Object.entries(rawCompleted)) {
        if (Array.isArray(keys)) {
          this.completedScenarios.set(
            subjectKey,
            keys.filter((k): k is string => typeof k === 'string').slice(-200)
          );
        }
      }
    }

    const rawEncountered = this.readJsonFile<Record<string, string[]>>(
      this.files.encounteredScenarios,
      {}
    );
    if (rawEncountered && typeof rawEncountered === 'object') {
      for (const [subjectKey, keys] of Object.entries(rawEncountered)) {
        if (Array.isArray(keys)) {
          this.encounteredScenarios.set(
            subjectKey,
            keys.filter((k): k is string => typeof k === 'string').slice(-300)
          );
        }
      }
    }

    const rawEncounterSigs = this.readJsonFile<Record<string, unknown[]>>(
      this.files.encounterSignatures,
      {}
    );
    if (rawEncounterSigs && typeof rawEncounterSigs === 'object') {
      for (const [subjectKey, list] of Object.entries(rawEncounterSigs)) {
        if (Array.isArray(list)) {
          const validSigs = list
            .map((item) => sanitizeEncounterSignature(item))
            .filter((item): item is EncounterScenarioSignature => Boolean(item));
          if (validSigs.length > 0) {
            this.encounterSignatures.set(
              subjectKey,
              mergeEncounterSignatures([], validSigs, MAX_ENCOUNTER_HISTORY_ENTRIES)
            );
          }
        }
      }
    }

    const rawSavedScenarios = this.readJsonFile<SavedScenarioRecord[]>(
      this.files.savedScenarios,
      []
    );
    let savedScenariosDirty = false;
    if (Array.isArray(rawSavedScenarios)) {
      for (const sc of rawSavedScenarios) {
        if (sc && typeof sc.challengeId === 'string' && typeof sc.ownerUid === 'string') {
          if (this.deletedChallenges.has(buildUserEntryId(sc.ownerUid, sc.challengeId))) {
            savedScenariosDirty = true;
          } else if (hasSelectionGradingTasks(sc)) {
            this.savedScenarios.set(sc.challengeId, sc);
          } else {
            savedScenariosDirty = true;
            purgedLegacyChallengeIds.add(sc.challengeId);
            purgedLegacySubjects.add(`user:${sc.ownerUid}`);
          }
        } else {
          savedScenariosDirty = true;
        }
      }
    } else {
      savedScenariosDirty = true;
    }

    const rawUserSaved = this.readJsonFile<UserSavedChallengeEntry[]>(
      this.files.userSavedChallenges,
      []
    );
    let userSavedDirty = false;
    if (Array.isArray(rawUserSaved)) {
      for (const entry of rawUserSaved) {
        if (
          !entry ||
          typeof entry.entryId !== 'string' ||
          typeof entry.uid !== 'string' ||
          typeof entry.challengeId !== 'string'
        ) {
          userSavedDirty = true;
          continue;
        }
        if (this.deletedChallenges.has(buildUserEntryId(entry.uid, entry.challengeId))) {
          userSavedDirty = true;
          continue;
        }
        const linkedScenario = this.savedScenarios.get(entry.challengeId);
        const isLegacyOrOrphan =
          purgedLegacyChallengeIds.has(entry.challengeId) ||
          hasExplicitLegacyDynamicMarker(entry) ||
          !linkedScenario ||
          linkedScenario.ownerUid !== entry.uid ||
          !hasSelectionGradingTasks(linkedScenario);
        if (isLegacyOrOrphan) {
          userSavedDirty = true;
          purgedLegacyChallengeIds.add(entry.challengeId);
          purgedLegacySubjects.add(`user:${entry.uid}`);
          continue;
        }
        this.userSavedChallenges.set(entry.entryId, entry);
      }
    } else {
      userSavedDirty = true;
    }

    // Populate in-memory sessions while excluding any session linked to a purged legacy or deleted challenge
    for (const s of validRawSessions) {
      const linkedCid = getSessionLinkedChallengeId(
        s as unknown as Record<string, unknown>
      );
      if (
        linkedCid &&
        s.ownerType === 'user' &&
        this.deletedChallenges.has(buildUserEntryId(s.ownerId, linkedCid))
      ) {
        sessionsDirty = true;
        continue;
      }
      if (linkedCid && purgedLegacyChallengeIds.has(linkedCid)) {
        sessionsDirty = true;
        purgedLegacySessionIds.add(s.sessionId);
        if (s.ownerType && s.ownerId) {
          purgedLegacySubjects.add(`${s.ownerType}:${s.ownerId}`);
        }
        continue;
      }
      this.sessions.set(s.sessionId, s);
    }

    const rawAttempts = this.readJsonFile<unknown>(
      this.files.challengeAttempts,
      []
    );
    let attemptsDirty = false;
    let candidateAttempts: unknown[] = [];
    if (Array.isArray(rawAttempts)) {
      candidateAttempts = rawAttempts;
    } else if (rawAttempts && typeof rawAttempts === 'object') {
      attemptsDirty = true;
      candidateAttempts = Object.values(rawAttempts as Record<string, unknown>).flatMap((value) =>
        Array.isArray(value) ? value : []
      );
    } else {
      attemptsDirty = true;
    }
    for (const rawAttempt of candidateAttempts) {
      const attempt = rawAttempt as SavedChallengeAttemptRecord;
      if (
        !attempt ||
        typeof attempt.challengeId !== 'string' ||
        typeof attempt.uid !== 'string'
      ) {
        attemptsDirty = true;
        continue;
      }
      if (this.deletedChallenges.has(buildUserEntryId(attempt.uid, attempt.challengeId))) {
        attemptsDirty = true;
        continue;
      }
      const linkedScenario = this.savedScenarios.get(attempt.challengeId);
      const isLegacyOrOrphan =
        purgedLegacyChallengeIds.has(attempt.challengeId) ||
        (attempt.sessionId ? purgedLegacySessionIds.has(attempt.sessionId) : false) ||
        !linkedScenario ||
        linkedScenario.ownerUid !== attempt.uid;
      if (isLegacyOrOrphan) {
        attemptsDirty = true;
        purgedLegacySubjects.add(`user:${attempt.uid}`);
        continue;
      }
      const key = buildUserEntryId(attempt.uid, attempt.challengeId);
      const list = this.challengeAttempts.get(key) ?? [];
      list.push(attempt);
      this.challengeAttempts.set(key, list);
    }

    // Reconcile dynamicStats for any subject affected by purged legacy records & persist cleaned disk files
    if (purgedLegacySubjects.size > 0) {
      let statsDirty = false;
      for (const subjectKey of purgedLegacySubjects) {
        if (!this.dynamicStats.has(subjectKey)) continue;
        const uid = subjectKey.startsWith('user:') ? subjectKey.slice('user:'.length) : null;
        const remainingEntries = uid
          ? Array.from(this.userSavedChallenges.values()).filter((e) => e.uid === uid)
          : [];
        const remainingSessions = Array.from(this.sessions.values()).filter(
          (s) => `${s.ownerType}:${s.ownerId}` === subjectKey
        );
        this.dynamicStats.set(
          subjectKey,
          recomputeSubjectDynamicStats(remainingEntries, remainingSessions, now)
        );
        statsDirty = true;
      }
      if (statsDirty) {
        this.persistDynamicStats();
      }
    }

    if (sessionsDirty && fs.existsSync(this.files.sessions)) {
      this.persistSessions();
    }
    if (poolDirty && fs.existsSync(this.files.validatedPool)) {
      this.persistValidatedPool();
    }
    if (savedScenariosDirty && fs.existsSync(this.files.savedScenarios)) {
      this.persistSavedScenarios();
    }
    if (userSavedDirty && fs.existsSync(this.files.userSavedChallenges)) {
      this.persistUserSavedChallenges();
    }
    if (attemptsDirty && fs.existsSync(this.files.challengeAttempts)) {
      this.persistChallengeAttempts();
    }
  }

  private persistSessions(): void {
    this.writeJsonAtomic(this.files.sessions, Array.from(this.sessions.values()));
  }

  private persistCampaignSessions(): void {
    this.writeJsonAtomic(this.files.campaignSessions, Array.from(this.campaignSessions.values()));
  }

  private persistQuotas(): void {
    this.writeJsonAtomic(this.files.quotas, Array.from(this.quotas.values()));
  }

  private persistDynamicStats(): void {
    this.writeJsonAtomic(
      this.files.dynamicStats,
      Object.fromEntries(this.dynamicStats.entries())
    );
  }

  private persistUsers(): void {
    this.writeJsonAtomic(this.files.users, Array.from(this.users.values()));
  }

  private persistLeaderboard(): void {
    this.writeJsonAtomic(
      this.files.leaderboard,
      sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, 200)
    );
  }

  private persistClaimedGuestSnapshots(): void {
    this.writeJsonAtomic(
      this.files.claimedGuestSnapshots,
      Array.from(this.claimedGuestSnapshots.values())
    );
  }

  private persistLegalAcceptances(): void {
    this.writeJsonAtomic(
      this.files.legalAcceptances,
      Array.from(this.legalAcceptances.values())
    );
  }

  private persistGuestEligibility(): void {
    this.writeJsonAtomic(
      this.files.guestEligibility,
      Array.from(this.guestEligibility.values())
    );
  }

  private persistValidatedPool(): void {
    const items = Array.from(this.validatedPool.values())
      .sort((a, b) => b.validatedAt.localeCompare(a.validatedAt))
      .slice(0, 60);
    this.writeJsonAtomic(this.files.validatedPool, items);
  }

  private persistCompletedScenarios(): void {
    this.writeJsonAtomic(
      this.files.completedScenarios,
      Object.fromEntries(this.completedScenarios.entries())
    );
  }

  private persistEncounteredScenarios(): void {
    this.writeJsonAtomic(
      this.files.encounteredScenarios,
      Object.fromEntries(this.encounteredScenarios.entries())
    );
  }

  private persistEncounterSignatures(): void {
    this.writeJsonAtomic(
      this.files.encounterSignatures,
      Object.fromEntries(this.encounterSignatures.entries())
    );
  }

  private recordEncounterSignaturesSync(
    subjectKey: string,
    incoming: EncounterScenarioSignature[]
  ): EncounterScenarioSignature[] {
    const valid = incoming
      .map((s) => sanitizeEncounterSignature(s))
      .filter((s): s is EncounterScenarioSignature => Boolean(s));
    const current = this.encounterSignatures.get(subjectKey) ?? [];
    if (valid.length === 0) return [...current];

    const merged = mergeEncounterSignatures(current, valid, MAX_ENCOUNTER_HISTORY_ENTRIES);
    this.encounterSignatures.set(subjectKey, merged);
    this.persistEncounterSignatures();

    // Keep legacy title-key array synchronized for backward-compatible callers
    const existingKeys = this.encounteredScenarios.get(subjectKey) ?? [];
    const keySet = new Set(existingKeys);
    let keysChanged = false;
    for (const sig of valid) {
      const legacyKey = normalizeScenarioKey(sig.difficulty, sig.titleKey);
      if (legacyKey && !keySet.has(legacyKey)) {
        keySet.add(legacyKey);
        keysChanged = true;
      }
    }
    if (keysChanged) {
      this.encounteredScenarios.set(
        subjectKey,
        Array.from(keySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES)
      );
      this.persistEncounteredScenarios();
    }

    return [...merged];
  }

  private persistSavedScenarios(): void {
    this.writeJsonAtomic(
      this.files.savedScenarios,
      Array.from(this.savedScenarios.values())
    );
  }

  private persistUserSavedChallenges(): void {
    this.writeJsonAtomic(
      this.files.userSavedChallenges,
      Array.from(this.userSavedChallenges.values())
    );
  }

  private persistChallengeAttempts(): void {
    const allAttempts: SavedChallengeAttemptRecord[] = [];
    for (const list of this.challengeAttempts.values()) {
      allAttempts.push(...list);
    }
    this.writeJsonAtomic(this.files.challengeAttempts, allAttempts);
  }

  private persistDeletedChallenges(): void {
    this.writeJsonAtomic(
      this.files.deletedChallenges,
      Array.from(this.deletedChallenges.values())
    );
  }

  private recordCompletedScenarioSync(
    subjectKey: string,
    difficulty: ChallengeDifficulty,
    title: string
  ): void {
    const key = normalizeScenarioKey(difficulty, title);
    const existing = this.completedScenarios.get(subjectKey) ?? [];
    if (!existing.includes(key)) {
      const next = [...existing, key].slice(-200);
      this.completedScenarios.set(subjectKey, next);
      this.persistCompletedScenarios();
    }
    const legacySig = legacyScenarioKeyToSignature(key);
    if (legacySig) {
      this.recordEncounterSignaturesSync(subjectKey, [legacySig]);
    }
  }

  private async runWithLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => current);
    this.locks.set(key, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }

  private pruneSessions(now = Date.now()): void {
    for (const [id, session] of this.sessions.entries()) {
      if (session.expiresAt + 60_000 <= now) {
        this.sessions.delete(id);
      }
    }
    while (this.sessions.size >= this.config.maxDynamicSessions) {
      const oldest = this.sessions.keys().next().value;
      if (!oldest) break;
      this.sessions.delete(oldest);
    }
  }

  private pruneCampaignSessions(now = Date.now()): void {
    for (const [id, session] of this.campaignSessions.entries()) {
      if (session.expiresAt + 60_000 <= now) {
        this.campaignSessions.delete(id);
      }
    }
    while (this.campaignSessions.size > 5000) {
      const oldest = this.campaignSessions.keys().next().value;
      if (!oldest) break;
      this.campaignSessions.delete(oldest);
    }
  }

  async healthCheck(): Promise<{ ok: boolean; mode: string }> {
    const probePath = path.join(this.config.dataDir, `.health-${crypto.randomUUID()}.tmp`);
    try {
      this.ensureDir();
      fs.accessSync(this.config.dataDir, fs.constants.R_OK | fs.constants.W_OK);
      fs.writeFileSync(probePath, 'ok', 'utf-8');
      const readBack = fs.readFileSync(probePath, 'utf-8');
      if (readBack !== 'ok') {
        return { ok: false, mode: this.mode };
      }
      return { ok: true, mode: this.mode };
    } catch {
      return { ok: false, mode: this.mode };
    } finally {
      try {
        if (fs.existsSync(probePath)) fs.unlinkSync(probePath);
      } catch {
        // Ignore probe cleanup failure
      }
    }
  }

  async consumeRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    return this.runWithLock(`rl:${bucketKey}`, () => {
      const now = Date.now();
      const current = this.rateLimits.get(bucketKey);
      if (!current || now - current.windowStart >= windowMs) {
        this.rateLimits.set(bucketKey, { count: 1, windowStart: now, expiresAt: now + windowMs * 2 });
        return {
          allowed: true,
          retryAfterSeconds: Math.ceil(windowMs / 1000),
          remaining: Math.max(0, limit - 1),
        };
      }
      if (current.count >= limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil((current.windowStart + windowMs - now) / 1000));
        return { allowed: false, retryAfterSeconds, remaining: 0 };
      }
      current.count += 1;
      current.expiresAt = current.windowStart + windowMs * 2;
      return {
        allowed: true,
        retryAfterSeconds: Math.max(1, Math.ceil((current.windowStart + windowMs - now) / 1000)),
        remaining: Math.max(0, limit - current.count),
      };
    });
  }

  async getUsageQuota(subjectKey: string, nowMs?: number): Promise<UsageQuotaRecord> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys(nowMs !== undefined ? new Date(nowMs) : new Date());
      const existing = this.quotas.get(subjectKey);
      if (!existing) {
        return {
          subjectKey,
          dailyDate,
          dailyCount: 0,
          dailyFailedCount: 0,
          dailyTokens: 0,
          reservedDailyTokens: 0,
          monthlyDate,
          monthlyCount: 0,
          monthlyTokens: 0,
          reservedMonthlyTokens: 0,
          totalTokens: 0,
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        ...existing,
        dailyDate,
        dailyCount: existing.dailyDate === dailyDate ? existing.dailyCount : 0,
        dailyFailedCount: existing.dailyDate === dailyDate ? existing.dailyFailedCount ?? 0 : 0,
        dailyTokens: existing.dailyDate === dailyDate ? existing.dailyTokens ?? 0 : 0,
        reservedDailyTokens: existing.dailyDate === dailyDate ? existing.reservedDailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: existing.monthlyDate === monthlyDate ? existing.monthlyCount : 0,
        monthlyTokens: existing.monthlyDate === monthlyDate ? existing.monthlyTokens ?? 0 : 0,
        reservedMonthlyTokens: existing.monthlyDate === monthlyDate ? existing.reservedMonthlyTokens ?? 0 : 0,
      };
    });
  }

  async reserveGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    options?: {
      maxDailyFailed?: number;
      leaseTtlMs?: number;
      nowMs?: number;
      reservationId?: string;
    }
  ): Promise<QuotaReservationResult> {
    const maxDailyFailed = options?.maxDailyFailed ?? this.config.maxDailyFailedGenerations;
    const leaseTtlMs = Math.max(
      1_000,
      Math.min(600_000, options?.leaseTtlMs ?? DEFAULT_QUOTA_RESERVATION_LEASE_TTL_MS)
    );
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const now = options?.nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      const dailyUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const dailyFailed = prev && prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
        prev?.pendingReservations,
        now,
        dailyDate,
        monthlyDate
      );

      // Persist pruned expired leases so crashed/interrupted requests self-heal cleanly
      if (
        prev?.pendingReservations &&
        Object.keys(prev.pendingReservations).length !== Object.keys(active).length
      ) {
        this.quotas.set(subjectKey, {
          ...prev,
          pendingReservations: active,
          updatedAt: new Date(now).toISOString(),
        });
        this.persistQuotas();
      }

      if (dailyFailed >= maxDailyFailed) {
        return {
          allowed: false,
          quotaScope: 'failed_cap',
          reason: `Too many failed challenge generation attempts today (${maxDailyFailed}/day). Please try again later.`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
          monthlyLimit,
        };
      }

      if (dailyUsed + activeDailyCount >= dailyLimit) {
        return {
          allowed: false,
          quotaScope: 'daily',
          reason: `Daily challenge limit reached (${dailyLimit}/day).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
        return {
          allowed: false,
          quotaScope: 'monthly',
          reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      const reservationId = options?.reservationId?.trim() || crypto.randomUUID();
      if (!active[reservationId]) {
        active[reservationId] = {
          dailyDate,
          monthlyDate,
          expiresAtMs: now + leaseTtlMs,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey,
        dailyDate,
        dailyCount: dailyUsed,
        dailyFailedCount: dailyFailed,
        dailyTokens: prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
        reservedDailyTokens:
          prev && prev.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: monthlyUsed,
        monthlyTokens: prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
        reservedMonthlyTokens:
          prev && prev.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0,
        pendingReservations: active,
        committedReservationIds: (prev?.committedReservationIds ?? []).slice(-32),
        totalTokens: prev?.totalTokens ?? 0,
        expiresAt:
          subjectKey === GLOBAL_GEMINI_KEY
            ? undefined
            : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();

      return {
        allowed: true,
        reservationId,
        dailyUsed: dailyUsed + activeDailyCount + 1,
        dailyLimit,
        monthlyUsed: monthlyUsed + activeMonthlyCount + 1,
        monthlyLimit,
      };
    });
  }

  async commitGenerationQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<QuotaCommitResult> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const now = nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      const dailyUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const dailyFailed = prev && prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const committedIds = [...(prev?.committedReservationIds ?? [])];

      if (committedIds.includes(reservationId)) {
        return {
          committed: true,
          alreadyCommitted: true,
          dailyUsed,
          monthlyUsed,
        };
      }

      const { active } = sanitizePendingQuotaReservations(
        prev?.pendingReservations,
        now,
        dailyDate,
        monthlyDate
      );
      delete active[reservationId];
      // Also delete from raw pendingReservations even if lease expired right as session creation finished
      committedIds.push(reservationId);

      const nextDaily = dailyUsed + 1;
      const nextMonthly = monthlyUsed + 1;
      const next: UsageQuotaRecord = {
        subjectKey,
        dailyDate,
        dailyCount: nextDaily,
        dailyFailedCount: dailyFailed,
        dailyTokens: prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
        reservedDailyTokens:
          prev && prev.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: nextMonthly,
        monthlyTokens: prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
        reservedMonthlyTokens:
          prev && prev.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0,
        pendingReservations: active,
        committedReservationIds: committedIds.slice(-32),
        totalTokens: prev?.totalTokens ?? 0,
        expiresAt:
          subjectKey === GLOBAL_GEMINI_KEY
            ? undefined
            : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();

      return {
        committed: true,
        alreadyCommitted: false,
        dailyUsed: nextDaily,
        monthlyUsed: nextMonthly,
      };
    });
  }

  async releaseGenerationQuota(
    subjectKey: string,
    reservationId: string,
    options: { countAsFailure?: boolean; nowMs?: number } = {}
  ): Promise<boolean> {
    const countAsFailure = options.countAsFailure === true;
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const now = options.nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      if (!prev) return false;
      if ((prev.committedReservationIds ?? []).includes(reservationId)) {
        return false;
      }
      const hadReservation = Boolean(prev.pendingReservations?.[reservationId]);
      const { active } = sanitizePendingQuotaReservations(
        prev.pendingReservations,
        now,
        dailyDate,
        monthlyDate
      );
      delete active[reservationId];
      const prevFailed = prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
      const next: UsageQuotaRecord = {
        ...prev,
        dailyDate,
        dailyCount: prev.dailyDate === dailyDate ? prev.dailyCount : 0,
        dailyFailedCount: hadReservation && countAsFailure ? prevFailed + 1 : prevFailed,
        monthlyDate,
        monthlyCount: prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0,
        pendingReservations: active,
        expiresAt:
          subjectKey === GLOBAL_GEMINI_KEY
            ? undefined
            : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();
      return hadReservation;
    });
  }

  async checkAndConsumeGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    maxDailyFailed = this.config.maxDailyFailedGenerations
  ): Promise<QuotaCheckResult> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      const dailyUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const dailyFailed = prev && prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
        prev?.pendingReservations,
        now,
        dailyDate,
        monthlyDate
      );

      if (dailyFailed >= maxDailyFailed) {
        return {
          allowed: false,
          quotaScope: 'failed_cap',
          reason: `Too many failed challenge generation attempts today (${maxDailyFailed}/day). Please try again later.`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
          monthlyLimit,
        };
      }

      if (dailyUsed + activeDailyCount >= dailyLimit) {
        return {
          allowed: false,
          quotaScope: 'daily',
          reason: `Daily challenge limit reached (${dailyLimit}/day).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
        return {
          allowed: false,
          quotaScope: 'monthly',
          reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey,
        dailyDate,
        dailyCount: dailyUsed + 1,
        dailyFailedCount: dailyFailed,
        dailyTokens: prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: monthlyUsed + 1,
        monthlyTokens: prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
        pendingReservations: active,
        committedReservationIds: prev?.committedReservationIds,
        totalTokens: prev?.totalTokens ?? 0,
        expiresAt:
          subjectKey === GLOBAL_GEMINI_KEY
            ? undefined
            : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();

      return {
        allowed: true,
        dailyUsed: next.dailyCount,
        dailyLimit,
        monthlyUsed: next.monthlyCount,
        monthlyLimit,
      };
    });
  }

  async refundGenerationQuota(
    subjectKey: string,
    options: { countAsFailure?: boolean } = {}
  ): Promise<void> {
    const countAsFailure = options.countAsFailure !== false;
    await this.runWithLock(`quota:${subjectKey}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      if (!prev) return;
      const prevFailed = prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
      const next: UsageQuotaRecord = {
        ...prev,
        dailyDate,
        dailyCount: prev.dailyDate === dailyDate ? Math.max(0, prev.dailyCount - 1) : 0,
        dailyFailedCount: countAsFailure ? prevFailed + 1 : prevFailed,
        monthlyDate,
        monthlyCount: prev.monthlyDate === monthlyDate ? Math.max(0, prev.monthlyCount - 1) : 0,
        expiresAt:
          subjectKey === GLOBAL_GEMINI_KEY
            ? undefined
            : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();
    });
  }

  async recordTokenUsage(subjectKey: string, tokens: number): Promise<void> {
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    const rounded = Math.round(tokens);
    await this.runWithLock(`quota:${subjectKey}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(subjectKey);
      const next: UsageQuotaRecord = prev
        ? {
            ...prev,
            dailyDate,
            dailyCount: prev.dailyDate === dailyDate ? prev.dailyCount : 0,
            dailyFailedCount: prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0,
            dailyTokens: (prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0) + rounded,
            monthlyDate,
            monthlyCount: prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0,
            monthlyTokens: (prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0) + rounded,
            totalTokens: prev.totalTokens + rounded,
            expiresAt:
              subjectKey === GLOBAL_GEMINI_KEY
                ? undefined
                : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
            updatedAt: new Date(now).toISOString(),
          }
        : {
            subjectKey,
            dailyDate,
            dailyCount: 0,
            dailyFailedCount: 0,
            dailyTokens: rounded,
            monthlyDate,
            monthlyCount: 0,
            monthlyTokens: rounded,
            totalTokens: rounded,
            expiresAt:
              subjectKey === GLOBAL_GEMINI_KEY
                ? undefined
                : computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
            updatedAt: new Date(now).toISOString(),
          };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();
    });
  }

  async getTutorUsageQuota(subjectKey: string, nowMs?: number): Promise<UsageQuotaRecord> {
    return this.getUsageQuota(buildTutorQuotaKey(subjectKey), nowMs);
  }

  async reserveTutorQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    options?: {
      leaseTtlMs?: number;
      nowMs?: number;
      reservationId?: string;
    }
  ): Promise<QuotaReservationResult> {
    const res = await this.reserveGenerationQuota(
      buildTutorQuotaKey(subjectKey),
      dailyLimit,
      monthlyLimit,
      {
        maxDailyFailed: Number.MAX_SAFE_INTEGER,
        leaseTtlMs: options?.leaseTtlMs ?? 90_000,
        nowMs: options?.nowMs,
        reservationId: options?.reservationId,
      }
    );
    if (!res.allowed) {
      if (res.quotaScope === 'daily') {
        return {
          ...res,
          reason: `Daily AI Assistant limit reached (${dailyLimit}/day).`,
        };
      }
      if (res.quotaScope === 'monthly') {
        return {
          ...res,
          reason: `Monthly AI Assistant limit reached (${monthlyLimit}/month).`,
        };
      }
    }
    return res;
  }

  async commitTutorQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<QuotaCommitResult> {
    return this.commitGenerationQuota(buildTutorQuotaKey(subjectKey), reservationId, nowMs);
  }

  async releaseTutorQuota(
    subjectKey: string,
    reservationId: string,
    nowMs?: number
  ): Promise<boolean> {
    return this.releaseGenerationQuota(buildTutorQuotaKey(subjectKey), reservationId, {
      countAsFailure: false,
      nowMs,
    });
  }

  async checkAndConsumeTutorQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number
  ): Promise<QuotaCheckResult> {
    const tutorKey = buildTutorQuotaKey(subjectKey);
    return this.runWithLock(`quota:${tutorKey}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(tutorKey);
      const dailyUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
        prev?.pendingReservations,
        now,
        dailyDate,
        monthlyDate
      );

      if (dailyUsed + activeDailyCount >= dailyLimit) {
        return {
          allowed: false,
          quotaScope: 'daily',
          reason: `Daily AI Assistant limit reached (${dailyLimit}/day).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
        return {
          allowed: false,
          quotaScope: 'monthly',
          reason: `Monthly AI Assistant limit reached (${monthlyLimit}/month).`,
          dailyUsed: dailyUsed + activeDailyCount,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount,
          monthlyLimit,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey: tutorKey,
        dailyDate,
        dailyCount: dailyUsed + 1,
        dailyFailedCount: 0,
        dailyTokens: prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: monthlyUsed + 1,
        monthlyTokens: prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
        pendingReservations: active,
        committedReservationIds: prev?.committedReservationIds,
        totalTokens: prev?.totalTokens ?? 0,
        expiresAt: computeQuotaExpiryMs(now, this.config.quotaRetentionDays),
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(tutorKey, next);
      this.persistQuotas();

      return {
        allowed: true,
        dailyUsed: next.dailyCount,
        dailyLimit,
        monthlyUsed: next.monthlyCount,
        monthlyLimit,
      };
    });
  }

  async refundTutorQuota(subjectKey: string): Promise<void> {
    await this.refundGenerationQuota(buildTutorQuotaKey(subjectKey), { countAsFailure: false });
  }

  async recordTutorTokenUsage(subjectKey: string, tokens: number): Promise<void> {
    await this.recordTokenUsage(buildTutorQuotaKey(subjectKey), tokens);
  }

  async reserveGlobalGeminiAttemptBudget(
    limits: GlobalQuotaLimits,
    reserveTokens: number,
    options?: {
      reserveRequestHeadroom?: number;
      reserveTokenHeadroom?: number;
      nowMs?: number;
    }
  ): Promise<GlobalBudgetReservationResult> {
    const normalizedReserve = Number.isFinite(reserveTokens)
      ? Math.max(0, Math.round(reserveTokens))
      : 0;
    const reqHeadroom = Math.max(0, Math.round(options?.reserveRequestHeadroom ?? 0));
    const tokenHeadroom = Math.max(0, Math.round(options?.reserveTokenHeadroom ?? 0));
    return this.runWithLock(`quota:${GLOBAL_GEMINI_KEY}`, () => {
      const now = options?.nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(GLOBAL_GEMINI_KEY);
      const dailyRequests = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const monthlyRequests = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const dailyTokens = prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0;
      const monthlyTokens = prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0;
      const reservedDaily = prev && prev.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
      const reservedMonthly = prev && prev.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;

      const effectiveDailyReqLimit = Math.max(1, limits.dailyRequestLimit - reqHeadroom);
      const effectiveMonthlyReqLimit = Math.max(1, limits.monthlyRequestLimit - reqHeadroom);
      if (dailyRequests >= (reqHeadroom > 0 ? effectiveDailyReqLimit : limits.dailyRequestLimit)) {
        return {
          allowed: false,
          reason:
            reqHeadroom > 0 && dailyRequests < limits.dailyRequestLimit
              ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
              : 'Application-wide daily AI request ceiling reached. Please try again tomorrow.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }
      if (monthlyRequests >= (reqHeadroom > 0 ? effectiveMonthlyReqLimit : limits.monthlyRequestLimit)) {
        return {
          allowed: false,
          reason:
            reqHeadroom > 0 && monthlyRequests < limits.monthlyRequestLimit
              ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
              : 'Application-wide monthly AI request ceiling reached.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }

      const effectiveDaily = dailyTokens + reservedDaily;
      const effectiveMonthly = monthlyTokens + reservedMonthly;

      // Allow first call cleanly when a small budget ceiling is configured below default reserve estimate
      const reserveDaily =
        effectiveDaily === 0 && normalizedReserve > limits.dailyTokenLimit
          ? limits.dailyTokenLimit
          : normalizedReserve;
      const reserveMonthly =
        effectiveMonthly === 0 && normalizedReserve > limits.monthlyTokenLimit
          ? limits.monthlyTokenLimit
          : normalizedReserve;

      const effectiveDailyTokenLimit = Math.max(reserveDaily, limits.dailyTokenLimit - tokenHeadroom);
      const effectiveMonthlyTokenLimit = Math.max(reserveMonthly, limits.monthlyTokenLimit - tokenHeadroom);

      if (effectiveDaily + reserveDaily > (tokenHeadroom > 0 ? effectiveDailyTokenLimit : limits.dailyTokenLimit)) {
        return {
          allowed: false,
          reason:
            tokenHeadroom > 0 && effectiveDaily + reserveDaily <= limits.dailyTokenLimit
              ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
              : 'Application-wide daily AI token ceiling reached. Please try again tomorrow.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }
      if (effectiveMonthly + reserveMonthly > (tokenHeadroom > 0 ? effectiveMonthlyTokenLimit : limits.monthlyTokenLimit)) {
        return {
          allowed: false,
          reason:
            tokenHeadroom > 0 && effectiveMonthly + reserveMonthly <= limits.monthlyTokenLimit
              ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
              : 'Application-wide monthly AI token ceiling reached.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey: GLOBAL_GEMINI_KEY,
        dailyDate,
        dailyCount: dailyRequests + 1,
        dailyFailedCount: 0,
        dailyTokens,
        reservedDailyTokens: reservedDaily + reserveDaily,
        monthlyDate,
        monthlyCount: monthlyRequests + 1,
        monthlyTokens,
        reservedMonthlyTokens: reservedMonthly + reserveMonthly,
        totalTokens: prev?.totalTokens ?? 0,
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(GLOBAL_GEMINI_KEY, next);
      this.persistQuotas();

      return {
        allowed: true,
        reservedDailyTokens: reserveDaily,
        reservedMonthlyTokens: reserveMonthly,
        dailyRequests: next.dailyCount,
        monthlyRequests: next.monthlyCount,
        dailyTokens,
        monthlyTokens,
      };
    });
  }

  async reconcileGlobalGeminiAttemptBudget(params: {
    reservedDailyTokens: number;
    reservedMonthlyTokens: number;
    chargedTokens: number;
  }): Promise<void> {
    const releaseDaily = Math.max(0, Math.round(params.reservedDailyTokens));
    const releaseMonthly = Math.max(0, Math.round(params.reservedMonthlyTokens));
    const charge = Math.max(0, Math.round(params.chargedTokens));

    await this.runWithLock(`quota:${GLOBAL_GEMINI_KEY}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(GLOBAL_GEMINI_KEY);
      if (!prev) {
        if (charge <= 0) return;
        this.quotas.set(GLOBAL_GEMINI_KEY, {
          subjectKey: GLOBAL_GEMINI_KEY,
          dailyDate,
          dailyCount: 0,
          dailyFailedCount: 0,
          dailyTokens: charge,
          reservedDailyTokens: 0,
          monthlyDate,
          monthlyCount: 0,
          monthlyTokens: charge,
          reservedMonthlyTokens: 0,
          totalTokens: charge,
          updatedAt: new Date(now).toISOString(),
        });
        this.persistQuotas();
        return;
      }

      const prevDailyReserved = prev.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
      const prevMonthlyReserved = prev.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;

      const next: UsageQuotaRecord = {
        ...prev,
        dailyDate,
        dailyCount: prev.dailyDate === dailyDate ? prev.dailyCount : 0,
        dailyTokens: (prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0) + charge,
        reservedDailyTokens: Math.max(0, prevDailyReserved - releaseDaily),
        monthlyDate,
        monthlyCount: prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0,
        monthlyTokens: (prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0) + charge,
        reservedMonthlyTokens: Math.max(0, prevMonthlyReserved - releaseMonthly),
        totalTokens: prev.totalTokens + charge,
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(GLOBAL_GEMINI_KEY, next);
      this.persistQuotas();
    });
  }

  async checkAndConsumeGlobalGeminiQuota(limits: GlobalQuotaLimits): Promise<GlobalQuotaCheckResult> {
    const res = await this.reserveGlobalGeminiAttemptBudget(limits, 0);
    return {
      allowed: res.allowed,
      reason: res.reason,
      dailyRequests: res.dailyRequests,
      monthlyRequests: res.monthlyRequests,
      dailyTokens: res.dailyTokens,
      monthlyTokens: res.monthlyTokens,
    };
  }

  async recordGlobalTokenUsage(tokens: number): Promise<void> {
    await this.recordTokenUsage(GLOBAL_GEMINI_KEY, tokens);
  }

  async getGlobalGeminiUsage() {
    const rec = await this.getUsageQuota(GLOBAL_GEMINI_KEY);
    return {
      dailyDate: rec.dailyDate,
      dailyRequests: rec.dailyCount,
      monthlyDate: rec.monthlyDate,
      monthlyRequests: rec.monthlyCount,
      dailyTokens: rec.dailyTokens ?? 0,
      monthlyTokens: rec.monthlyTokens ?? 0,
      reservedDailyTokens: rec.reservedDailyTokens ?? 0,
      reservedMonthlyTokens: rec.reservedMonthlyTokens ?? 0,
      totalTokens: rec.totalTokens,
    };
  }

  async reserveGlobalFeedbackQuota(
    dailyLimit: number,
    nowMs?: number
  ): Promise<GlobalFeedbackReservationResult> {
    const limit = Number.isFinite(dailyLimit) ? Math.max(0, Math.round(dailyLimit)) : 50;
    return this.runWithLock(`quota:${GLOBAL_FEEDBACK_KEY}`, () => {
      const now = nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const { resetAtUtc, retryAfterSeconds } = getNextUtcMidnightInfo(now);
      const prev = this.quotas.get(GLOBAL_FEEDBACK_KEY);
      const currentUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;

      if (currentUsed >= limit) {
        return {
          allowed: false,
          dailyDate,
          used: currentUsed,
          limit,
          remaining: 0,
          resetAtUtc,
          retryAfterSeconds,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey: GLOBAL_FEEDBACK_KEY,
        dailyDate,
        dailyCount: currentUsed + 1,
        dailyFailedCount: 0,
        monthlyDate,
        monthlyCount: monthlyUsed + 1,
        totalTokens: prev?.totalTokens ?? 0,
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(GLOBAL_FEEDBACK_KEY, next);
      this.persistQuotas();

      return {
        allowed: true,
        dailyDate,
        used: next.dailyCount,
        limit,
        remaining: Math.max(0, limit - next.dailyCount),
        resetAtUtc,
        retryAfterSeconds,
      };
    });
  }

  async refundGlobalFeedbackQuota(
    expectedDailyDate?: string,
    nowMs?: number
  ): Promise<GlobalFeedbackRefundResult> {
    return this.runWithLock(`quota:${GLOBAL_FEEDBACK_KEY}`, () => {
      const now = nowMs ?? Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(GLOBAL_FEEDBACK_KEY);
      if (
        !prev ||
        prev.dailyDate !== dailyDate ||
        (expectedDailyDate && expectedDailyDate !== dailyDate) ||
        prev.dailyCount <= 0
      ) {
        return {
          refunded: false,
          dailyDate,
          used: prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0,
        };
      }

      const next: UsageQuotaRecord = {
        ...prev,
        dailyDate,
        dailyCount: Math.max(0, prev.dailyCount - 1),
        monthlyDate,
        monthlyCount:
          prev.monthlyDate === monthlyDate ? Math.max(0, prev.monthlyCount - 1) : 0,
        updatedAt: new Date(now).toISOString(),
      };
      this.quotas.set(GLOBAL_FEEDBACK_KEY, next);
      this.persistQuotas();
      return {
        refunded: true,
        dailyDate,
        used: next.dailyCount,
      };
    });
  }

  async getGlobalFeedbackUsage(
    dailyLimit: number,
    nowMs?: number
  ): Promise<GlobalFeedbackUsageSnapshot> {
    const limit = Number.isFinite(dailyLimit) ? Math.max(0, Math.round(dailyLimit)) : 50;
    const now = nowMs ?? Date.now();
    const { dailyDate } = getDateKeys(new Date(now));
    const { resetAtUtc } = getNextUtcMidnightInfo(now);
    const prev = this.quotas.get(GLOBAL_FEEDBACK_KEY);
    const used = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
    return {
      dailyDate,
      used,
      limit,
      remaining: Math.max(0, limit - used),
      exhausted: used >= limit,
      resetAtUtc,
    };
  }

  async getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null> {
    return this.entitlements.get(uid) ?? null;
  }

  async getDynamicStats(subjectKey: string): Promise<DynamicChallengeStats> {
    return this.dynamicStats.get(subjectKey) ?? emptyDynamicStats();
  }

  async createDynamicSession(session: DynamicChallengeSession): Promise<void> {
    await this.runWithLock('sessions:global', () => {
      if (session.ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(session.ownerId, linkedCid))) {
            throw new ChallengeDeletedError(linkedCid);
          }
        }
      }
      this.pruneSessions();
      this.sessions.set(session.sessionId, session);
      this.recentTitles.push(session.title);
      if (this.recentTitles.length > 20) this.recentTitles.shift();
      this.persistSessions();
    });
    if (!session.isReplay && session.runMode !== 'replay') {
      const subjectKey = `${session.ownerType}:${session.ownerId}`;
      await this.recordEncounterScenarioSignatures(subjectKey, [
        buildSignatureFromServerScenario(session),
      ]);
    }
  }

  async getRecentSessionTitles(limit = 6): Promise<string[]> {
    return this.recentTitles.slice(-limit);
  }

  async saveValidatedPoolScenario(scenario: ValidatedPoolScenario): Promise<void> {
    if (!hasSelectionGradingTasks(scenario)) {
      return;
    }
    await this.runWithLock('fallback-pool:global', () => {
      const key = normalizeScenarioKey(scenario.difficulty, scenario.title);
      const candidateSig = buildSignatureFromServerScenario(scenario);
      const existingPoolSigs: EncounterScenarioSignature[] = [];
      for (const seed of SEED_FALLBACK_POOL_SCENARIOS) {
        existingPoolSigs.push(buildSignatureFromServerScenario(seed));
      }
      for (const [existingKey, item] of this.validatedPool.entries()) {
        if (existingKey !== key) {
          existingPoolSigs.push(buildSignatureFromServerScenario(item));
        }
      }
      if (findDuplicateInHistory(candidateSig, existingPoolSigs).duplicate) {
        return;
      }
      this.validatedPool.set(key, scenario);
      const maxPersistedPoolEntries = Math.max(
        250,
        92 * Math.max(2, this.config.poolTargetPerBucket)
      );
      if (this.validatedPool.size > maxPersistedPoolEntries) {
        const sortedKeys = Array.from(this.validatedPool.entries())
          .sort((a, b) => b[1].validatedAt.localeCompare(a[1].validatedAt))
          .slice(maxPersistedPoolEntries)
          .map(([k]) => k);
        for (const oldKey of sortedKeys) {
          this.validatedPool.delete(oldKey);
        }
      }
      this.persistValidatedPool();
    });
  }

  async getValidatedPoolScenarios(
    difficulty?: ChallengeDifficulty
  ): Promise<ValidatedPoolScenario[]> {
    const merged = new Map<string, ValidatedPoolScenario>();
    for (const seed of SEED_FALLBACK_POOL_SCENARIOS) {
      if ((!difficulty || seed.difficulty === difficulty) && hasSelectionGradingTasks(seed)) {
        merged.set(normalizeScenarioKey(seed.difficulty, seed.title), seed);
      }
    }
    for (const [key, item] of this.validatedPool.entries()) {
      if ((!difficulty || item.difficulty === difficulty) && hasSelectionGradingTasks(item)) {
        merged.set(key, item);
      }
    }
    return Array.from(merged.values());
  }

  async getCompletedScenarioKeys(subjectKey: string): Promise<string[]> {
    return [...(this.completedScenarios.get(subjectKey) ?? [])];
  }

  async markScenarioCompleted(
    subjectKey: string,
    difficulty: ChallengeDifficulty,
    title: string
  ): Promise<void> {
    await this.runWithLock(`completed:${subjectKey}`, () => {
      this.recordCompletedScenarioSync(subjectKey, difficulty, title);
    });
  }

  async getEncounteredScenarioKeys(subjectKey: string): Promise<string[]> {
    const keys = new Set<string>(this.encounteredScenarios.get(subjectKey) ?? []);
    for (const k of this.completedScenarios.get(subjectKey) ?? []) {
      keys.add(k);
    }
    for (const sig of this.encounterSignatures.get(subjectKey) ?? []) {
      keys.add(normalizeScenarioKey(sig.difficulty, sig.titleKey));
    }
    return Array.from(keys);
  }

  async markScenarioEncountered(
    subjectKey: string,
    difficulty: ChallengeDifficulty,
    title: string
  ): Promise<void> {
    await this.runWithLock(`encountered:${subjectKey}`, () => {
      const key = normalizeScenarioKey(difficulty, title);
      const existing = this.encounteredScenarios.get(subjectKey) ?? [];
      if (!existing.includes(key)) {
        const next = [...existing, key].slice(-MAX_ENCOUNTER_HISTORY_ENTRIES);
        this.encounteredScenarios.set(subjectKey, next);
        this.persistEncounteredScenarios();
      }
      const legacySig = legacyScenarioKeyToSignature(key);
      if (legacySig) {
        this.recordEncounterSignaturesSync(subjectKey, [legacySig]);
      }
    });
  }

  async getEncounterScenarioSignatures(
    subjectKey: string
  ): Promise<EncounterScenarioSignature[]> {
    const base = this.encounterSignatures.get(subjectKey) ?? [];
    const harvested: EncounterScenarioSignature[] = [];

    // Include legacy encountered/completed keys
    for (const key of this.encounteredScenarios.get(subjectKey) ?? []) {
      const sig = legacyScenarioKeyToSignature(key);
      if (sig) harvested.push(sig);
    }
    for (const key of this.completedScenarios.get(subjectKey) ?? []) {
      const sig = legacyScenarioKeyToSignature(key);
      if (sig) harvested.push(sig);
    }

    // Include any active, unfinished, or abandoned dynamic sessions owned by this subject
    for (const session of this.sessions.values()) {
      if (!session.isReplay && `${session.ownerType}:${session.ownerId}` === subjectKey) {
        harvested.push(buildSignatureFromServerScenario(session));
      }
    }

    // Include any saved library scenarios owned by this UID (unfinished or completed)
    if (subjectKey.startsWith('user:')) {
      const uid = subjectKey.slice('user:'.length);
      for (const sc of this.savedScenarios.values()) {
        if (sc.ownerUid === uid) {
          harvested.push(buildSignatureFromServerScenario(sc));
        }
      }
      for (const entry of this.userSavedChallenges.values()) {
        if (entry.uid === uid && !this.savedScenarios.has(entry.challengeId)) {
          const fallbackSig = legacyScenarioKeyToSignature(
            normalizeScenarioKey(entry.difficulty, entry.title)
          );
          if (fallbackSig) {
            harvested.push({
              ...fallbackSig,
              id: entry.challengeId,
              domain: entry.domain || fallbackSig.domain,
              seenAt: entry.generatedAt || fallbackSig.seenAt,
            });
          }
        }
      }
    }

    return mergeEncounterSignatures(base, harvested, MAX_ENCOUNTER_HISTORY_ENTRIES);
  }

  async recordEncounterScenarioSignatures(
    subjectKey: string,
    signatures: EncounterScenarioSignature[]
  ): Promise<EncounterScenarioSignature[]> {
    return this.runWithLock(`encountered:${subjectKey}`, () =>
      this.recordEncounterSignaturesSync(subjectKey, signatures)
    );
  }

  async revealDynamicHint(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string
  ): Promise<RevealHintResult> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        this.pruneSessions();
        return { status: 'not_found' };
      }
      if (session.expiresAt <= Date.now()) {
        this.sessions.delete(sessionId);
        this.pruneSessions();
        this.persistSessions();
        return { status: 'expired' };
      }
      this.pruneSessions();
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return { status: 'forbidden' };
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(ownerId, linkedCid))) {
            this.sessions.delete(sessionId);
            this.persistSessions();
            return { status: 'deleted' };
          }
        }
      }
      if (session.status === 'completed' || session.status === 'grading') {
        return {
          status: 'locked',
          hintsRevealed: session.hintsRevealed,
          revealedHints: session.hints.slice(0, session.hintsRevealed),
          hintPenalty: session.hintsRevealed * 75,
        };
      }
      if (session.hintsRevealed >= 3) {
        return {
          status: 'all_revealed',
          hintsRevealed: 3,
          revealedHints: [...session.hints],
          hintPenalty: 3 * 75,
        };
      }
      session.hintsRevealed += 1;
      this.persistSessions();
      return {
        status: 'ok',
        hintsRevealed: session.hintsRevealed,
        revealedHints: session.hints.slice(0, session.hintsRevealed),
        hintPenalty: session.hintsRevealed * 75,
      };
    });
  }

  async beginSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    maxRetries: number,
    lockTtlMs = this.config.gradingLockTtlMs,
    nowMs = Date.now()
  ): Promise<BeginGradingResult> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        this.pruneSessions();
        return { status: 'not_found' };
      }
      if (session.expiresAt <= nowMs) {
        this.sessions.delete(sessionId);
        this.pruneSessions();
        this.persistSessions();
        return { status: 'expired' };
      }
      this.pruneSessions();
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return { status: 'forbidden' };
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(ownerId, linkedCid))) {
            this.sessions.delete(sessionId);
            this.persistSessions();
            return { status: 'deleted' };
          }
        }
      }
      if (session.status === 'completed' && session.cachedEvaluation) {
        return {
          status: 'already_completed',
          cachedEvaluation: {
            ...session.cachedEvaluation,
            pointsAwarded: 0,
            alreadySubmitted: true,
            canRetry: false,
            completed: true,
            gaveUp: Boolean(session.gaveUp || session.cachedEvaluation.gaveUp),
            solutionBreakdown:
              session.cachedEvaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session),
          },
        };
      }
      if (session.status === 'grading') {
        const lockExpiresAt =
          session.gradingLockExpiresAt ??
          (session.gradingStartedAt ? session.gradingStartedAt + lockTtlMs : 0);
        if (lockExpiresAt > nowMs) {
          return { status: 'in_progress' };
        }
        if (session.retryCount >= maxRetries) {
          session.status = 'failed';
          session.gradingStartedAt = null;
          session.gradingLockExpiresAt = null;
          session.gradingLockId = null;
          this.persistSessions();
          return { status: 'retry_exhausted' };
        }
        session.retryCount += 1;
      } else if (session.status === 'failed' && session.retryCount >= maxRetries) {
        return { status: 'retry_exhausted' };
      }

      const lockId = crypto.randomUUID();
      session.status = 'grading';
      session.gradingStartedAt = nowMs;
      session.gradingLockExpiresAt = nowMs + lockTtlMs;
      session.gradingLockId = lockId;
      this.persistSessions();
      return { status: 'acquired', lockId, session: { ...session } };
    });
  }

  async completeSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    lockId: string,
    evaluation: DynamicEvaluationPayload
  ): Promise<boolean> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (
        !session ||
        session.ownerType !== ownerType ||
        session.ownerId !== ownerId ||
        session.status !== 'grading' ||
        session.gradingLockId !== lockId
      ) {
        return false;
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(ownerId, linkedCid))) {
            this.sessions.delete(sessionId);
            this.persistSessions();
            return false;
          }
        }
      }
      const attemptsUsed = 0;
      const maxAttempts = session.maxAttempts ?? 3;
      const attemptsRemaining = 0;
      const isFinal = Boolean(evaluation.correct);
      const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
      const subjectKey = `${ownerType}:${ownerId}`;

      session.attemptsUsed = 0;
      session.maxAttempts = maxAttempts;
      session.status = isFinal ? 'completed' : 'active';
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;

      if (isReplay) {
        // Replays are strictly unranked practice: never inflate dynamicStats or award ranked points.
        session.cachedEvaluation = {
          ...evaluation,
          pointsAwarded: 0,
          isReplay: true,
          unrankedPractice: true,
          attemptsUsed,
          maxAttempts,
          attemptsRemaining,
          canRetry: !isFinal,
          completed: isFinal,
          gaveUp: false,
          solutionBreakdown: isFinal
            ? evaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session)
            : null,
        };
        this.persistSessions();
        return true;
      }

      const { nextStats, nextBestScorePercent } = applyDynamicStatsForEvaluation(
        this.dynamicStats.get(subjectKey),
        session,
        evaluation
      );

      session.bestPointsAwarded = Math.max(session.bestPointsAwarded ?? 0, evaluation.score);
      session.bestScorePercent = nextBestScorePercent;
      session.statsAttemptRecorded = true;
      session.statsSolvedRecorded = Boolean(session.statsSolvedRecorded || evaluation.correct);
      session.cachedEvaluation = {
        ...evaluation,
        isReplay: false,
        unrankedPractice: false,
        attemptsUsed,
        maxAttempts,
        attemptsRemaining,
        canRetry: !isFinal,
        completed: isFinal,
        gaveUp: false,
        solutionBreakdown: isFinal
          ? evaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session)
          : null,
      };
      this.dynamicStats.set(subjectKey, nextStats);
      if (isFinal) {
        this.recordCompletedScenarioSync(subjectKey, session.difficulty, session.title);
      }
      this.persistSessions();
      this.persistDynamicStats();
      return true;
    });
  }

  async failSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    lockId: string,
    options?: { countAsRetry?: boolean }
  ): Promise<boolean> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (
        !session ||
        session.ownerType !== ownerType ||
        session.ownerId !== ownerId ||
        session.status !== 'grading' ||
        session.gradingLockId !== lockId
      ) {
        return false;
      }
      const countAsRetry = options?.countAsRetry !== false;
      session.status = countAsRetry ? 'failed' : 'active';
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;
      if (countAsRetry) {
        session.retryCount += 1;
      }
      this.persistSessions();
      return true;
    });
  }

  async giveUpDynamicSession(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    nowMs = Date.now()
  ): Promise<GiveUpSessionResult> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        this.pruneSessions();
        return { status: 'not_found' };
      }
      if (session.expiresAt <= nowMs) {
        this.sessions.delete(sessionId);
        this.pruneSessions();
        this.persistSessions();
        return { status: 'expired' };
      }
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return { status: 'forbidden' };
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(ownerId, linkedCid))) {
            this.sessions.delete(sessionId);
            this.persistSessions();
            return { status: 'deleted' };
          }
        }
      }
      if (session.status === 'grading') {
        const lockExpiresAt = session.gradingLockExpiresAt ?? 0;
        if (lockExpiresAt > nowMs) {
          return { status: 'in_progress' };
        }
      }
      if (session.status === 'completed' && session.cachedEvaluation) {
        return {
          status: 'ok',
          evaluation: {
            ...session.cachedEvaluation,
            pointsAwarded: 0,
            alreadySubmitted: true,
            canRetry: false,
            completed: true,
            gaveUp: Boolean(session.gaveUp || session.cachedEvaluation.gaveUp),
            solutionBreakdown:
              session.cachedEvaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session),
          },
        };
      }

      const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
      const subjectKey = `${ownerType}:${ownerId}`;
      session.status = 'completed';
      session.gaveUp = true;
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;
      const evaluation = buildGiveUpEvaluation(session);
      session.cachedEvaluation = evaluation;
      if (!isReplay) {
        const nextStats = applyDynamicStatsForSolutionView(
          this.dynamicStats.get(subjectKey),
          session,
          nowMs
        );
        session.statsAttemptRecorded = true;
        this.dynamicStats.set(subjectKey, nextStats);
        this.recordCompletedScenarioSync(subjectKey, session.difficulty, session.title);
        this.persistDynamicStats();
      }
      this.persistSessions();
      return { status: 'ok', evaluation };
    });
  }

  async getDynamicSessionById(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    nowMs = Date.now()
  ): Promise<DynamicChallengeSession | null> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) return null;
      if (session.expiresAt <= nowMs) {
        this.sessions.delete(sessionId);
        this.persistSessions();
        return null;
      }
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return null;
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          this.assertTombstonesAvailable();
          if (this.deletedChallenges.has(buildUserEntryId(ownerId, linkedCid))) {
            this.sessions.delete(sessionId);
            this.persistSessions();
            return null;
          }
        }
      }
      if (!hasSelectionGradingTasks(session)) {
        return null;
      }
      return { ...session };
    });
  }

  async saveGeneratedChallengeToLibrary(params: {
    uid: string;
    scenario: SavedScenarioRecord;
    maxAttempts: number;
    maxSavedPerUser: number;
    initialSessionId: string;
  }): Promise<{
    saved: boolean;
    libraryFull?: boolean;
    deleted?: boolean;
    count: number;
    limit: number;
    entry?: UserSavedChallengeEntry;
  }> {
    return this.runWithLock(`library:${params.uid}`, () => {
      this.assertTombstonesAvailable();
      const userEntries = Array.from(this.userSavedChallenges.values()).filter((e) => {
        if (e.uid !== params.uid) return false;
        if (this.deletedChallenges.has(buildUserEntryId(params.uid, e.challengeId))) return false;
        if (hasExplicitLegacyDynamicMarker(e)) return false;
        const sc = this.savedScenarios.get(e.challengeId);
        return Boolean(sc && sc.ownerUid === params.uid && hasSelectionGradingTasks(sc));
      });
      if (this.deletedChallenges.has(buildUserEntryId(params.uid, params.scenario.challengeId))) {
        return {
          saved: false,
          deleted: true,
          count: userEntries.length,
          limit: params.maxSavedPerUser,
        };
      }
      if (!hasSelectionGradingTasks(params.scenario)) {
        return {
          saved: false,
          count: userEntries.length,
          limit: params.maxSavedPerUser,
        };
      }
      const entryId = buildUserEntryId(params.uid, params.scenario.challengeId);
      const alreadyExists = this.userSavedChallenges.has(entryId);
      if (!alreadyExists && userEntries.length >= params.maxSavedPerUser) {
        return {
          saved: false,
          libraryFull: true,
          count: userEntries.length,
          limit: params.maxSavedPerUser,
        };
      }

      const nowIso = new Date().toISOString();
      const entry: UserSavedChallengeEntry = {
        entryId,
        challengeId: params.scenario.challengeId,
        uid: params.uid,
        incidentId: params.scenario.incidentId,
        title: params.scenario.title,
        domain: params.scenario.domain,
        difficulty: params.scenario.difficulty,
        severity: params.scenario.severity,
        environment: params.scenario.environment,
        maxScore: params.scenario.maxScore,
        source: params.scenario.source,
        version: params.scenario.version,
        generatedAt: params.scenario.generatedAt,
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 0,
        bestScorePercent: 0,
        attemptsCount: 0,
        maxAttempts: params.maxAttempts,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: nowIso,
        completedAt: null,
        activeSessionId: params.initialSessionId,
        draftState: null,
        latestEvaluation: null,
        lastSubmittedAnswer: null,
      };

      this.savedScenarios.set(params.scenario.challengeId, { ...params.scenario });
      this.userSavedChallenges.set(entryId, entry);
      this.persistSavedScenarios();
      this.persistUserSavedChallenges();

      return {
        saved: true,
        count: alreadyExists ? userEntries.length : userEntries.length + 1,
        limit: params.maxSavedPerUser,
        entry: { ...entry },
      };
    });
  }

  async isSavedChallengeDeleted(uid: string, challengeId: string): Promise<boolean> {
    this.assertTombstonesAvailable();
    return this.deletedChallenges.has(buildUserEntryId(uid, challengeId));
  }

  async getDeletedChallengeIds(uid: string): Promise<string[]> {
    this.assertTombstonesAvailable();
    const ids: string[] = [];
    for (const rec of this.deletedChallenges.values()) {
      if (rec.uid === uid) {
        ids.push(rec.challengeId);
      }
    }
    return ids;
  }

  async listUserSavedChallenges(
    uid: string,
    query: SavedLibraryQuery,
    limitCap: number
  ): Promise<SavedLibraryPageResult> {
    return this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const userEntries = Array.from(this.userSavedChallenges.values()).filter((e) => {
        if (e.uid !== uid) return false;
        if (this.deletedChallenges.has(buildUserEntryId(uid, e.challengeId))) return false;
        if (hasExplicitLegacyDynamicMarker(e)) return false;
        const sc = this.savedScenarios.get(e.challengeId);
        return Boolean(sc && sc.ownerUid === uid && hasSelectionGradingTasks(sc));
      });
      return filterAndPaginateSavedChallenges(userEntries, query, limitCap);
    });
  }

  async getSavedChallengeForOwner(
    uid: string,
    challengeId: string
  ): Promise<{
    status: 'ok' | 'not_found' | 'forbidden' | 'deleted';
    scenario?: SavedScenarioRecord;
    entry?: UserSavedChallengeEntry;
    attempts?: SavedChallengeAttemptRecord[];
  }> {
    return this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) {
        return { status: 'deleted' };
      }
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || !hasSelectionGradingTasks(scenario)) {
        return { status: 'not_found' };
      }
      if (scenario.ownerUid !== uid) {
        return { status: 'forbidden' };
      }
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry) {
        return { status: 'not_found' };
      }
      const attempts = [...(this.challengeAttempts.get(entryId) ?? [])].sort((a, b) =>
        (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
      );
      return {
        status: 'ok',
        scenario: { ...scenario },
        entry: { ...entry },
        attempts,
      };
    });
  }

  async saveChallengeDraft(
    uid: string,
    challengeId: string,
    draft: SavedInvestigationDraft,
    options?: { expectedRevision?: number }
  ): Promise<SaveChallengeDraftResult> {
    return this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) return { status: 'deleted' };
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || !hasSelectionGradingTasks(scenario)) return { status: 'not_found' };
      if (scenario.ownerUid !== uid) return { status: 'forbidden' };
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || hasExplicitLegacyDynamicMarker(entry)) return { status: 'not_found' };
      const nowIso = new Date().toISOString();
      const incomingTs = draft.updatedAt ? Date.parse(draft.updatedAt) : NaN;
      const targetExisting = resolveEffectiveDynamicDraft(entry);
      const existingRev = getDraftRevision(targetExisting);
      const rawExpectedRev =
        options?.expectedRevision !== undefined ? options.expectedRevision : draft.revision;
      const hasExpectedRev =
        typeof rawExpectedRev === 'number' && Number.isInteger(rawExpectedRev) && rawExpectedRev >= 0;
      const existingTs = targetExisting?.updatedAt ? Date.parse(targetExisting.updatedAt) : NaN;

      if (hasExpectedRev && rawExpectedRev < existingRev) {
        return {
          status: 'conflict',
          revision: existingRev,
          updatedAt: targetExisting?.updatedAt,
          existingDraft: targetExisting ? structuredClone(targetExisting) : null,
        };
      }
      if (
        !hasExpectedRev &&
        Number.isFinite(existingTs) &&
        Number.isFinite(incomingTs) &&
        existingTs > incomingTs
      ) {
        return {
          status: 'conflict',
          revision: existingRev,
          updatedAt: targetExisting?.updatedAt,
          existingDraft: targetExisting ? structuredClone(targetExisting) : null,
        };
      }

      const nextRevision = Math.max(existingRev, hasExpectedRev ? rawExpectedRev : 0) + 1;
      const effectiveUpdatedAt = Number.isFinite(incomingTs)
        ? new Date(incomingTs).toISOString()
        : nowIso;
      entry.draftState = { ...draft, revision: nextRevision, updatedAt: effectiveUpdatedAt };
      delete (entry as { replayDraftState?: SavedInvestigationDraft | null }).replayDraftState;
      if (!entry.lastPlayedAt || nowIso > entry.lastPlayedAt) {
        entry.lastPlayedAt = nowIso;
      }
      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
      return { status: 'ok', revision: nextRevision, updatedAt: effectiveUpdatedAt };
    });
  }

  async setChallengeFavorite(
    uid: string,
    challengeId: string,
    favorite: boolean
  ): Promise<{ status: 'ok' | 'not_found' | 'forbidden' | 'deleted'; entry?: UserSavedChallengeEntry }> {
    return this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) return { status: 'deleted' };
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || !hasSelectionGradingTasks(scenario)) return { status: 'not_found' };
      if (scenario.ownerUid !== uid) return { status: 'forbidden' };
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || hasExplicitLegacyDynamicMarker(entry)) return { status: 'not_found' };
      entry.favorite = favorite;
      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
      return { status: 'ok', entry: { ...entry } };
    });
  }

  async deleteSavedChallenge(
    uid: string,
    challengeId: string
  ): Promise<'ok' | 'not_found' | 'forbidden'> {
    return this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      const scenario = this.savedScenarios.get(challengeId);
      const entry = this.userSavedChallenges.get(entryId);
      const existingTombstone = this.deletedChallenges.get(entryId);

      if (scenario && scenario.ownerUid !== uid) {
        return 'forbidden' as const;
      }
      if (entry && entry.uid !== uid) {
        return 'forbidden' as const;
      }

      const linkedSessionIds: string[] = [];
      for (const [sid, sess] of this.sessions.entries()) {
        const linkedCid = getSessionLinkedChallengeId(sess as unknown as Record<string, unknown>);
        if (sess.ownerType === 'user' && sess.ownerId === uid && linkedCid === challengeId) {
          linkedSessionIds.push(sid);
        }
      }
      const hasAttempts = this.challengeAttempts.has(entryId);

      // Even if a challenge existed only in client Firestore or local storage (missing from backend),
      // persist a durable user-scoped tombstone once ownership is validated so stale copies never resurrect.
      // Phase 1: Persist durable user-scoped deletion tombstone BEFORE removing any associated records
      const nowIso = new Date().toISOString();
      const tombstone: DeletedChallengeTombstoneRecord = {
        uid,
        challengeId,
        deletedAt: existingTombstone?.deletedAt ?? nowIso,
        cleanupComplete: false,
        updatedAt: nowIso,
      };
      this.deletedChallenges.set(entryId, tombstone);
      this.persistDeletedChallenges();

      // Phase 2: Preserve permanent encounter signature BEFORE deleting library records
      let preservedSig: EncounterScenarioSignature | null = null;
      if (scenario && scenario.ownerUid === uid) {
        preservedSig = buildSignatureFromServerScenario(scenario);
      } else if (entry && entry.uid === uid) {
        const legacy = legacyScenarioKeyToSignature(
          normalizeScenarioKey(entry.difficulty, entry.title)
        );
        if (legacy) {
          preservedSig = {
            ...legacy,
            id: entry.challengeId,
            domain: entry.domain || legacy.domain,
            seenAt: entry.generatedAt || legacy.seenAt,
          };
        }
      }
      if (preservedSig) {
        this.recordEncounterSignaturesSync(`user:${uid}`, [preservedSig]);
      }

      // Phase 3: Remove challenge, entry, attempts, and linked sessions
      let userSavedChanged = false;
      if (this.userSavedChallenges.delete(entryId)) {
        userSavedChanged = true;
      }
      let scenariosChanged = false;
      if (scenario && scenario.ownerUid === uid && this.savedScenarios.delete(challengeId)) {
        scenariosChanged = true;
      }
      let attemptsChanged = false;
      if (this.challengeAttempts.delete(entryId)) {
        attemptsChanged = true;
      }
      let sessionsChanged = false;
      for (const sid of linkedSessionIds) {
        if (this.sessions.delete(sid)) {
          sessionsChanged = true;
        }
      }
      if (userSavedChanged) {
        this.persistUserSavedChallenges();
      }
      if (scenariosChanged) {
        this.persistSavedScenarios();
      }
      if (attemptsChanged) {
        this.persistChallengeAttempts();
      }
      if (sessionsChanged) {
        this.persistSessions();
      }

      // Phase 4: Mark tombstone cleanup complete
      this.deletedChallenges.set(entryId, {
        ...tombstone,
        cleanupComplete: true,
        updatedAt: new Date().toISOString(),
      });
      this.persistDeletedChallenges();
      return 'ok' as const;
    });
  }

  async recordSavedChallengeHintReveal(
    uid: string,
    challengeId: string,
    hintsRevealed: number
  ): Promise<void> {
    await this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) return;
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
      entry.hintsRevealed = Math.max(entry.hintsRevealed, hintsRevealed);
      entry.lastPlayedAt = new Date().toISOString();
      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
    });
  }

  async recordSavedChallengeAttempt(params: {
    uid: string;
    challengeId: string;
    sessionId: string;
    runMode: DynamicRunMode;
    attemptNumber: number;
    submittedAnswer: string;
    evaluation: DynamicEvaluationPayload;
    isFinal: boolean;
    gaveUp?: boolean;
  }): Promise<void> {
    await this.runWithLock(`library:${params.uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(params.uid, params.challengeId);
      if (this.deletedChallenges.has(entryId)) return;
      const scenario = this.savedScenarios.get(params.challengeId);
      if (!scenario || scenario.ownerUid !== params.uid || !hasSelectionGradingTasks(scenario)) {
        return;
      }
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || entry.uid !== params.uid || hasExplicitLegacyDynamicMarker(entry)) return;

      const nowIso = new Date().toISOString();
      const attemptRecord: SavedChallengeAttemptRecord = {
        attemptId: crypto.randomUUID(),
        challengeId: params.challengeId,
        sessionId: params.sessionId,
        uid: params.uid,
        runMode: params.runMode,
        attemptNumber: params.attemptNumber,
        submittedAnswer: params.submittedAnswer,
        evaluation: { ...params.evaluation },
        createdAt: nowIso,
      };
      const existingAttempts = this.challengeAttempts.get(entryId) ?? [];
      existingAttempts.push(attemptRecord);
      this.challengeAttempts.set(entryId, existingAttempts.slice(-50));

      entry.lastPlayedAt = nowIso;

      // Best score tracks the monotonic highest score across all attempts (primary and replay),
      // while replays strictly preserve original completion metadata, ranked points, and latestEvaluation.
      if (!params.gaveUp) {
        const evalScore =
          typeof params.evaluation.score === 'number' && Number.isFinite(params.evaluation.score)
            ? Math.max(0, Math.round(params.evaluation.score))
            : 0;
        const scorePercent =
          typeof params.evaluation.scorePercent === 'number' && Number.isFinite(params.evaluation.scorePercent)
            ? Math.min(100, Math.max(0, Math.round(params.evaluation.scorePercent)))
            : evalScore > 0 && entry.maxScore > 0
            ? Math.min(100, Math.max(0, Math.round((evalScore / entry.maxScore) * 100)))
            : params.evaluation.correct
            ? 100
            : 0;
        if (params.runMode === 'primary') {
          entry.bestScore = Math.max(entry.bestScore, evalScore);
        }
        entry.bestScorePercent = Math.max(entry.bestScorePercent, scorePercent);
      }

      if (params.runMode === 'primary') {
        if (!params.gaveUp) {
          entry.lastSubmittedAnswer = params.submittedAnswer;
        }
        entry.latestEvaluation = { ...params.evaluation };
        if (params.evaluation.correct) {
          entry.solved = true;
        }
        if (params.gaveUp) {
          entry.gaveUp = true;
        }
        if (params.isFinal || params.gaveUp) {
          entry.status = 'completed';
          entry.solutionUnlocked = true;
          entry.completedAt = entry.completedAt ?? nowIso;
        }
      }

      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
      this.persistChallengeAttempts();
    });
  }

  async recordSavedChallengeReplayStart(
    uid: string,
    challengeId: string,
    sessionId: string,
    options?: { preserveDraft?: boolean }
  ): Promise<void> {
    await this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) return;
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
      const nowIso = new Date().toISOString();
      if (!options?.preserveDraft) {
        entry.replayCount = (entry.replayCount ?? 0) + 1;
      }
      entry.lastPlayedAt = nowIso;
      entry.activeSessionId = sessionId;
      // Preserve any existing draftState untouched until the user explicitly saves or submits.
      // Never wipe saved replay drafts on Resume or overwrite prior data on Replay without saving.
      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
    });
  }

  async recordSavedChallengeSessionLink(
    uid: string,
    challengeId: string,
    sessionId: string
  ): Promise<void> {
    await this.runWithLock(`library:${uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(uid, challengeId);
      if (this.deletedChallenges.has(entryId)) return;
      const scenario = this.savedScenarios.get(challengeId);
      if (!scenario || scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
      const entry = this.userSavedChallenges.get(entryId);
      if (!entry || entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
      entry.activeSessionId = sessionId;
      entry.lastPlayedAt = new Date().toISOString();
      this.userSavedChallenges.set(entryId, entry);
      this.persistUserSavedChallenges();
    });
  }

  async upsertRehydratedSavedChallenge(params: {
    uid: string;
    scenario: SavedScenarioRecord;
    entry: Omit<UserSavedChallengeEntry, 'entryId'>;
    attempts?: SavedChallengeAttemptRecord[];
    maxSavedPerUser: number;
  }): Promise<{
    status: 'ok' | 'forbidden' | 'deleted';
    scenario: SavedScenarioRecord;
    entry: UserSavedChallengeEntry;
    attempts: SavedChallengeAttemptRecord[];
  }> {
    return this.runWithLock(`library:${params.uid}`, () => {
      this.assertTombstonesAvailable();
      const entryId = buildUserEntryId(params.uid, params.scenario.challengeId);
      if (this.deletedChallenges.has(entryId)) {
        return {
          status: 'deleted' as const,
          scenario: params.scenario,
          entry: { ...params.entry, entryId },
          attempts: [],
        };
      }
      if (
        params.scenario.ownerUid !== params.uid ||
        params.entry.uid !== params.uid ||
        !hasSelectionGradingTasks(params.scenario)
      ) {
        return {
          status: 'forbidden' as const,
          scenario: params.scenario,
          entry: { ...params.entry, entryId },
          attempts: [],
        };
      }
      const existingScenario = this.savedScenarios.get(params.scenario.challengeId);
      if (existingScenario && existingScenario.ownerUid !== params.uid) {
        return {
          status: 'forbidden' as const,
          scenario: params.scenario,
          entry: { ...params.entry, entryId },
          attempts: [],
        };
      }

      const existingEntry = this.userSavedChallenges.get(entryId);
      const existingAttempts = [...(this.challengeAttempts.get(entryId) ?? [])].sort((a, b) =>
        (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
      );
      if (existingScenario && existingEntry) {
        const verifiedCompleted =
          params.entry.status === 'completed' && Boolean(params.entry.solutionUnlocked);
        const incomingDraft = resolveEffectiveDynamicDraft(params.entry);
        const existingDraft = resolveEffectiveDynamicDraft(existingEntry);
        const incomingDraftRev = getDraftRevision(incomingDraft);
        const existingDraftRev = getDraftRevision(existingDraft);
        const incomingDraftTs = Date.parse(incomingDraft?.updatedAt ?? '');
        const existingDraftTs = Date.parse(existingDraft?.updatedAt ?? '');
        const useIncomingDraft =
          Boolean(incomingDraft) &&
          (!existingDraft ||
            incomingDraftRev > existingDraftRev ||
            (incomingDraftRev === existingDraftRev &&
              Number.isFinite(incomingDraftTs) &&
              (!Number.isFinite(existingDraftTs) || incomingDraftTs >= existingDraftTs)));

        const mergedEntry: UserSavedChallengeEntry = {
          ...existingEntry,
          hintsRevealed: Math.max(existingEntry.hintsRevealed, params.entry.hintsRevealed),
          attemptsCount: Math.max(existingEntry.attemptsCount, params.entry.attemptsCount),
          bestScore: Math.max(existingEntry.bestScore, params.entry.bestScore),
          bestScorePercent: Math.max(
            existingEntry.bestScorePercent,
            params.entry.bestScorePercent
          ),
          replayCount: Math.max(existingEntry.replayCount ?? 0, params.entry.replayCount ?? 0),
          status: verifiedCompleted ? 'completed' : existingEntry.status,
          solved: existingEntry.solved || (verifiedCompleted && params.entry.solved),
          gaveUp: existingEntry.gaveUp || (verifiedCompleted && params.entry.gaveUp),
          solutionUnlocked:
            existingEntry.solutionUnlocked ||
            (verifiedCompleted && params.entry.solutionUnlocked),
          completedAt:
            existingEntry.completedAt ??
            (verifiedCompleted ? params.entry.completedAt : null),
          draftState: useIncomingDraft ? incomingDraft : existingDraft,
          latestEvaluation: params.entry.latestEvaluation ?? existingEntry.latestEvaluation,
          lastSubmittedAnswer:
            params.entry.lastSubmittedAnswer ?? existingEntry.lastSubmittedAnswer,
        };
        delete (mergedEntry as { replayDraftState?: SavedInvestigationDraft | null }).replayDraftState;
        this.userSavedChallenges.set(entryId, mergedEntry);
        this.persistUserSavedChallenges();
        return {
          status: 'ok' as const,
          scenario: { ...existingScenario },
          entry: { ...mergedEntry },
          attempts: existingAttempts,
        };
      }

      const storedEntry: UserSavedChallengeEntry = {
        ...params.entry,
        entryId,
        uid: params.uid,
        challengeId: params.scenario.challengeId,
      };
      const storedAttempts = (params.attempts ?? [])
        .map((a) => ({ ...a, uid: params.uid, challengeId: params.scenario.challengeId }))
        .slice(-50);

      this.savedScenarios.set(params.scenario.challengeId, { ...params.scenario });
      this.userSavedChallenges.set(entryId, storedEntry);
      if (storedAttempts.length > 0) {
        this.challengeAttempts.set(entryId, storedAttempts);
        this.persistChallengeAttempts();
      }
      this.persistSavedScenarios();
      this.persistUserSavedChallenges();

      return {
        status: 'ok' as const,
        scenario: { ...params.scenario },
        entry: { ...storedEntry },
        attempts: storedAttempts,
      };
    });
  }

  private getOrCreateUser(uid: string): UserServerProgress {
    const existing = this.users.get(uid);
    if (existing) return existing;
    const created: UserServerProgress = {
      uid,
      callsign: '',
      completedRooms: {},
      unlockedAchievements: [],
      readIntelIds: [],
      migratedLocalAt: null,
      leaderboardHidden: false,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(uid, created);
    return created;
  }

  private publishUserToLeaderboardIfEligible(profile: UserServerProgress): number | null {
    if (profile.leaderboardHidden === true) return null;
    if (!isValidCallsign(profile.callsign)) return null;
    const summary = summarizeProgressForLeaderboard(profile);
    if (summary.verifiedRoomsCount <= 0) return null;
    const { verifiedRoomsCount: _unused, ...lbFields } = summary;
    const entry: VerifiedLeaderboardEntry = {
      ...lbFields,
      verified: true,
    };
    this.leaderboard.set(profile.uid, entry);
    this.persistLeaderboard();
    const sorted = sortLeaderboard(Array.from(this.leaderboard.values()));
    const idx = sorted.findIndex((e) => e.uid === profile.uid);
    return idx >= 0 ? idx + 1 : null;
  }

  async startCampaignSession({
    uid,
    roomId,
    sessionTtlMs = this.config.campaignSessionTtlMs,
    nowMs = Date.now(),
  }: {
    uid: string;
    roomId: number;
    sessionTtlMs?: number;
    nowMs?: number;
  }): Promise<StartCampaignSessionResult> {
    if (!CAMPAIGN_ROOM_SPECS[roomId]) {
      return { status: 'invalid_room' };
    }
    return this.runWithLock(`user:${uid}`, () => {
      const profile = this.getOrCreateUser(uid);
      if (!isRoomUnlockedForProgress(profile.completedRooms, roomId)) {
        return { status: 'locked' };
      }

      const existingRecord = profile.completedRooms[roomId];
      const isReplay = Boolean(existingRecord && existingRecord.verified === true);
      const activeState = !isReplay ? profile.activeRoomStates?.[roomId] : undefined;

      this.pruneCampaignSessions(nowMs);
      const session: CampaignSession = {
        sessionId: crypto.randomUUID(),
        uid,
        roomId,
        startedAt: activeState?.startedAt ?? nowMs,
        expiresAt: nowMs + sessionTtlMs,
        hintsRevealed: isReplay ? 0 : Math.min(3, Math.max(0, activeState?.hintsRevealed ?? 0)),
        mistakes: isReplay
          ? 0
          : Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, Math.max(0, activeState?.attemptsUsed ?? 0)),
        isReplay,
        status: 'active',
        completedAt: null,
      };
      this.campaignSessions.set(session.sessionId, session);
      this.persistCampaignSessions();
      const rawDraftSlots = profile.roomDrafts?.[roomId];
      const roomDrafts: CampaignRoomDraftSlots | null = rawDraftSlots
        ? {
            roomId,
            officialDraft: sanitizeStoredCampaignDraft(roomId, rawDraftSlots.officialDraft, false),
            replayDraft: sanitizeStoredCampaignDraft(roomId, rawDraftSlots.replayDraft, true),
          }
        : null;
      return {
        status: 'ok',
        session: { ...session },
        isReplay,
        finalizedRecord: isReplay ? normalizeHistoricalServerProgress(profile).completedRooms[roomId] : null,
        maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
        roomDrafts,
      };
    });
  }

  async revealCampaignHint(
    sessionId: string,
    uid: string,
    nowMs = Date.now(),
    targetHintsRevealed?: number
  ): Promise<CampaignHintResult> {
    return this.runWithLock(`user:${uid}`, () =>
      this.runWithLock(`cs:${sessionId}`, () => {
        const session = this.campaignSessions.get(sessionId);
        if (!session) return { status: 'not_found' };
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          this.campaignSessions.delete(sessionId);
          this.persistCampaignSessions();
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', roomId: session.roomId, hintsRevealed: session.hintsRevealed };
        }

        const profile = this.getOrCreateUser(uid);
        const isReplay =
          Boolean(session.isReplay) ||
          Boolean(profile.completedRooms[session.roomId]?.verified === true);
        const currentHints = isReplay
          ? session.hintsRevealed
          : Math.max(
              session.hintsRevealed,
              profile.activeRoomStates?.[session.roomId]?.hintsRevealed ?? 0
            );
        const clampedTarget =
          typeof targetHintsRevealed === 'number' && Number.isInteger(targetHintsRevealed)
            ? Math.min(3, Math.max(1, targetHintsRevealed))
            : null;
        if (clampedTarget !== null && currentHints >= clampedTarget) {
          session.hintsRevealed = currentHints;
          this.persistCampaignSessions();
          return { status: 'ok', roomId: session.roomId, hintsRevealed: currentHints };
        }
        if (currentHints >= 3) {
          session.hintsRevealed = 3;
          this.persistCampaignSessions();
          return { status: 'all_revealed', roomId: session.roomId, hintsRevealed: 3 };
        }
        const nextHints =
          clampedTarget !== null
            ? Math.min(3, Math.max(currentHints, clampedTarget))
            : currentHints + 1;
        session.hintsRevealed = nextHints;
        this.persistCampaignSessions();

        if (!isReplay) {
          if (!profile.activeRoomStates) profile.activeRoomStates = {};
          const prevActive = profile.activeRoomStates[session.roomId];
          profile.activeRoomStates[session.roomId] = {
            roomId: session.roomId,
            attemptsUsed: Math.max(session.mistakes, prevActive?.attemptsUsed ?? 0),
            hintsRevealed: nextHints,
            startedAt: prevActive?.startedAt ?? session.startedAt,
          };
          profile.updatedAt = new Date(nowMs).toISOString();
          this.persistUsers();
        }

        return { status: 'ok', roomId: session.roomId, hintsRevealed: nextHints };
      })
    );
  }

  async recordCampaignMistake(
    sessionId: string,
    uid: string,
    nowMs = Date.now()
  ): Promise<CampaignMistakeResult> {
    return this.runWithLock(`user:${uid}`, () =>
      this.runWithLock(`cs:${sessionId}`, () => {
        const session = this.campaignSessions.get(sessionId);
        if (!session) return { status: 'not_found' };
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          this.campaignSessions.delete(sessionId);
          this.persistCampaignSessions();
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', roomId: session.roomId, mistakes: session.mistakes };
        }

        const profile = this.getOrCreateUser(uid);
        const roomId = session.roomId;
        const isReplay =
          Boolean(session.isReplay) ||
          Boolean(profile.completedRooms[roomId]?.verified === true);

        if (isReplay) {
          session.mistakes = Math.min(50, session.mistakes + 1);
          this.persistCampaignSessions();
          return {
            status: 'ok',
            roomId,
            mistakes: session.mistakes,
            attemptsUsed: session.mistakes,
            attemptsRemaining: null,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: true,
          };
        }

        const prevActive = profile.activeRoomStates?.[roomId];
        const priorAttempts = Math.max(session.mistakes, prevActive?.attemptsUsed ?? 0);
        const hintsUsed = Math.min(
          3,
          Math.max(session.hintsRevealed, prevActive?.hintsRevealed ?? 0)
        );
        const nextAttempts = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, priorAttempts + 1);

        if (nextAttempts >= MAX_CAMPAIGN_ROOM_ATTEMPTS) {
          const startedAt = prevActive?.startedAt ?? session.startedAt;
          const elapsedSeconds = Math.min(
            86_400,
            Math.max(1, Math.round((nowMs - startedAt) / 1000))
          );
          session.mistakes = MAX_CAMPAIGN_ROOM_ATTEMPTS;
          session.hintsRevealed = hintsUsed;
          session.status = 'completed';
          session.completedAt = nowMs;
          this.persistCampaignSessions();

          profile.completedRooms[roomId] = {
            roomId,
            bestScore: 0,
            bestTimeSeconds: elapsedSeconds,
            hintsUsed,
            attempts: 1,
            evaluatedAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            outcome: 'unsuccessful',
            firstAttemptSuccess: false,
            forfeited: false,
            completedAt: new Date(nowMs).toISOString(),
            verified: true,
          };
          if (profile.activeRoomStates) {
            delete profile.activeRoomStates[roomId];
          }
          profile.updatedAt = new Date(nowMs).toISOString();
          this.persistUsers();

          const leaderboardRank = this.publishUserToLeaderboardIfEligible(profile);
          return {
            status: 'finalized_unsuccessful',
            roomId,
            mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsRemaining: 0,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: false,
            hintsUsed,
            progress: normalizeHistoricalServerProgress({ ...profile }),
            leaderboardRank,
          };
        }

        session.mistakes = nextAttempts;
        session.hintsRevealed = hintsUsed;
        this.persistCampaignSessions();

        if (!profile.activeRoomStates) profile.activeRoomStates = {};
        profile.activeRoomStates[roomId] = {
          roomId,
          attemptsUsed: nextAttempts,
          hintsRevealed: hintsUsed,
          startedAt: prevActive?.startedAt ?? session.startedAt,
        };
        profile.updatedAt = new Date(nowMs).toISOString();
        this.persistUsers();

        return {
          status: 'ok',
          roomId,
          mistakes: nextAttempts,
          attemptsUsed: nextAttempts,
          attemptsRemaining: MAX_CAMPAIGN_ROOM_ATTEMPTS - nextAttempts,
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          isReplay: false,
          hintsUsed,
        };
      })
    );
  }

  async forfeitCampaignRoom({
    uid,
    roomId,
    sessionId,
    callsign,
    nowMs = Date.now(),
  }: {
    uid: string;
    roomId: number;
    sessionId?: string;
    callsign?: string;
    nowMs?: number;
  }): Promise<ForfeitCampaignRoomResult> {
    if (!CAMPAIGN_ROOM_SPECS[roomId]) {
      return { status: 'invalid_room' };
    }
    const finalize = (): ForfeitCampaignRoomResult => {
      const profile = this.getOrCreateUser(uid);
      if (!isRoomUnlockedForProgress(profile.completedRooms, roomId)) {
        return { status: 'locked' };
      }
      const existing = profile.completedRooms[roomId];
      if (existing && existing.verified === true) {
        const normalized = normalizeHistoricalServerProgress({ ...profile });
        return {
          status: 'already_finalized',
          progress: normalized,
          roomScore: normalized.completedRooms[roomId].bestScore,
          pointsAwarded: 0,
          outcome: normalized.completedRooms[roomId].outcome ?? 'solved',
          forfeited: normalized.completedRooms[roomId].forfeited === true,
          hintsUsed: normalized.completedRooms[roomId].hintsUsed,
          attemptsUsed: normalized.completedRooms[roomId].evaluatedAttempts ?? 0,
        };
      }

      const session = sessionId ? this.campaignSessions.get(sessionId) : undefined;
      const validSession =
        session && session.uid === uid && session.roomId === roomId ? session : undefined;
      const prevActive = profile.activeRoomStates?.[roomId];
      const attemptsUsed = Math.min(
        MAX_CAMPAIGN_ROOM_ATTEMPTS,
        Math.max(validSession?.mistakes ?? 0, prevActive?.attemptsUsed ?? 0)
      );
      const hintsUsed = Math.min(
        3,
        Math.max(validSession?.hintsRevealed ?? 0, prevActive?.hintsRevealed ?? 0)
      );
      const startedAt = prevActive?.startedAt ?? validSession?.startedAt ?? nowMs;
      const elapsedSeconds = Math.min(
        86_400,
        Math.max(0, Math.round((nowMs - startedAt) / 1000))
      );

      if (validSession && validSession.status !== 'completed') {
        validSession.status = 'completed';
        validSession.completedAt = nowMs;
        this.persistCampaignSessions();
      }

      if (callsign && isValidCallsign(callsign)) {
        profile.callsign = callsign.trim();
      }

      profile.completedRooms[roomId] = {
        roomId,
        bestScore: 0,
        bestTimeSeconds: elapsedSeconds,
        hintsUsed,
        attempts: 1,
        evaluatedAttempts: attemptsUsed,
        outcome: 'unsuccessful',
        firstAttemptSuccess: false,
        forfeited: true,
        completedAt: new Date(nowMs).toISOString(),
        verified: true,
      };
      if (profile.activeRoomStates) {
        delete profile.activeRoomStates[roomId];
      }
      profile.updatedAt = new Date(nowMs).toISOString();
      this.persistUsers();

      const leaderboardRank = this.publishUserToLeaderboardIfEligible(profile);
      return {
        status: 'ok',
        progress: normalizeHistoricalServerProgress({ ...profile }),
        roomScore: 0,
        pointsAwarded: 0,
        outcome: 'unsuccessful',
        forfeited: true,
        hintsUsed,
        attemptsUsed,
        leaderboardRank,
      };
    };

    return this.runWithLock(`user:${uid}`, () =>
      sessionId ? this.runWithLock(`cs:${sessionId}`, finalize) : finalize()
    );
  }

  async completeVerifiedCampaignSession({
    uid,
    roomId,
    sessionId,
    callsign,
    solutionValid,
    nowMs = Date.now(),
  }: {
    uid: string;
    roomId: number;
    sessionId: string;
    callsign?: string;
    solutionValid: boolean;
    nowMs?: number;
  }): Promise<CompleteVerifiedCampaignResult> {
    return this.runWithLock(`user:${uid}`, () =>
      this.runWithLock(`cs:${sessionId}`, () => {
        const session = this.campaignSessions.get(sessionId);
        if (!session) {
          return { status: 'not_found' };
        }
        if (session.uid !== uid) {
          return { status: 'forbidden' };
        }
        if (session.roomId !== roomId) {
          return { status: 'room_mismatch' };
        }
        if (session.status === 'completed') {
          return { status: 'already_completed' };
        }
        if (session.expiresAt <= nowMs) {
          this.campaignSessions.delete(sessionId);
          this.persistCampaignSessions();
          return { status: 'expired' };
        }

        const profile = this.getOrCreateUser(uid);
        if (!isRoomUnlockedForProgress(profile.completedRooms, roomId)) {
          return { status: 'locked' };
        }

        const prev = profile.completedRooms[roomId];
        const prevVerified = Boolean(prev && prev.verified === true);
        const isReplay = Boolean(session.isReplay) || prevVerified;

        if (isReplay && prevVerified) {
          if (!solutionValid) {
            session.mistakes = Math.min(50, session.mistakes + 1);
            this.persistCampaignSessions();
            return {
              status: 'invalid_solution',
              mistakes: session.mistakes,
              attemptsUsed: session.mistakes,
              attemptsRemaining: null,
              maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              isReplay: true,
            };
          }

          const elapsedSeconds = Math.min(
            86_400,
            Math.max(1, Math.round((nowMs - session.startedAt) / 1000))
          );
          session.status = 'completed';
          session.completedAt = nowMs;
          this.persistCampaignSessions();

          // Finalized competitive room results are strictly immutable during educational replay
          const normalized = normalizeHistoricalServerProgress({ ...profile });
          const lockedRecord = normalized.completedRooms[roomId];
          return {
            status: 'ok',
            progress: normalized,
            roomScore: lockedRecord.bestScore,
            pointsAwarded: 0,
            isReplay: true,
            outcome: lockedRecord.outcome ?? 'solved',
            firstAttemptSuccess: Boolean(lockedRecord.firstAttemptSuccess),
            attemptsUsed: lockedRecord.evaluatedAttempts ?? 1,
            attemptsRemaining: 0,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            elapsedSeconds,
            hintsUsed: session.hintsRevealed,
            mistakes: session.mistakes,
            newlyUnlocked: [],
            leaderboardRank: null,
          };
        }

        const prevActive = profile.activeRoomStates?.[roomId];
        const priorFailedAttempts = Math.max(session.mistakes, prevActive?.attemptsUsed ?? 0);
        const hintsUsed = Math.min(
          3,
          Math.max(session.hintsRevealed, prevActive?.hintsRevealed ?? 0)
        );
        const startedAt = prevActive?.startedAt ?? session.startedAt;
        const elapsedSeconds = Math.min(
          86_400,
          Math.max(1, Math.round((nowMs - startedAt) / 1000))
        );

        if (!solutionValid) {
          const nextAttempts = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, priorFailedAttempts + 1);
          if (nextAttempts >= MAX_CAMPAIGN_ROOM_ATTEMPTS) {
            session.mistakes = MAX_CAMPAIGN_ROOM_ATTEMPTS;
            session.hintsRevealed = hintsUsed;
            session.status = 'completed';
            session.completedAt = nowMs;
            this.persistCampaignSessions();

            if (callsign && isValidCallsign(callsign)) {
              profile.callsign = callsign.trim();
            }

            profile.completedRooms[roomId] = {
              roomId,
              bestScore: 0,
              bestTimeSeconds: elapsedSeconds,
              hintsUsed,
              attempts: 1,
              evaluatedAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              outcome: 'unsuccessful',
              firstAttemptSuccess: false,
              forfeited: false,
              completedAt: new Date(nowMs).toISOString(),
              verified: true,
            };
            if (profile.activeRoomStates) {
              delete profile.activeRoomStates[roomId];
            }
            profile.updatedAt = new Date(nowMs).toISOString();
            this.persistUsers();

            const leaderboardRank = this.publishUserToLeaderboardIfEligible(profile);
            return {
              status: 'finalized_unsuccessful',
              progress: normalizeHistoricalServerProgress({ ...profile }),
              roomScore: 0,
              pointsAwarded: 0,
              isReplay: false,
              outcome: 'unsuccessful',
              firstAttemptSuccess: false,
              attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              attemptsRemaining: 0,
              maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              elapsedSeconds,
              hintsUsed,
              mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              newlyUnlocked: [],
              leaderboardRank,
            };
          }

          session.mistakes = nextAttempts;
          session.hintsRevealed = hintsUsed;
          this.persistCampaignSessions();

          if (!profile.activeRoomStates) profile.activeRoomStates = {};
          profile.activeRoomStates[roomId] = {
            roomId,
            attemptsUsed: nextAttempts,
            hintsRevealed: hintsUsed,
            startedAt,
          };
          profile.updatedAt = new Date(nowMs).toISOString();
          this.persistUsers();

          return {
            status: 'invalid_solution',
            mistakes: nextAttempts,
            attemptsUsed: nextAttempts,
            attemptsRemaining: MAX_CAMPAIGN_ROOM_ATTEMPTS - nextAttempts,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: false,
          };
        }

        // Authoritative hintsRevealed and priorFailedAttempts derived strictly server-side (untimed scoring)
        const mistakes = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS - 1, Math.max(0, priorFailedAttempts));
        const evaluatedAttempts = mistakes + 1;
        const firstAttemptSuccess = evaluatedAttempts === 1;

        session.status = 'completed';
        session.completedAt = nowMs;
        session.hintsRevealed = hintsUsed;
        session.mistakes = mistakes;
        this.persistCampaignSessions();

        if (callsign && isValidCallsign(callsign)) {
          profile.callsign = callsign.trim();
        }

        const roomScore = calculateCampaignRoomScore({
          roomId,
          hintsUsed,
          mistakes,
        });

        profile.completedRooms[roomId] = {
          roomId,
          bestScore: roomScore,
          bestTimeSeconds: elapsedSeconds,
          hintsUsed,
          attempts: 1,
          evaluatedAttempts,
          outcome: 'solved',
          firstAttemptSuccess,
          forfeited: false,
          completedAt: new Date(nowMs).toISOString(),
          verified: true,
        };
        if (profile.activeRoomStates) {
          delete profile.activeRoomStates[roomId];
        }

        const prevAch = new Set(profile.unlockedAchievements);
        const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
          roomId,
          hintsUsed,
          mistakes,
        });
        for (const a of prevAch) {
          if (!nextAch.includes(a)) nextAch.push(a);
        }
        const newlyUnlocked = nextAch.filter((a) => !prevAch.has(a));
        profile.unlockedAchievements = nextAch;
        profile.updatedAt = new Date(nowMs).toISOString();
        this.persistUsers();

        const leaderboardRank = this.publishUserToLeaderboardIfEligible(profile);

        return {
          status: 'ok',
          progress: normalizeHistoricalServerProgress({ ...profile }),
          roomScore,
          pointsAwarded: roomScore,
          isReplay: false,
          outcome: 'solved',
          firstAttemptSuccess,
          attemptsUsed: evaluatedAttempts,
          attemptsRemaining: Math.max(0, MAX_CAMPAIGN_ROOM_ATTEMPTS - evaluatedAttempts),
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          elapsedSeconds,
          hintsUsed,
          mistakes,
          newlyUnlocked,
          leaderboardRank,
        };
      })
    );
  }

  async getUserProgress(uid: string): Promise<UserServerProgress | null> {
    const existing = this.users.get(uid);
    return existing ? normalizeHistoricalServerProgress({ ...existing }) : null;
  }

  async saveCampaignRoomDraft(params: {
    uid: string;
    roomId: number;
    puzzleState: Record<string, unknown>;
    notes?: string;
    isReplay: boolean;
    completed?: boolean;
    hintsRevealed?: number;
    attemptsUsed?: number;
    updatedAt?: string;
    nowMs?: number;
  }): Promise<SaveCampaignRoomDraftResult> {
    if (!CAMPAIGN_ROOM_SPECS[params.roomId]) {
      return { status: 'invalid_room', drafts: buildEmptyDraftSlots(params.roomId) };
    }
    return this.runWithLock(`user:${params.uid}`, () => {
      const profile = this.getOrCreateUser(params.uid);
      if (!isRoomUnlockedForProgress(profile.completedRooms, params.roomId)) {
        return { status: 'locked', drafts: buildEmptyDraftSlots(params.roomId) };
      }
      const { result, mutated } = applyCampaignRoomDraftToProfile(profile, {
        ...params,
        nowMs: params.nowMs ?? Date.now(),
      });
      if (mutated) {
        this.persistUsers();
      }
      return result;
    });
  }

  async markIntelRead(uid: string, intelId: string): Promise<UserServerProgress> {
    return this.runWithLock(`user:${uid}`, () => {
      const profile = this.getOrCreateUser(uid);
      if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
        profile.readIntelIds = [...profile.readIntelIds, intelId];
        profile.unlockedAchievements = Array.from(
          new Set([
            ...profile.unlockedAchievements,
            ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
          ])
        );
        profile.updatedAt = new Date().toISOString();
        this.persistUsers();
      }
      return normalizeHistoricalServerProgress({ ...profile });
    });
  }

  async migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    guestSnapshotId?: string;
    completedRooms: Record<
      string,
      {
        elapsedSeconds?: number;
        hintsUsed: number;
        mistakes?: number;
        bestScore?: number;
        outcome?: CampaignRoomOutcome;
        forfeited?: boolean;
        evaluatedAttempts?: number;
        firstAttemptSuccess?: boolean;
        completedAt?: string;
      }
    >;
    readIntelIds: string[];
  }) {
    const runMigration = () =>
      this.runWithLock(`user:${params.uid}`, () => {
        const snapshotId = params.guestSnapshotId?.trim() || undefined;
        if (snapshotId) {
          const existingClaim = this.claimedGuestSnapshots.get(snapshotId);
          if (existingClaim && existingClaim.claimedByUid !== params.uid) {
            const currentProfile = this.getOrCreateUser(params.uid);
            return {
              progress: normalizeHistoricalServerProgress({ ...currentProfile }),
              importedRoomsCount: 0,
              skippedRoomsCount: Object.keys(params.completedRooms).length,
              alreadyMigrated: false,
              alreadyClaimedByOtherAccount: true,
              claimedByUid: existingClaim.claimedByUid,
            };
          }
        }

        const profile = this.getOrCreateUser(params.uid);
        if (profile.migratedLocalAt) {
          return {
            progress: normalizeHistoricalServerProgress({ ...profile }),
            importedRoomsCount: 0,
            skippedRoomsCount: Object.keys(params.completedRooms).length,
            alreadyMigrated: true,
          };
        }

        if (!profile.callsign && params.callsign && isValidCallsign(params.callsign)) {
          profile.callsign = params.callsign.trim();
        }

        let importedRoomsCount = 0;
        let skippedRoomsCount = 0;

        for (const [rawId, item] of Object.entries(params.completedRooms)) {
          const roomId = Number(rawId);
          if (!CAMPAIGN_ROOM_SPECS[roomId] || !item || typeof item !== 'object') {
            skippedRoomsCount += 1;
            continue;
          }
          if (profile.completedRooms[roomId]) {
            skippedRoomsCount += 1;
            continue;
          }

          const rawElapsed = item.elapsedSeconds !== undefined ? Number(item.elapsedSeconds) : 1;
          const safeElapsed =
            Number.isFinite(rawElapsed) && rawElapsed >= 0 && rawElapsed <= 86_400
              ? Math.round(rawElapsed)
              : 1;
          const hints = Number(item.hintsUsed ?? 0);
          const mistakes = Number(item.mistakes ?? 0);

          const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
          const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
          const isUnsuccessful =
            item.outcome === 'unsuccessful' ||
            item.forfeited === true ||
            (typeof item.bestScore === 'number' && item.bestScore <= 0);
          const serverScore = isUnsuccessful
            ? 0
            : calculateCampaignRoomScore({
                roomId,
                hintsUsed: safeHints,
                mistakes: safeMistakes,
              });
          const parsedEvaluated =
            typeof item.evaluatedAttempts === 'number' && Number.isFinite(item.evaluatedAttempts)
              ? Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, Math.max(0, Math.round(item.evaluatedAttempts)))
              : isUnsuccessful
              ? item.forfeited
                ? safeMistakes
                : MAX_CAMPAIGN_ROOM_ATTEMPTS
              : Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, safeMistakes + 1);
          const validCompletedAt =
            typeof item.completedAt === 'string' && !Number.isNaN(Date.parse(item.completedAt))
              ? new Date(item.completedAt).toISOString()
              : new Date().toISOString();

          // Migrated local rooms remain unverified so local storage edits never forge competitive leaderboard standing
          profile.completedRooms[roomId] = {
            roomId,
            bestScore: serverScore,
            bestTimeSeconds: safeElapsed,
            hintsUsed: safeHints,
            attempts: 1,
            evaluatedAttempts: parsedEvaluated,
            outcome: isUnsuccessful ? 'unsuccessful' : 'solved',
            firstAttemptSuccess: !isUnsuccessful && parsedEvaluated === 1,
            forfeited: item.forfeited === true,
            completedAt: validCompletedAt,
            verified: false,
          };
          importedRoomsCount += 1;
        }

        for (const intelId of params.readIntelIds) {
          if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
            profile.readIntelIds.push(intelId);
          }
        }

        profile.unlockedAchievements = Array.from(
          new Set([
            ...profile.unlockedAchievements,
            ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
          ])
        );
        profile.migratedLocalAt = new Date().toISOString();
        profile.updatedAt = new Date().toISOString();
        this.persistUsers();

        if (snapshotId && !this.claimedGuestSnapshots.has(snapshotId)) {
          this.claimedGuestSnapshots.set(snapshotId, {
            snapshotId,
            claimedByUid: params.uid,
            claimedAt: new Date().toISOString(),
          });
          this.persistClaimedGuestSnapshots();
        }

        // Only publish to leaderboard if verified server-validated rooms exist
        this.publishUserToLeaderboardIfEligible(profile);

        return {
          progress: normalizeHistoricalServerProgress({ ...profile }),
          importedRoomsCount,
          skippedRoomsCount,
          alreadyMigrated: false,
        };
      });

    return params.guestSnapshotId
      ? this.runWithLock('guest-migration', runMigration)
      : runMigration();
  }

  async auditCampaignIsolation(): Promise<IsolationAuditReport> {
    const accounts: IsolationAuditAccountEntry[] = [];
    let contaminatedAccountsCount = 0;
    let verifiedProtectedAccountsCount = 0;

    for (const profile of this.users.values()) {
      const lbEntry = this.leaderboard.get(profile.uid) ?? null;
      const entry = buildIsolationAuditEntry(profile, lbEntry);
      if (entry.anomalyFlags.length > 0) {
        contaminatedAccountsCount += 1;
      }
      if (entry.verifiedRoomsCount > 0) {
        verifiedProtectedAccountsCount += 1;
      }
      accounts.push(entry);
    }

    accounts.sort((a, b) => a.uid.localeCompare(b.uid));
    return {
      generatedAt: new Date().toISOString(),
      mode: this.mode,
      totalAccounts: accounts.length,
      contaminatedAccountsCount,
      verifiedProtectedAccountsCount,
      claimedGuestSnapshotsCount: this.claimedGuestSnapshots.size,
      accounts,
    };
  }

  async remediateCampaignIsolation(
    options: {
      dryRun?: boolean;
      targetUids?: string[];
      stripUnverifiedMigrations?: boolean;
    } = {}
  ): Promise<IsolationRemediationResult> {
    const dryRun = options.dryRun !== false;
    const stripUnverified = options.stripUnverifiedMigrations !== false;
    const targetFilter =
      Array.isArray(options.targetUids) && options.targetUids.length > 0
        ? new Set(options.targetUids.map((u) => u.trim()).filter(Boolean))
        : null;

    return this.runWithLock('isolation-remediation', async () => {
      const outcomes: IsolationRemediationAccountOutcome[] = [];
      let accountsScanned = 0;
      let accountsModified = 0;
      let totalUnverifiedRoomsStripped = 0;
      let totalVerifiedRoomsPreserved = 0;
      let usersChanged = false;
      let lbChanged = false;

      const candidateUids = Array.from(this.users.keys()).sort();
      for (const uid of candidateUids) {
        if (targetFilter && !targetFilter.has(uid)) continue;
        accountsScanned += 1;

        await this.runWithLock(`user:${uid}`, () => {
          const profile = this.users.get(uid);
          if (!profile) return;

          const verifiedRooms: Record<number, ServerRoomCompletionRecord> = {};
          const verifiedRoomIds: number[] = [];
          const unverifiedRoomIds: number[] = [];

          for (const [rawId, rec] of Object.entries(profile.completedRooms ?? {})) {
            const roomId = Number(rawId);
            if (!Number.isInteger(roomId) || !rec || typeof rec !== 'object') continue;
            if (rec.verified === true) {
              verifiedRooms[roomId] = rec;
              verifiedRoomIds.push(roomId);
            } else {
              unverifiedRoomIds.push(roomId);
            }
          }
          verifiedRoomIds.sort((a, b) => a - b);
          unverifiedRoomIds.sort((a, b) => a - b);
          totalVerifiedRoomsPreserved += verifiedRoomIds.length;

          const lbEntry = this.leaderboard.get(uid) ?? null;
          const willStripRooms = stripUnverified && unverifiedRoomIds.length > 0;
          const willClearMigratedAt = willStripRooms && profile.migratedLocalAt !== null;
          const willRemoveSpuriousLb =
            Boolean(lbEntry) && (verifiedRoomIds.length === 0 || profile.leaderboardHidden === true);

          if (!willStripRooms && !willRemoveSpuriousLb) {
            return;
          }

          accountsModified += 1;
          totalUnverifiedRoomsStripped += willStripRooms ? unverifiedRoomIds.length : 0;

          outcomes.push({
            uid,
            callsign: profile.callsign || '',
            strippedRoomIds: willStripRooms ? unverifiedRoomIds : [],
            preservedVerifiedRoomIds: verifiedRoomIds,
            clearedMigratedLocalAt: willClearMigratedAt,
            removedUnverifiedLeaderboardEntry: willRemoveSpuriousLb,
            preservedVerifiedLeaderboardEntry: Boolean(lbEntry) && !willRemoveSpuriousLb,
          });

          if (!dryRun) {
            if (willStripRooms) {
              profile.completedRooms = verifiedRooms;
              profile.unlockedAchievements = recomputeSafeAchievementsFromVerifiedRooms(
                verifiedRooms,
                profile.readIntelIds,
                profile.unlockedAchievements
              );
              profile.migratedLocalAt = null;
              profile.updatedAt = new Date().toISOString();
              usersChanged = true;
            }
            if (willRemoveSpuriousLb) {
              this.leaderboard.delete(uid);
              lbChanged = true;
            }
          }
        });
      }

      if (!dryRun) {
        if (usersChanged) this.persistUsers();
        if (lbChanged) this.persistLeaderboard();
      }

      return {
        dryRun,
        executedAt: new Date().toISOString(),
        mode: this.mode,
        accountsScanned,
        accountsModified,
        totalUnverifiedRoomsStripped,
        totalVerifiedRoomsPreserved,
        accounts: outcomes,
      };
    });
  }

  async updateCallsignAndPublish(uid: string, callsign?: string) {
    return this.runWithLock(`user:${uid}`, () => {
      const profile = this.getOrCreateUser(uid);
      const effectiveCallsign =
        typeof callsign === 'string' && callsign.trim()
          ? callsign.trim()
          : (profile.callsign || '').trim();

      if (!isValidCallsign(effectiveCallsign)) {
        const allSorted = sortLeaderboard(Array.from(this.leaderboard.values()));
        return {
          invalidCallsign: true,
          entries: allSorted.slice(0, 100),
          rank: null,
          totalRankedPlayers: allSorted.length,
          progress: normalizeHistoricalServerProgress({ ...profile }),
        };
      }

      profile.callsign = effectiveCallsign;
      profile.leaderboardHidden = false;
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      const summary = summarizeProgressForLeaderboard(profile);
      if (summary.verifiedRoomsCount > 0) {
        const { verifiedRoomsCount: _unused, ...lbFields } = summary;
        this.leaderboard.set(uid, {
          ...lbFields,
          verified: true,
        });
      } else {
        this.leaderboard.delete(uid);
      }
      this.persistLeaderboard();

      const allSorted = sortLeaderboard(Array.from(this.leaderboard.values()));
      const idx = allSorted.findIndex((e) => e.uid === uid);
      return {
        entries: allSorted.slice(0, 100),
        rank: idx >= 0 ? idx + 1 : null,
        totalRankedPlayers: allSorted.length,
        progress: normalizeHistoricalServerProgress({ ...profile }),
      };
    });
  }

  async withdrawFromLeaderboard(uid: string) {
    return this.runWithLock(`user:${uid}`, () => {
      const profile = this.getOrCreateUser(uid);
      profile.leaderboardHidden = true;
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      this.leaderboard.delete(uid);
      this.persistLeaderboard();

      const allSorted = sortLeaderboard(Array.from(this.leaderboard.values()));
      return {
        entries: allSorted.slice(0, 100),
        rank: null,
        totalRankedPlayers: allSorted.length,
        progress: normalizeHistoricalServerProgress({ ...profile }),
        withdrawn: true,
      };
    });
  }

  async getLeaderboard(limit = 100): Promise<VerifiedLeaderboardEntry[]> {
    return sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, limit);
  }

  async getLeaderboardRank(uid: string): Promise<{ rank: number | null; totalRankedPlayers: number }> {
    const allSorted = sortLeaderboard(Array.from(this.leaderboard.values()));
    const idx = allSorted.findIndex((e) => e.uid === uid);
    return {
      rank: idx >= 0 ? idx + 1 : null,
      totalRankedPlayers: allSorted.length,
    };
  }

  async cleanupExpiredRecords(
    options: { nowMs?: number; quotaRetentionDays?: number; maxBatch?: number } = {}
  ): Promise<CleanupResult> {
    const now = options.nowMs ?? Date.now();
    const retentionDays = options.quotaRetentionDays ?? this.config.quotaRetentionDays;
    const staleCutoffMs = now - retentionDays * 86_400_000;

    let deletedDynamicSessions = 0;
    let deletedCampaignSessions = 0;
    let deletedRateLimits = 0;
    let deletedUsageQuotas = 0;
    let deletedGuestEligibility = 0;

    await this.runWithLock('sessions:global', () => {
      for (const [id, session] of this.sessions.entries()) {
        if (session.expiresAt <= now) {
          this.sessions.delete(id);
          deletedDynamicSessions += 1;
        }
      }
      if (deletedDynamicSessions > 0) this.persistSessions();
    });

    await this.runWithLock('campaignSessions:cleanup', () => {
      for (const [id, session] of this.campaignSessions.entries()) {
        if (session.expiresAt <= now) {
          this.campaignSessions.delete(id);
          deletedCampaignSessions += 1;
        }
      }
      if (deletedCampaignSessions > 0) this.persistCampaignSessions();
    });

    for (const [key, bucket] of this.rateLimits.entries()) {
      if (bucket.expiresAt <= now) {
        this.rateLimits.delete(key);
        deletedRateLimits += 1;
      }
    }

    await this.runWithLock('quotas:cleanup', () => {
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      for (const [key, quota] of this.quotas.entries()) {
        if (key === GLOBAL_GEMINI_KEY || key === GLOBAL_FEEDBACK_KEY) continue;
        const expiredByTimestamp = typeof quota.expiresAt === 'number' && quota.expiresAt <= now;
        const updatedAtMs = Date.parse(quota.updatedAt);
        const obsoleteByAge =
          quota.dailyDate !== dailyDate &&
          quota.monthlyDate !== monthlyDate &&
          Number.isFinite(updatedAtMs) &&
          updatedAtMs <= staleCutoffMs;
        if (expiredByTimestamp || obsoleteByAge) {
          this.quotas.delete(key);
          deletedUsageQuotas += 1;
        }
      }
      if (deletedUsageQuotas > 0) this.persistQuotas();
    });

    await this.runWithLock('guestEligibility:cleanup', () => {
      for (const [tokenHash, rec] of this.guestEligibility.entries()) {
        if (!Number.isFinite(rec.expiresAtMs) || rec.expiresAtMs <= now) {
          this.guestEligibility.delete(tokenHash);
          deletedGuestEligibility += 1;
        }
      }
      if (deletedGuestEligibility > 0) this.persistGuestEligibility();
    });

    return {
      deletedDynamicSessions,
      deletedCampaignSessions,
      deletedRateLimits,
      deletedUsageQuotas,
      deletedGuestEligibility,
    };
  }

  async getUserLegalAcceptance(uid: string): Promise<UserLegalAcceptanceRecord | null> {
    const rec = this.legalAcceptances.get(uid);
    return rec ? { ...rec } : null;
  }

  async saveUserLegalAcceptance(
    record: UserLegalAcceptanceRecord
  ): Promise<UserLegalAcceptanceRecord> {
    return this.runWithLock(`legalAcceptance:${record.uid}`, () => {
      const existing = this.legalAcceptances.get(record.uid);
      const saved: UserLegalAcceptanceRecord = {
        uid: record.uid,
        minimumAge: record.minimumAge,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: record.termsVersion,
        privacyVersion: record.privacyVersion,
        acceptedAt: record.acceptedAt || existing?.acceptedAt || new Date().toISOString(),
        updatedAt: record.updatedAt || new Date().toISOString(),
      };
      this.legalAcceptances.set(record.uid, saved);
      this.persistLegalAcceptances();
      return { ...saved };
    });
  }

  async getGuestEligibilityByHash(tokenHash: string): Promise<GuestEligibilityRecord | null> {
    const rec = this.guestEligibility.get(tokenHash);
    return rec ? { ...rec } : null;
  }

  async saveGuestEligibility(record: GuestEligibilityRecord): Promise<GuestEligibilityRecord> {
    return this.runWithLock('guestEligibility:write', () => {
      const saved: GuestEligibilityRecord = {
        tokenHash: record.tokenHash,
        minimumAge: record.minimumAge,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: record.termsVersion,
        privacyVersion: record.privacyVersion,
        acceptedAt: record.acceptedAt,
        expiresAt: record.expiresAt,
        expiresAtMs: record.expiresAtMs,
      };
      this.guestEligibility.set(record.tokenHash, saved);
      this.persistGuestEligibility();
      return { ...saved };
    });
  }

  async exportUserAccountData(uid: string, nowMs?: number): Promise<RawStoreUserExportData> {
    const now = nowMs ?? Date.now();
    this.assertTombstonesAvailable();
    const subjectKey = `user:${uid}`;

    const [
      legalAcceptance,
      campaignProgress,
      dynamicStats,
      entitlementRecord,
      dynamicGenerationQuota,
      aiAssistantQuota,
    ] = await Promise.all([
      this.getUserLegalAcceptance(uid),
      this.getUserProgress(uid),
      this.getDynamicStats(subjectKey),
      this.getEntitlement(uid),
      this.getUsageQuota(subjectKey, now),
      this.getTutorUsageQuota(subjectKey, now),
    ]);

    const savedChallenges: UserSavedChallengeEntry[] = [];
    const validChallengeIds = new Set<string>();
    for (const entry of this.userSavedChallenges.values()) {
      if (!entry || entry.uid !== uid || typeof entry.challengeId !== 'string') continue;
      if (this.deletedChallenges.has(buildUserEntryId(uid, entry.challengeId))) continue;
      if (hasExplicitLegacyDynamicMarker(entry)) continue;
      const scenario = this.savedScenarios.get(entry.challengeId);
      if (!scenario || scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) continue;
      savedChallenges.push({ ...entry });
      validChallengeIds.add(entry.challengeId);
    }

    const dynamicAttempts: SavedChallengeAttemptRecord[] = [];
    for (const challengeId of validChallengeIds) {
      const entryId = buildUserEntryId(uid, challengeId);
      const list = this.challengeAttempts.get(entryId);
      if (!Array.isArray(list)) continue;
      for (const att of list) {
        if (att && att.uid === uid && att.challengeId === challengeId) {
          dynamicAttempts.push({ ...att });
        }
      }
    }

    const allSortedLb = sortLeaderboard(Array.from(this.leaderboard.values()));
    const lbIdx = allSortedLb.findIndex((entry) => entry.uid === uid);
    const ownLb = this.leaderboard.get(uid);

    return {
      persistenceMode: 'local-atomic',
      firestoreAccountProfile: null,
      legalAcceptance,
      campaignProgress,
      firestoreCampaignMirror: null,
      academyProgressDocs: null,
      dynamicStats,
      savedChallenges,
      dynamicAttempts,
      tutorThreads: null,
      leaderboardEntry: ownLb && ownLb.uid === uid ? { ...ownLb } : null,
      leaderboardRank: lbIdx >= 0 ? lbIdx + 1 : null,
      totalRankedPlayers: allSortedLb.length,
      entitlementRecord:
        entitlementRecord && entitlementRecord.uid === uid ? { ...entitlementRecord } : null,
      dynamicGenerationQuota,
      aiAssistantQuota,
    };
  }

  async verifyAccountDeletionStorageCapability(_uid: string): Promise<{ available: true }> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async isAccountDeletionBlocked(_uid: string, _nowMs?: number): Promise<boolean> {
    return false;
  }

  async getAccountDeletionStatus(_uid: string): Promise<AccountDeletionStatusRecord | null> {
    return null;
  }

  async acquireAccountDeletionLease(
    _uid: string,
    _nowMs?: number
  ): Promise<AccountDeletionLeaseAcquisition> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async updateAccountDeletionStage(
    _uid: string,
    _leaseId: string,
    _stage: string,
    _nowMs?: number
  ): Promise<void> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async markAccountDeletionFailed(
    _uid: string,
    _leaseId: string,
    _stage: string,
    _nowMs?: number
  ): Promise<void> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async finalizeAccountDeletion(
    _uid: string,
    _leaseId: string,
    _nowMs?: number
  ): Promise<AccountDeletionStatusRecord> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async deleteUserAccountData(
    _uid: string,
    _leaseId: string,
    _options?: { nowMs?: number; nowFn?: () => number; maxBatchSize?: number }
  ): Promise<AccountDeletionExecutionSummary> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async verifyUserAccountDataDeleted(_uid: string): Promise<AccountDeletionVerificationResult> {
    throw new AccountDeletionUnavailableError(
      'Account deletion requires full server-side Firebase Admin access and is unavailable in Preview / local-atomic mode.'
    );
  }

  async flush(): Promise<void> {
    this.persistSessions();
    this.persistCampaignSessions();
    this.persistQuotas();
    this.persistDynamicStats();
    this.persistUsers();
    this.persistLeaderboard();
    this.persistClaimedGuestSnapshots();
    this.persistLegalAcceptances();
    this.persistGuestEligibility();
    this.persistValidatedPool();
    this.persistCompletedScenarios();
    this.persistSavedScenarios();
    this.persistUserSavedChallenges();
    this.persistChallengeAttempts();
  }
}

/**
 * Recursively strips keys with `undefined` values from plain objects/arrays before writing
 * to Firestore so optional fields never trigger `Cannot use "undefined" as a Firestore value`.
 * Preserves Date instances, Firestore FieldValue sentinels, Buffer, primitives, and null.
 */
export function stripUndefinedForFirestore<T>(value: T): T {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedForFirestore(item)) as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val === undefined) continue;
    out[key] = stripUndefinedForFirestore(val);
  }
  return out as T;
}

/**
 * Cloud Run multi-instance Firestore store using atomic transactions.
 * Activated ONLY when FIRESTORE_ADMIN_ENABLED=true on a user-owned GCP project
 * where the runtime service account has roles/datastore.user IAM permissions.
 */
export async function createPersistenceStore(
  config: ServerConfig,
  internalOpts?: { retriedNamedDatabase?: boolean }
): Promise<PersistenceStore> {
  if (!config.firestoreAdminEnabled) {
    return new LocalAtomicStore(config);
  }

  const { getApp, getApps, initializeApp } = await import('firebase-admin/app');
  const { FieldValue, getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.firebaseProjectId || undefined });
  const db =
    config.firebaseDatabaseId && config.firebaseDatabaseId !== '(default)'
      ? getFirestore(app, config.firebaseDatabaseId)
      : getFirestore(app);

  if (typeof (db as { settings?: unknown }).settings === 'function') {
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      // Firestore settings are write-once per instance; explicit sanitization below still protects all writes.
    }
  }

  const setDocSafe = (
    ref: FirebaseFirestore.DocumentReference,
    data: object,
    options?: FirebaseFirestore.SetOptions
  ) =>
    options
      ? ref.set(stripUndefinedForFirestore(data as Record<string, unknown>), options)
      : ref.set(stripUndefinedForFirestore(data as Record<string, unknown>));

  const updateDocSafe = (
    ref: FirebaseFirestore.DocumentReference,
    data: object
  ) => ref.update(stripUndefinedForFirestore(data as Record<string, unknown>));

  const txSetSafe = (
    tx: FirebaseFirestore.Transaction,
    ref: FirebaseFirestore.DocumentReference,
    data: object,
    options?: FirebaseFirestore.SetOptions
  ) =>
    options
      ? tx.set(ref, stripUndefinedForFirestore(data as Record<string, unknown>), options)
      : tx.set(ref, stripUndefinedForFirestore(data as Record<string, unknown>));

  const txUpdateSafe = (
    tx: FirebaseFirestore.Transaction,
    ref: FirebaseFirestore.DocumentReference,
    data: object
  ) => tx.update(ref, stripUndefinedForFirestore(data as Record<string, unknown>));

  const batchSetSafe = (
    batch: FirebaseFirestore.WriteBatch,
    ref: FirebaseFirestore.DocumentReference,
    data: object,
    options?: FirebaseFirestore.SetOptions
  ) =>
    options
      ? batch.set(ref, stripUndefinedForFirestore(data as Record<string, unknown>), options)
      : batch.set(ref, stripUndefinedForFirestore(data as Record<string, unknown>));

  const deleteByQuery = async (
    query: FirebaseFirestore.Query,
    maxBatch: number,
    skipDocIds?: string | Set<string>
  ): Promise<number> => {
    const snap = await query.limit(maxBatch).get();
    if (snap.empty) return 0;
    const batch = db.batch();
    let count = 0;
    for (const doc of snap.docs) {
      if (typeof skipDocIds === 'string' && doc.id === skipDocIds) continue;
      if (skipDocIds instanceof Set && skipDocIds.has(doc.id)) continue;
      batch.delete(doc.ref);
      count += 1;
    }
    if (count > 0) {
      await batch.commit();
    }
    return count;
  };

  const globalDocId = crypto.createHash('sha256').update(GLOBAL_GEMINI_KEY).digest('hex');
  const globalFeedbackDocId = crypto.createHash('sha256').update(GLOBAL_FEEDBACK_KEY).digest('hex');

  const extractUidFromSubjectKey = (subjectKey: string): string | null => {
    if (subjectKey.startsWith('tutor:user:')) {
      const uid = subjectKey.slice('tutor:user:'.length).trim();
      return uid || null;
    }
    if (subjectKey.startsWith('user:')) {
      const uid = subjectKey.slice('user:'.length).trim();
      return uid || null;
    }
    return null;
  };

  const isDeletionDocBlocking = (
    data: Partial<AccountDeletionStatusRecord> | undefined,
    nowMs: number
  ): boolean => {
    if (!data || typeof data.status !== 'string') return false;
    if (data.status === 'in_progress' || data.status === 'failed') {
      // Incomplete and failed deletion states never expire until deletion succeeds,
      // even if legacy expiresAtMs or expiresAtTimestamp fields exist on the document.
      return true;
    }
    if (data.status === 'completed') {
      return typeof data.expiresAtMs !== 'number' || data.expiresAtMs > nowMs;
    }
    return false;
  };

  const assertAccountWritable = async (uid: string, nowMs = Date.now()): Promise<void> => {
    if (!uid) return;
    const delSnap = await db.collection('accountDeletions').doc(uid).get();
    if (!delSnap.exists) return;
    const data = delSnap.data() as Partial<AccountDeletionStatusRecord> | undefined;
    if (isDeletionDocBlocking(data, nowMs)) {
      throw new AccountDeletionBlockedError();
    }
  };

  const assertSubjectWritable = async (subjectKey: string, nowMs = Date.now()): Promise<void> => {
    const uid = extractUidFromSubjectKey(subjectKey);
    if (uid) {
      await assertAccountWritable(uid, nowMs);
    }
  };

  const txAssertAccountWritable = async (
    tx: FirebaseFirestore.Transaction,
    uid: string,
    nowMs = Date.now()
  ): Promise<void> => {
    if (!uid) return;
    const delSnap = await tx.get(db.collection('accountDeletions').doc(uid));
    if (!delSnap.exists) return;
    const data = delSnap.data() as Partial<AccountDeletionStatusRecord> | undefined;
    if (isDeletionDocBlocking(data, nowMs)) {
      throw new AccountDeletionBlockedError();
    }
  };

  const firestoreStore: PersistenceStore = {
    mode: 'firestore-admin',
    async healthCheck() {
      const pingRef = db.collection('systemHealth').doc('ping');
      await pingRef.get();
      if (typeof (pingRef as { set?: unknown }).set === 'function') {
        await pingRef.set(
          {
            ok: true,
            checkedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      }
      return { ok: true, mode: 'firestore-admin' };
    },
    async consumeRateLimit(bucketKey, limit, windowMs) {
      const targetUid = extractUidFromRateLimitBucketKey(bucketKey);
      const ref = db.collection('rateLimits').doc(crypto.createHash('sha256').update(bucketKey).digest('hex'));
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const snap = await tx.get(ref);
        const data = snap.data() as { count?: number; windowStart?: number } | undefined;
        if (!data || !data.windowStart || now - data.windowStart >= windowMs) {
          const expiresAtMs = now + windowMs * 2;
          tx.set(ref, {
            count: 1,
            windowStart: now,
            expiresAtMs,
            expiresAt: new Date(expiresAtMs),
          });
          return {
            allowed: true,
            retryAfterSeconds: Math.ceil(windowMs / 1000),
            remaining: Math.max(0, limit - 1),
          };
        }
        const currentCount = data.count ?? 0;
        if (currentCount >= limit) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((data.windowStart + windowMs - now) / 1000)),
            remaining: 0,
          };
        }
        tx.update(ref, { count: currentCount + 1 });
        return {
          allowed: true,
          retryAfterSeconds: Math.max(1, Math.ceil((data.windowStart + windowMs - now) / 1000)),
          remaining: Math.max(0, limit - (currentCount + 1)),
        };
      });
    },
    async getUsageQuota(subjectKey, nowMs) {
      const { dailyDate, monthlyDate } = getDateKeys(nowMs !== undefined ? new Date(nowMs) : new Date());
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const snap = await db.collection('usageQuotas').doc(docId).get();
      const data = snap.data() as Partial<UsageQuotaRecord> | undefined;
      return {
        subjectKey,
        dailyDate,
        dailyCount: data?.dailyDate === dailyDate ? data.dailyCount ?? 0 : 0,
        dailyFailedCount: data?.dailyDate === dailyDate ? data.dailyFailedCount ?? 0 : 0,
        dailyTokens: data?.dailyDate === dailyDate ? data.dailyTokens ?? 0 : 0,
        reservedDailyTokens: data?.dailyDate === dailyDate ? data.reservedDailyTokens ?? 0 : 0,
        monthlyDate,
        monthlyCount: data?.monthlyDate === monthlyDate ? data.monthlyCount ?? 0 : 0,
        monthlyTokens: data?.monthlyDate === monthlyDate ? data.monthlyTokens ?? 0 : 0,
        reservedMonthlyTokens: data?.monthlyDate === monthlyDate ? data.reservedMonthlyTokens ?? 0 : 0,
        totalTokens: data?.totalTokens ?? 0,
        updatedAt: data?.updatedAt ?? new Date().toISOString(),
      };
    },
    async reserveGenerationQuota(subjectKey, dailyLimit, monthlyLimit, options) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const maxDailyFailed = options?.maxDailyFailed ?? config.maxDailyFailedGenerations;
      const leaseTtlMs = Math.max(
        1_000,
        Math.min(600_000, options?.leaseTtlMs ?? DEFAULT_QUOTA_RESERVATION_LEASE_TTL_MS)
      );
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = options?.nowMs ?? Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const dailyFailed = prev?.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
          prev?.pendingReservations,
          now,
          dailyDate,
          monthlyDate
        );

        if (dailyFailed >= maxDailyFailed) {
          return {
            allowed: false,
            quotaScope: 'failed_cap',
            reason: `Too many failed challenge generation attempts today (${maxDailyFailed}/day). Please try again later.`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
            monthlyLimit,
          };
        }
        if (dailyUsed + activeDailyCount >= dailyLimit) {
          return {
            allowed: false,
            quotaScope: 'daily',
            reason: `Daily challenge limit reached (${dailyLimit}/day).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }
        if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
          return {
            allowed: false,
            quotaScope: 'monthly',
            reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }

        const reservationId = options?.reservationId?.trim() || crypto.randomUUID();
        if (!active[reservationId]) {
          active[reservationId] = {
            dailyDate,
            monthlyDate,
            expiresAtMs: now + leaseTtlMs,
          };
        }
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(
          ref,
          {
            subjectKey,
            dailyDate,
            dailyCount: dailyUsed,
            dailyFailedCount: dailyFailed,
            dailyTokens: prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
            monthlyDate,
            monthlyCount: monthlyUsed,
            monthlyTokens: prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
            pendingReservations: active,
            committedReservationIds: (prev?.committedReservationIds ?? []).slice(-32),
            totalTokens: prev?.totalTokens ?? 0,
            ...(subjectKey === GLOBAL_GEMINI_KEY
              ? {}
              : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
        return {
          allowed: true,
          reservationId,
          dailyUsed: dailyUsed + activeDailyCount + 1,
          dailyLimit,
          monthlyUsed: monthlyUsed + activeMonthlyCount + 1,
          monthlyLimit,
        };
      });
    },
    async commitGenerationQuota(subjectKey, reservationId, nowMs) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = nowMs ?? Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const dailyFailed = prev?.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const committedIds = [...(prev?.committedReservationIds ?? [])];
        if (committedIds.includes(reservationId)) {
          return {
            committed: true,
            alreadyCommitted: true,
            dailyUsed,
            monthlyUsed,
          };
        }
        const { active } = sanitizePendingQuotaReservations(
          prev?.pendingReservations,
          now,
          dailyDate,
          monthlyDate
        );
        delete active[reservationId];
        committedIds.push(reservationId);
        const nextDaily = dailyUsed + 1;
        const nextMonthly = monthlyUsed + 1;
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(
          ref,
          {
            subjectKey,
            dailyDate,
            dailyCount: nextDaily,
            dailyFailedCount: dailyFailed,
            monthlyDate,
            monthlyCount: nextMonthly,
            pendingReservations: active,
            committedReservationIds: committedIds.slice(-32),
            totalTokens: prev?.totalTokens ?? 0,
            ...(subjectKey === GLOBAL_GEMINI_KEY
              ? {}
              : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
        return {
          committed: true,
          alreadyCommitted: false,
          dailyUsed: nextDaily,
          monthlyUsed: nextMonthly,
        };
      });
    },
    async releaseGenerationQuota(subjectKey, reservationId, options = {}) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const countAsFailure = options.countAsFailure === true;
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = options.nowMs ?? Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const prev = snap.data() as Partial<UsageQuotaRecord>;
        if ((prev.committedReservationIds ?? []).includes(reservationId)) {
          return false;
        }
        const hadReservation = Boolean(prev.pendingReservations?.[reservationId]);
        const { active } = sanitizePendingQuotaReservations(
          prev.pendingReservations,
          now,
          dailyDate,
          monthlyDate
        );
        delete active[reservationId];
        const prevFailed = prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(
          ref,
          {
            dailyDate,
            dailyCount: prev.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0,
            dailyFailedCount: hadReservation && countAsFailure ? prevFailed + 1 : prevFailed,
            monthlyDate,
            monthlyCount: prev.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0,
            pendingReservations: active,
            ...(subjectKey === GLOBAL_GEMINI_KEY
              ? {}
              : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
        return hadReservation;
      });
    },
    async checkAndConsumeGenerationQuota(
      subjectKey,
      dailyLimit,
      monthlyLimit,
      maxDailyFailed = config.maxDailyFailedGenerations
    ) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const dailyFailed = prev?.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
          prev?.pendingReservations,
          now,
          dailyDate,
          monthlyDate
        );
        if (dailyFailed >= maxDailyFailed) {
          return {
            allowed: false,
            reason: `Too many failed challenge generation attempts today (${maxDailyFailed}/day). Please try again later.`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
            monthlyLimit,
          };
        }
        if (dailyUsed + activeDailyCount >= dailyLimit) {
          return {
            allowed: false,
            reason: `Daily challenge limit reached (${dailyLimit}/day).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }
        if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
          return {
            allowed: false,
            reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(ref, {
          subjectKey,
          dailyDate,
          dailyCount: dailyUsed + 1,
          dailyFailedCount: dailyFailed,
          dailyTokens: prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
          monthlyDate,
          monthlyCount: monthlyUsed + 1,
          monthlyTokens: prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
          pendingReservations: active,
          committedReservationIds: prev?.committedReservationIds ?? [],
          totalTokens: prev?.totalTokens ?? 0,
          ...(subjectKey === GLOBAL_GEMINI_KEY
            ? {}
            : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
          updatedAt: new Date(now).toISOString(),
        });
        return {
          allowed: true,
          dailyUsed: dailyUsed + 1,
          dailyLimit,
          monthlyUsed: monthlyUsed + 1,
          monthlyLimit,
        };
      });
    },
    async refundGenerationQuota(subjectKey, options = {}) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const countAsFailure = options.countAsFailure !== false;
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const now = Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const prev = snap.data() as Partial<UsageQuotaRecord>;
        const prevFailed = prev.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(
          ref,
          {
            dailyDate,
            dailyCount: prev.dailyDate === dailyDate ? Math.max(0, (prev.dailyCount ?? 0) - 1) : 0,
            dailyFailedCount: countAsFailure ? prevFailed + 1 : prevFailed,
            monthlyDate,
            monthlyCount: prev.monthlyDate === monthlyDate ? Math.max(0, (prev.monthlyCount ?? 0) - 1) : 0,
            ...(subjectKey === GLOBAL_GEMINI_KEY
              ? {}
              : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
      });
    },
    async recordTokenUsage(subjectKey, tokens) {
      if (!Number.isFinite(tokens) || tokens <= 0) return;
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const rounded = Math.round(tokens);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const now = Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(
          ref,
          {
            subjectKey,
            dailyDate,
            dailyCount: prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0,
            dailyFailedCount: prev?.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0,
            dailyTokens: (prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0) + rounded,
            monthlyDate,
            monthlyCount: prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0,
            monthlyTokens: (prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0) + rounded,
            totalTokens: (prev?.totalTokens ?? 0) + rounded,
            ...(subjectKey === GLOBAL_GEMINI_KEY
              ? {}
              : { expiresAt: expiresAtMs, expiresAtTimestamp: new Date(expiresAtMs) }),
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
      });
    },
    async getTutorUsageQuota(subjectKey, nowMs) {
      return firestoreStore.getUsageQuota(buildTutorQuotaKey(subjectKey), nowMs);
    },
    async reserveTutorQuota(subjectKey, dailyLimit, monthlyLimit, options) {
      const res = await firestoreStore.reserveGenerationQuota(
        buildTutorQuotaKey(subjectKey),
        dailyLimit,
        monthlyLimit,
        {
          maxDailyFailed: Number.MAX_SAFE_INTEGER,
          leaseTtlMs: options?.leaseTtlMs ?? 90_000,
          nowMs: options?.nowMs,
          reservationId: options?.reservationId,
        }
      );
      if (!res.allowed) {
        if (res.quotaScope === 'daily') {
          return { ...res, reason: `Daily AI Assistant limit reached (${dailyLimit}/day).` };
        }
        if (res.quotaScope === 'monthly') {
          return { ...res, reason: `Monthly AI Assistant limit reached (${monthlyLimit}/month).` };
        }
      }
      return res;
    },
    async commitTutorQuota(subjectKey, reservationId, nowMs) {
      return firestoreStore.commitGenerationQuota(
        buildTutorQuotaKey(subjectKey),
        reservationId,
        nowMs
      );
    },
    async releaseTutorQuota(subjectKey, reservationId, nowMs) {
      return firestoreStore.releaseGenerationQuota(
        buildTutorQuotaKey(subjectKey),
        reservationId,
        { countAsFailure: false, nowMs }
      );
    },
    async checkAndConsumeTutorQuota(subjectKey, dailyLimit, monthlyLimit) {
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const tutorKey = buildTutorQuotaKey(subjectKey);
      const docId = crypto.createHash('sha256').update(tutorKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        if (targetUid) {
          await txAssertAccountWritable(tx, targetUid, now);
        }
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const { active, activeDailyCount, activeMonthlyCount } = sanitizePendingQuotaReservations(
          prev?.pendingReservations,
          now,
          dailyDate,
          monthlyDate
        );
        if (dailyUsed + activeDailyCount >= dailyLimit) {
          return {
            allowed: false,
            quotaScope: 'daily',
            reason: `Daily AI Assistant limit reached (${dailyLimit}/day).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }
        if (monthlyUsed + activeMonthlyCount >= monthlyLimit) {
          return {
            allowed: false,
            quotaScope: 'monthly',
            reason: `Monthly AI Assistant limit reached (${monthlyLimit}/month).`,
            dailyUsed: dailyUsed + activeDailyCount,
            dailyLimit,
            monthlyUsed: monthlyUsed + activeMonthlyCount,
            monthlyLimit,
          };
        }
        const expiresAtMs = computeQuotaExpiryMs(now, config.quotaRetentionDays);
        tx.set(ref, {
          subjectKey: tutorKey,
          dailyDate,
          dailyCount: dailyUsed + 1,
          dailyFailedCount: 0,
          dailyTokens: prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0,
          monthlyDate,
          monthlyCount: monthlyUsed + 1,
          monthlyTokens: prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0,
          pendingReservations: active,
          committedReservationIds: prev?.committedReservationIds ?? [],
          totalTokens: prev?.totalTokens ?? 0,
          expiresAt: expiresAtMs,
          expiresAtTimestamp: new Date(expiresAtMs),
          updatedAt: new Date(now).toISOString(),
        });
        return {
          allowed: true,
          dailyUsed: dailyUsed + 1,
          dailyLimit,
          monthlyUsed: monthlyUsed + 1,
          monthlyLimit,
        };
      });
    },
    async refundTutorQuota(subjectKey) {
      await firestoreStore.refundGenerationQuota(buildTutorQuotaKey(subjectKey), {
        countAsFailure: false,
      });
    },
    async recordTutorTokenUsage(subjectKey, tokens) {
      await firestoreStore.recordTokenUsage(buildTutorQuotaKey(subjectKey), tokens);
    },
    async reserveGlobalGeminiAttemptBudget(limits, reserveTokens, options) {
      const normalizedReserve = Number.isFinite(reserveTokens)
        ? Math.max(0, Math.round(reserveTokens))
        : 0;
      const reqHeadroom = Math.max(0, Math.round(options?.reserveRequestHeadroom ?? 0));
      const tokenHeadroom = Math.max(0, Math.round(options?.reserveTokenHeadroom ?? 0));
      const ref = db.collection('usageQuotas').doc(globalDocId);
      return db.runTransaction(async (tx) => {
        const now = options?.nowMs ?? Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyRequests = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const monthlyRequests = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const dailyTokens = prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0;
        const monthlyTokens = prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0;
        const reservedDaily = prev?.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
        const reservedMonthly = prev?.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;

        const effectiveDailyReqLimit = Math.max(1, limits.dailyRequestLimit - reqHeadroom);
        const effectiveMonthlyReqLimit = Math.max(1, limits.monthlyRequestLimit - reqHeadroom);
        if (dailyRequests >= (reqHeadroom > 0 ? effectiveDailyReqLimit : limits.dailyRequestLimit)) {
          return {
            allowed: false,
            reason:
              reqHeadroom > 0 && dailyRequests < limits.dailyRequestLimit
                ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
                : 'Application-wide daily AI request ceiling reached. Please try again tomorrow.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }
        if (monthlyRequests >= (reqHeadroom > 0 ? effectiveMonthlyReqLimit : limits.monthlyRequestLimit)) {
          return {
            allowed: false,
            reason:
              reqHeadroom > 0 && monthlyRequests < limits.monthlyRequestLimit
                ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
                : 'Application-wide monthly AI request ceiling reached.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }

        const effectiveDaily = dailyTokens + reservedDaily;
        const effectiveMonthly = monthlyTokens + reservedMonthly;
        const reserveDaily =
          effectiveDaily === 0 && normalizedReserve > limits.dailyTokenLimit
            ? limits.dailyTokenLimit
            : normalizedReserve;
        const reserveMonthly =
          effectiveMonthly === 0 && normalizedReserve > limits.monthlyTokenLimit
            ? limits.monthlyTokenLimit
            : normalizedReserve;

        const effectiveDailyTokenLimit = Math.max(reserveDaily, limits.dailyTokenLimit - tokenHeadroom);
        const effectiveMonthlyTokenLimit = Math.max(reserveMonthly, limits.monthlyTokenLimit - tokenHeadroom);

        if (effectiveDaily + reserveDaily > (tokenHeadroom > 0 ? effectiveDailyTokenLimit : limits.dailyTokenLimit)) {
          return {
            allowed: false,
            reason:
              tokenHeadroom > 0 && effectiveDaily + reserveDaily <= limits.dailyTokenLimit
                ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
                : 'Application-wide daily AI token ceiling reached. Please try again tomorrow.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }
        if (effectiveMonthly + reserveMonthly > (tokenHeadroom > 0 ? effectiveMonthlyTokenLimit : limits.monthlyTokenLimit)) {
          return {
            allowed: false,
            reason:
              tokenHeadroom > 0 && effectiveMonthly + reserveMonthly <= limits.monthlyTokenLimit
                ? 'Shared AI capacity is temporarily reserved for active challenge grading. Please try again shortly.'
                : 'Application-wide monthly AI token ceiling reached.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }

        tx.set(ref, {
          subjectKey: GLOBAL_GEMINI_KEY,
          dailyDate,
          dailyCount: dailyRequests + 1,
          dailyFailedCount: 0,
          dailyTokens,
          reservedDailyTokens: reservedDaily + reserveDaily,
          monthlyDate,
          monthlyCount: monthlyRequests + 1,
          monthlyTokens,
          reservedMonthlyTokens: reservedMonthly + reserveMonthly,
          totalTokens: prev?.totalTokens ?? 0,
          updatedAt: new Date(now).toISOString(),
        });

        return {
          allowed: true,
          reservedDailyTokens: reserveDaily,
          reservedMonthlyTokens: reserveMonthly,
          dailyRequests: dailyRequests + 1,
          monthlyRequests: monthlyRequests + 1,
          dailyTokens,
          monthlyTokens,
        };
      });
    },
    async reconcileGlobalGeminiAttemptBudget({ reservedDailyTokens, reservedMonthlyTokens, chargedTokens }) {
      const releaseDaily = Math.max(0, Math.round(reservedDailyTokens));
      const releaseMonthly = Math.max(0, Math.round(reservedMonthlyTokens));
      const charge = Math.max(0, Math.round(chargedTokens));
      const ref = db.collection('usageQuotas').doc(globalDocId);
      await db.runTransaction(async (tx) => {
        const now = Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const prevDailyReserved = prev?.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
        const prevMonthlyReserved = prev?.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;
        tx.set(
          ref,
          {
            subjectKey: GLOBAL_GEMINI_KEY,
            dailyDate,
            dailyCount: prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0,
            dailyTokens: (prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0) + charge,
            reservedDailyTokens: Math.max(0, prevDailyReserved - releaseDaily),
            monthlyDate,
            monthlyCount: prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0,
            monthlyTokens: (prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0) + charge,
            reservedMonthlyTokens: Math.max(0, prevMonthlyReserved - releaseMonthly),
            totalTokens: (prev?.totalTokens ?? 0) + charge,
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );
      });
    },
    async checkAndConsumeGlobalGeminiQuota(limits) {
      const res = await firestoreStore.reserveGlobalGeminiAttemptBudget(limits, 0);
      return {
        allowed: res.allowed,
        reason: res.reason,
        dailyRequests: res.dailyRequests,
        monthlyRequests: res.monthlyRequests,
        dailyTokens: res.dailyTokens,
        monthlyTokens: res.monthlyTokens,
      };
    },
    async recordGlobalTokenUsage(tokens) {
      await firestoreStore.recordTokenUsage(GLOBAL_GEMINI_KEY, tokens);
    },
    async getGlobalGeminiUsage() {
      const rec = await firestoreStore.getUsageQuota(GLOBAL_GEMINI_KEY);
      return {
        dailyDate: rec.dailyDate,
        dailyRequests: rec.dailyCount,
        monthlyDate: rec.monthlyDate,
        monthlyRequests: rec.monthlyCount,
        dailyTokens: rec.dailyTokens ?? 0,
        monthlyTokens: rec.monthlyTokens ?? 0,
        reservedDailyTokens: rec.reservedDailyTokens ?? 0,
        reservedMonthlyTokens: rec.reservedMonthlyTokens ?? 0,
        totalTokens: rec.totalTokens,
      };
    },
    async reserveGlobalFeedbackQuota(dailyLimit, nowMs) {
      const limit = Number.isFinite(dailyLimit) ? Math.max(0, Math.round(dailyLimit)) : 50;
      const ref = db.collection('usageQuotas').doc(globalFeedbackDocId);
      return db.runTransaction(async (tx) => {
        const now = nowMs ?? Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const { resetAtUtc, retryAfterSeconds } = getNextUtcMidnightInfo(now);
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const currentUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;

        if (currentUsed >= limit) {
          return {
            allowed: false,
            dailyDate,
            used: currentUsed,
            limit,
            remaining: 0,
            resetAtUtc,
            retryAfterSeconds,
          };
        }

        const nextUsed = currentUsed + 1;
        tx.set(ref, {
          subjectKey: GLOBAL_FEEDBACK_KEY,
          dailyDate,
          dailyCount: nextUsed,
          dailyFailedCount: 0,
          monthlyDate,
          monthlyCount: monthlyUsed + 1,
          totalTokens: prev?.totalTokens ?? 0,
          updatedAt: new Date(now).toISOString(),
        });

        return {
          allowed: true,
          dailyDate,
          used: nextUsed,
          limit,
          remaining: Math.max(0, limit - nextUsed),
          resetAtUtc,
          retryAfterSeconds,
        };
      });
    },
    async refundGlobalFeedbackQuota(expectedDailyDate, nowMs) {
      const ref = db.collection('usageQuotas').doc(globalFeedbackDocId);
      return db.runTransaction(async (tx) => {
        const now = nowMs ?? Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        if (!snap.exists) {
          return { refunded: false, dailyDate, used: 0 };
        }
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const currentUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        if (
          prev?.dailyDate !== dailyDate ||
          (expectedDailyDate && expectedDailyDate !== dailyDate) ||
          currentUsed <= 0
        ) {
          return { refunded: false, dailyDate, used: currentUsed };
        }

        const nextUsed = Math.max(0, currentUsed - 1);
        const nextMonthly =
          prev.monthlyDate === monthlyDate ? Math.max(0, (prev.monthlyCount ?? 0) - 1) : 0;
        tx.set(
          ref,
          {
            subjectKey: GLOBAL_FEEDBACK_KEY,
            dailyDate,
            dailyCount: nextUsed,
            monthlyDate,
            monthlyCount: nextMonthly,
            updatedAt: new Date(now).toISOString(),
          },
          { merge: true }
        );

        return { refunded: true, dailyDate, used: nextUsed };
      });
    },
    async getGlobalFeedbackUsage(dailyLimit, nowMs) {
      const limit = Number.isFinite(dailyLimit) ? Math.max(0, Math.round(dailyLimit)) : 50;
      const now = nowMs ?? Date.now();
      const { dailyDate } = getDateKeys(new Date(now));
      const { resetAtUtc } = getNextUtcMidnightInfo(now);
      const snap = await db.collection('usageQuotas').doc(globalFeedbackDocId).get();
      const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
      const used = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
      return {
        dailyDate,
        used,
        limit,
        remaining: Math.max(0, limit - used),
        exhausted: used >= limit,
        resetAtUtc,
      };
    },
    async getEntitlement(uid) {
      const snap = await db.collection('entitlements').doc(uid).get();
      return snap.exists ? (snap.data() as SubscriptionEntitlementRecord) : null;
    },
    async getDynamicStats(subjectKey) {
      const statsDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const snap = await db.collection('dynamicStats').doc(statsDocId).get();
      if (!snap.exists) return emptyDynamicStats();
      const data = snap.data() as Partial<DynamicChallengeStats>;
      const evaluatedSessionsCount = data.evaluatedSessionsCount ?? 0;
      const totalScorePercentSum = data.totalScorePercentSum ?? 0;
      return {
        challengesAttempted: data.challengesAttempted ?? 0,
        challengesSolved: data.challengesSolved ?? 0,
        totalPoints: data.totalPoints ?? 0,
        evaluatedSessionsCount,
        totalScorePercentSum,
        averageScorePercent:
          evaluatedSessionsCount > 0 ? Math.round(totalScorePercentSum / evaluatedSessionsCount) : 0,
        updatedAt: data.updatedAt ?? new Date().toISOString(),
      };
    },
    async createDynamicSession(session) {
      const ref = db.collection('dynamicSessions').doc(session.sessionId);
      const shouldRecordEncounter = !session.isReplay && session.runMode !== 'replay';
      if (session.ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        const subjectKey = `user:${session.ownerId}`;
        const encounterDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
        const encounterRef = db.collection('encounteredDynamicScenarios').doc(encounterDocId);
        const sig = shouldRecordEncounter
          ? sanitizeEncounterSignature(buildSignatureFromServerScenario(session))
          : null;

        await db.runTransaction(async (tx) => {
          await txAssertAccountWritable(tx, session.ownerId);
          const [tombSnap, encSnap] = await Promise.all([
            linkedCid
              ? tx.get(
                  db
                    .collection('deletedDynamicChallenges')
                    .doc(buildUserEntryId(session.ownerId, linkedCid))
                )
              : Promise.resolve(null),
            sig ? tx.get(encounterRef) : Promise.resolve(null),
          ]);
          if (tombSnap && tombSnap.exists) {
            throw new ChallengeDeletedError(linkedCid!);
          }
          txSetSafe(tx, ref, {
            ...session,
            expiresAtTimestamp: new Date(session.expiresAt),
          });
          if (sig && encSnap) {
            const encData = (encSnap.exists ? encSnap.data() : {}) as {
              keys?: unknown;
              signatures?: unknown;
            };
            const existingSigs = Array.isArray(encData.signatures)
              ? encData.signatures
                  .map((item) => sanitizeEncounterSignature(item))
                  .filter((item): item is EncounterScenarioSignature => Boolean(item))
              : [];
            const existingKeys = Array.isArray(encData.keys)
              ? encData.keys.filter((k): k is string => typeof k === 'string')
              : [];
            const mergedSigs = mergeEncounterSignatures(
              existingSigs,
              [sig],
              MAX_ENCOUNTER_HISTORY_ENTRIES
            );
            const keySet = new Set(existingKeys);
            for (const s of mergedSigs) {
              keySet.add(normalizeScenarioKey(s.difficulty, s.titleKey));
            }
            const nextKeys = Array.from(keySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES);
            txSetSafe(
              tx,
              encounterRef,
              {
                keys: nextKeys,
                signatures: mergedSigs,
                updatedAt: new Date().toISOString(),
              },
              { merge: true }
            );
          }
        });
        return;
      }
      await setDocSafe(ref, {
        ...session,
        expiresAtTimestamp: new Date(session.expiresAt),
      });
      if (shouldRecordEncounter) {
        const subjectKey = `${session.ownerType}:${session.ownerId}`;
        await firestoreStore.recordEncounterScenarioSignatures(subjectKey, [
          buildSignatureFromServerScenario(session),
        ]);
      }
    },
    async getRecentSessionTitles(limit = 6) {
      const now = Date.now();
      const snap = await db
        .collection('dynamicSessions')
        .orderBy('createdAt', 'desc')
        .limit(limit * 2)
        .get();
      return snap.docs
        .map((d) => d.data() as Partial<DynamicChallengeSession>)
        .filter(
          (d) =>
            typeof d.expiresAt === 'number' &&
            d.expiresAt > now &&
            typeof d.title === 'string' &&
            hasSelectionGradingTasks(d)
        )
        .map((d) => d.title as string)
        .slice(0, limit);
    },
    async saveValidatedPoolScenario(scenario) {
      if (!hasSelectionGradingTasks(scenario)) {
        return;
      }
      const key = normalizeScenarioKey(scenario.difficulty, scenario.title);
      const docId = crypto.createHash('sha256').update(key).digest('hex');
      try {
        const candidateSig = buildSignatureFromServerScenario(scenario);
        const seedSigs = SEED_FALLBACK_POOL_SCENARIOS.map((s) =>
          buildSignatureFromServerScenario(s)
        );
        if (findDuplicateInHistory(candidateSig, seedSigs).duplicate) {
          return;
        }
        const snap = await db
          .collection('validatedFallbackPool')
          .where('difficulty', '==', scenario.difficulty)
          .limit(300)
          .get();
        const remoteSigs = snap.docs
          .filter((d) => d.id !== docId)
          .map((d) => d.data() as Partial<ValidatedPoolScenario>)
          .filter(
            (item): item is ValidatedPoolScenario =>
              Boolean(item && typeof item.title === 'string' && typeof item.objective === 'string')
          )
          .map((item) => buildSignatureFromServerScenario(item));
        if (findDuplicateInHistory(candidateSig, remoteSigs).duplicate) {
          return;
        }
        await setDocSafe(db.collection('validatedFallbackPool').doc(docId), scenario, { merge: true });
      } catch {
        // Non-fatal: seed fallback pool remains available
      }
    },
    async getValidatedPoolScenarios(difficulty) {
      const merged = new Map<string, ValidatedPoolScenario>();
      for (const seed of SEED_FALLBACK_POOL_SCENARIOS) {
        if ((!difficulty || seed.difficulty === difficulty) && hasSelectionGradingTasks(seed)) {
          merged.set(normalizeScenarioKey(seed.difficulty, seed.title), seed);
        }
      }
      try {
        let query: FirebaseFirestore.Query = db.collection('validatedFallbackPool');
        if (difficulty) {
          query = query.where('difficulty', '==', difficulty);
        }
        const snap = await query.limit(400).get();
        for (const doc of snap.docs) {
          const item = doc.data() as Partial<ValidatedPoolScenario>;
          if (
            item &&
            typeof item.title === 'string' &&
            typeof item.difficulty === 'string' &&
            hasSelectionGradingTasks(item)
          ) {
            merged.set(
              normalizeScenarioKey(item.difficulty as ChallengeDifficulty, item.title),
              item as ValidatedPoolScenario
            );
          }
        }
      } catch {
        // Fall back to curated seed scenarios if Firestore query fails
      }
      return Array.from(merged.values());
    },
    async getCompletedScenarioKeys(subjectKey) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      try {
        const snap = await db.collection('completedDynamicScenarios').doc(docId).get();
        if (!snap.exists) return [];
        const data = snap.data() as { keys?: unknown };
        return Array.isArray(data.keys)
          ? data.keys.filter((k): k is string => typeof k === 'string')
          : [];
      } catch {
        return [];
      }
    },
    async markScenarioCompleted(subjectKey, difficulty, title) {
      await assertSubjectWritable(subjectKey);
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const key = normalizeScenarioKey(difficulty, title);
      const ref = db.collection('completedDynamicScenarios').doc(docId);
      try {
        await db.runTransaction(async (tx) => {
          if (targetUid) {
            await txAssertAccountWritable(tx, targetUid);
          }
          const snap = await tx.get(ref);
          const existing = snap.exists && Array.isArray(snap.data()?.keys)
            ? (snap.data()?.keys as string[])
            : [];
          if (existing.includes(key)) return;
          tx.set(ref, {
            keys: [...existing, key].slice(-200),
            updatedAt: new Date().toISOString(),
          });
        });
      } catch (err) {
        if (err instanceof AccountDeletionBlockedError) throw err;
        // Non-fatal
      }
    },
    async getEncounteredScenarioKeys(subjectKey) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      try {
        const snap = await db.collection('encounteredDynamicScenarios').doc(docId).get();
        if (!snap.exists) return [];
        const data = snap.data() as { keys?: unknown };
        return Array.isArray(data.keys)
          ? data.keys.filter((k): k is string => typeof k === 'string')
          : [];
      } catch {
        return [];
      }
    },
    async markScenarioEncountered(subjectKey, difficulty, title) {
      await assertSubjectWritable(subjectKey);
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const key = normalizeScenarioKey(difficulty, title);
      const ref = db.collection('encounteredDynamicScenarios').doc(docId);
      try {
        await db.runTransaction(async (tx) => {
          if (targetUid) {
            await txAssertAccountWritable(tx, targetUid);
          }
          const snap = await tx.get(ref);
          const existing = snap.exists && Array.isArray(snap.data()?.keys)
            ? (snap.data()?.keys as string[])
            : [];
          if (existing.includes(key)) return;
          tx.set(
            ref,
            {
              keys: [...existing, key].slice(-MAX_ENCOUNTER_HISTORY_ENTRIES),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        });
      } catch (err) {
        if (err instanceof AccountDeletionBlockedError) throw err;
        // Non-fatal
      }
    },
    async getEncounterScenarioSignatures(subjectKey) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const collected: EncounterScenarioSignature[] = [];
      try {
        const [encSnap, compSnap] = await Promise.all([
          db.collection('encounteredDynamicScenarios').doc(docId).get(),
          db.collection('completedDynamicScenarios').doc(docId).get(),
        ]);
        if (encSnap.exists) {
          const data = encSnap.data() as { keys?: unknown; signatures?: unknown };
          if (Array.isArray(data.signatures)) {
            for (const item of data.signatures) {
              const sig = sanitizeEncounterSignature(item);
              if (sig) collected.push(sig);
            }
          }
          if (Array.isArray(data.keys)) {
            for (const k of data.keys) {
              if (typeof k === 'string') {
                const sig = legacyScenarioKeyToSignature(k);
                if (sig) collected.push(sig);
              }
            }
          }
        }
        if (compSnap.exists) {
          const data = compSnap.data() as { keys?: unknown };
          if (Array.isArray(data.keys)) {
            for (const k of data.keys) {
              if (typeof k === 'string') {
                const sig = legacyScenarioKeyToSignature(k);
                if (sig) collected.push(sig);
              }
            }
          }
        }
        if (subjectKey.startsWith('user:')) {
          const uid = subjectKey.slice('user:'.length);
          const savedSnap = await db
            .collection('savedScenarios')
            .where('ownerUid', '==', uid)
            .limit(100)
            .get();
          for (const d of savedSnap.docs) {
            const sc = d.data() as SavedScenarioRecord;
            if (sc && typeof sc.title === 'string' && typeof sc.objective === 'string') {
              collected.push(buildSignatureFromServerScenario(sc));
            }
          }
        }
      } catch {
        // Non-fatal
      }
      return mergeEncounterSignatures([], collected, MAX_ENCOUNTER_HISTORY_ENTRIES);
    },
    async recordEncounterScenarioSignatures(subjectKey, signatures) {
      await assertSubjectWritable(subjectKey);
      const targetUid = extractUidFromSubjectKey(subjectKey);
      const valid = signatures
        .map((s) => sanitizeEncounterSignature(s))
        .filter((s): s is EncounterScenarioSignature => Boolean(s));
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('encounteredDynamicScenarios').doc(docId);
      try {
        let mergedResult: EncounterScenarioSignature[] = valid;
        await db.runTransaction(async (tx) => {
          if (targetUid) {
            await txAssertAccountWritable(tx, targetUid);
          }
          const snap = await tx.get(ref);
          const data = (snap.exists ? snap.data() : {}) as {
            keys?: unknown;
            signatures?: unknown;
          };
          const existingSigs = Array.isArray(data.signatures)
            ? data.signatures
                .map((item) => sanitizeEncounterSignature(item))
                .filter((item): item is EncounterScenarioSignature => Boolean(item))
            : [];
          const existingKeys = Array.isArray(data.keys)
            ? data.keys.filter((k): k is string => typeof k === 'string')
            : [];
          mergedResult = mergeEncounterSignatures(
            existingSigs,
            valid,
            MAX_ENCOUNTER_HISTORY_ENTRIES
          );
          const keySet = new Set(existingKeys);
          for (const s of mergedResult) {
            keySet.add(normalizeScenarioKey(s.difficulty, s.titleKey));
          }
          const nextKeys = Array.from(keySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES);
          const unchanged =
            snap.exists &&
            mergedResult.length === existingSigs.length &&
            nextKeys.length === existingKeys.length &&
            JSON.stringify(mergedResult) === JSON.stringify(existingSigs) &&
            JSON.stringify(nextKeys) === JSON.stringify(existingKeys);
          if (unchanged) {
            return;
          }
          tx.set(
            ref,
            {
              keys: nextKeys,
              signatures: mergedResult,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        });
        return mergedResult;
      } catch (err) {
        if (err instanceof AccountDeletionBlockedError) throw err;
        return valid;
      }
    },
    async revealDynamicHint(sessionId, ownerType, ownerId) {
      if (ownerType === 'user') {
        await assertAccountWritable(ownerId);
      }
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        if (ownerType === 'user') {
          await txAssertAccountWritable(tx, ownerId);
        }
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as DynamicChallengeSession;
        if (session.expiresAt <= Date.now()) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
          return { status: 'forbidden' };
        }
        if (ownerType === 'user') {
          const linkedCid = getSessionLinkedChallengeId(
            session as unknown as Record<string, unknown>
          );
          if (linkedCid) {
            const tombSnap = await tx.get(
              db.collection('deletedDynamicChallenges').doc(buildUserEntryId(ownerId, linkedCid))
            );
            if (tombSnap.exists) {
              tx.delete(ref);
              return { status: 'deleted' };
            }
          }
        }
        if (session.status === 'completed' || session.status === 'grading') {
          return {
            status: 'locked',
            hintsRevealed: session.hintsRevealed,
            revealedHints: session.hints.slice(0, session.hintsRevealed),
            hintPenalty: session.hintsRevealed * 75,
          };
        }
        if (session.hintsRevealed >= 3) {
          return {
            status: 'all_revealed',
            hintsRevealed: 3,
            revealedHints: [...session.hints],
            hintPenalty: 225,
          };
        }
        const nextHints = session.hintsRevealed + 1;
        tx.update(ref, { hintsRevealed: nextHints });
        return {
          status: 'ok',
          hintsRevealed: nextHints,
          revealedHints: session.hints.slice(0, nextHints),
          hintPenalty: nextHints * 75,
        };
      });
    },
    async beginSessionGrading(
      sessionId,
      ownerType,
      ownerId,
      maxRetries,
      lockTtlMs = config.gradingLockTtlMs,
      nowMs = Date.now()
    ) {
      if (ownerType === 'user') {
        await assertAccountWritable(ownerId, nowMs);
      }
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        if (ownerType === 'user') {
          await txAssertAccountWritable(tx, ownerId, nowMs);
        }
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as DynamicChallengeSession;
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
          return { status: 'forbidden' };
        }
        if (ownerType === 'user') {
          const linkedCid = getSessionLinkedChallengeId(
            session as unknown as Record<string, unknown>
          );
          if (linkedCid) {
            const tombSnap = await tx.get(
              db.collection('deletedDynamicChallenges').doc(buildUserEntryId(ownerId, linkedCid))
            );
            if (tombSnap.exists) {
              tx.delete(ref);
              return { status: 'deleted' };
            }
          }
        }
        if (session.status === 'completed' && session.cachedEvaluation) {
          return {
            status: 'already_completed',
            cachedEvaluation: {
              ...session.cachedEvaluation,
              pointsAwarded: 0,
              alreadySubmitted: true,
              canRetry: false,
              completed: true,
              gaveUp: Boolean(session.gaveUp || session.cachedEvaluation.gaveUp),
              solutionBreakdown:
                session.cachedEvaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session),
            },
          };
        }
        let nextRetryCount = session.retryCount ?? 0;
        if (session.status === 'grading') {
          const lockExpiresAt =
            session.gradingLockExpiresAt ??
            (session.gradingStartedAt ? session.gradingStartedAt + lockTtlMs : 0);
          if (lockExpiresAt > nowMs) {
            return { status: 'in_progress' };
          }
          if (nextRetryCount >= maxRetries) {
            tx.update(ref, {
              status: 'failed',
              gradingStartedAt: null,
              gradingLockExpiresAt: null,
              gradingLockId: null,
            });
            return { status: 'retry_exhausted' };
          }
          nextRetryCount += 1;
        } else if (session.status === 'failed' && nextRetryCount >= maxRetries) {
          return { status: 'retry_exhausted' };
        }
        const lockId = crypto.randomUUID();
        tx.update(ref, {
          status: 'grading',
          gradingStartedAt: nowMs,
          gradingLockExpiresAt: nowMs + lockTtlMs,
          gradingLockId: lockId,
          retryCount: nextRetryCount,
        });
        return {
          status: 'acquired',
          lockId,
          session: {
            ...session,
            status: 'grading',
            gradingStartedAt: nowMs,
            gradingLockExpiresAt: nowMs + lockTtlMs,
            gradingLockId: lockId,
            retryCount: nextRetryCount,
          },
        };
      });
    },
    async completeSessionGrading(sessionId, ownerType, ownerId, lockId, evaluation) {
      if (ownerType === 'user') {
        await assertAccountWritable(ownerId);
      }
      const ref = db.collection('dynamicSessions').doc(sessionId);
      const subjectKey = `${ownerType}:${ownerId}`;
      const statsDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const statsRef = db.collection('dynamicStats').doc(statsDocId);
      return db.runTransaction(async (tx) => {
        if (ownerType === 'user') {
          await txAssertAccountWritable(tx, ownerId);
        }
        const [snap, statsSnap] = await Promise.all([tx.get(ref), tx.get(statsRef)]);
        if (!snap.exists) return false;
        const session = snap.data() as DynamicChallengeSession;
        if (
          session.ownerType !== ownerType ||
          session.ownerId !== ownerId ||
          session.status !== 'grading' ||
          session.gradingLockId !== lockId
        ) {
          return false;
        }
        if (ownerType === 'user') {
          const linkedCid = getSessionLinkedChallengeId(
            session as unknown as Record<string, unknown>
          );
          if (linkedCid) {
            const tombSnap = await tx.get(
              db.collection('deletedDynamicChallenges').doc(buildUserEntryId(ownerId, linkedCid))
            );
            if (tombSnap.exists) {
              tx.delete(ref);
              return false;
            }
          }
        }
        const attemptsUsed = 0;
        const maxAttempts = session.maxAttempts ?? 3;
        const attemptsRemaining = 0;
        const isFinal = Boolean(evaluation.correct);
        const isReplay = Boolean(session.isReplay || session.runMode === 'replay');

        if (isReplay) {
          const cachedEvaluation: DynamicEvaluationPayload = {
            ...evaluation,
            pointsAwarded: 0,
            isReplay: true,
            unrankedPractice: true,
            attemptsUsed,
            maxAttempts,
            attemptsRemaining,
            canRetry: !isFinal,
            completed: isFinal,
            gaveUp: false,
            solutionBreakdown: isFinal
              ? evaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session)
              : null,
          };
          txUpdateSafe(tx, ref, {
            status: isFinal ? 'completed' : 'active',
            attemptsUsed,
            maxAttempts,
            gradingStartedAt: null,
            gradingLockExpiresAt: null,
            gradingLockId: null,
            cachedEvaluation,
          });
          return true;
        }

        const prevStats = statsSnap.exists ? (statsSnap.data() as DynamicChallengeStats) : undefined;
        const { nextStats, nextBestScorePercent } = applyDynamicStatsForEvaluation(
          prevStats,
          session,
          evaluation
        );
        const bestPointsAwarded = Math.max(session.bestPointsAwarded ?? 0, evaluation.score);
        const cachedEvaluation: DynamicEvaluationPayload = {
          ...evaluation,
          isReplay: false,
          unrankedPractice: false,
          attemptsUsed,
          maxAttempts,
          attemptsRemaining,
          canRetry: !isFinal,
          completed: isFinal,
          gaveUp: false,
          solutionBreakdown: isFinal
            ? evaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session)
            : null,
        };
        txUpdateSafe(tx, ref, {
          status: isFinal ? 'completed' : 'active',
          attemptsUsed,
          maxAttempts,
          bestPointsAwarded,
          bestScorePercent: nextBestScorePercent,
          statsAttemptRecorded: true,
          statsSolvedRecorded: Boolean(session.statsSolvedRecorded || evaluation.correct),
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          cachedEvaluation,
        });
        txSetSafe(tx, statsRef, nextStats);
        if (isFinal) {
          const completedRef = db.collection('completedDynamicScenarios').doc(statsDocId);
          const key = normalizeScenarioKey(session.difficulty, session.title);
          txSetSafe(
            tx,
            completedRef,
            {
              keys: FieldValue.arrayUnion(key),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        }
        return true;
      });
    },
    async failSessionGrading(sessionId, ownerType, ownerId, lockId, options) {
      if (ownerType === 'user') {
        await assertAccountWritable(ownerId);
      }
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        if (ownerType === 'user') {
          await txAssertAccountWritable(tx, ownerId);
        }
        const snap = await tx.get(ref);
        if (!snap.exists) return false;
        const session = snap.data() as DynamicChallengeSession;
        if (
          session.ownerType !== ownerType ||
          session.ownerId !== ownerId ||
          session.status !== 'grading' ||
          session.gradingLockId !== lockId
        ) {
          return false;
        }
        const countAsRetry = options?.countAsRetry !== false;
        tx.update(ref, {
          status: countAsRetry ? 'failed' : 'active',
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          retryCount: countAsRetry ? (session.retryCount ?? 0) + 1 : (session.retryCount ?? 0),
        });
        return true;
      });
    },
    async giveUpDynamicSession(sessionId, ownerType, ownerId, nowMs = Date.now()) {
      if (ownerType === 'user') {
        await assertAccountWritable(ownerId, nowMs);
      }
      const ref = db.collection('dynamicSessions').doc(sessionId);
      const subjectKey = `${ownerType}:${ownerId}`;
      const statsDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const statsRef = db.collection('dynamicStats').doc(statsDocId);
      return db.runTransaction(async (tx) => {
        if (ownerType === 'user') {
          await txAssertAccountWritable(tx, ownerId, nowMs);
        }
        const [snap, statsSnap] = await Promise.all([tx.get(ref), tx.get(statsRef)]);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as DynamicChallengeSession;
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
          return { status: 'forbidden' };
        }
        if (ownerType === 'user') {
          const linkedCid = getSessionLinkedChallengeId(
            session as unknown as Record<string, unknown>
          );
          if (linkedCid) {
            const tombSnap = await tx.get(
              db.collection('deletedDynamicChallenges').doc(buildUserEntryId(ownerId, linkedCid))
            );
            if (tombSnap.exists) {
              tx.delete(ref);
              return { status: 'deleted' };
            }
          }
        }
        if (session.status === 'grading' && (session.gradingLockExpiresAt ?? 0) > nowMs) {
          return { status: 'in_progress' };
        }
        if (session.status === 'completed' && session.cachedEvaluation) {
          return {
            status: 'ok',
            evaluation: {
              ...session.cachedEvaluation,
              pointsAwarded: 0,
              alreadySubmitted: true,
              canRetry: false,
              completed: true,
              gaveUp: Boolean(session.gaveUp || session.cachedEvaluation.gaveUp),
              solutionBreakdown:
                session.cachedEvaluation.solutionBreakdown ?? buildSessionSolutionBreakdown(session),
            },
          };
        }
        const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
        const evaluation = buildGiveUpEvaluation(session);
        txUpdateSafe(tx, ref, {
          status: 'completed',
          gaveUp: true,
          statsAttemptRecorded: isReplay ? session.statsAttemptRecorded ?? false : true,
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          cachedEvaluation: evaluation,
        });
        if (!isReplay) {
          const prevStats = statsSnap.exists ? (statsSnap.data() as DynamicChallengeStats) : undefined;
          const nextStats = applyDynamicStatsForSolutionView(prevStats, session, nowMs);
          txSetSafe(tx, statsRef, nextStats);
          const completedRef = db.collection('completedDynamicScenarios').doc(statsDocId);
          const key = normalizeScenarioKey(session.difficulty, session.title);
          txSetSafe(
            tx,
            completedRef,
            {
              keys: FieldValue.arrayUnion(key),
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        }
        return { status: 'ok', evaluation };
      });
    },
    async getDynamicSessionById(sessionId, ownerType, ownerId, nowMs = Date.now()) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      const snap = await ref.get();
      if (!snap.exists) return null;
      const session = snap.data() as DynamicChallengeSession;
      if (session.expiresAt <= nowMs) {
        await ref.delete().catch(() => undefined);
        return null;
      }
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return null;
      }
      if (ownerType === 'user') {
        const linkedCid = getSessionLinkedChallengeId(
          session as unknown as Record<string, unknown>
        );
        if (linkedCid) {
          const tombSnap = await db
            .collection('deletedDynamicChallenges')
            .doc(buildUserEntryId(ownerId, linkedCid))
            .get();
          if (tombSnap.exists) {
            await ref.delete().catch(() => undefined);
            return null;
          }
        }
      }
      if (!hasSelectionGradingTasks(session)) {
        return null;
      }
      return session;
    },
    async saveGeneratedChallengeToLibrary({
      uid,
      scenario,
      maxAttempts,
      maxSavedPerUser,
      initialSessionId,
    }) {
      const entryId = buildUserEntryId(uid, scenario.challengeId);
      const [existingSnap, deletedSnap] = await Promise.all([
        db.collection('userSavedChallenges').where('uid', '==', uid).get(),
        db.collection('deletedDynamicChallenges').where('uid', '==', uid).get(),
      ]);
      const deletedSet = new Set<string>(
        deletedSnap.docs
          .map((d) => (d.data() as Partial<DeletedChallengeTombstoneRecord>)?.challengeId)
          .filter((id): id is string => typeof id === 'string')
      );
      const rawEntries = existingSnap.docs.map((d) => d.data() as UserSavedChallengeEntry);
      const candidateEntries = rawEntries.filter(
        (e) =>
          e &&
          e.uid === uid &&
          typeof e.challengeId === 'string' &&
          !deletedSet.has(e.challengeId) &&
          !hasExplicitLegacyDynamicMarker(e)
      );

      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [targetTombSnap, targetScenarioSnap, ...scenarioSnaps] = await Promise.all([
          tx.get(db.collection('deletedDynamicChallenges').doc(entryId)),
          tx.get(db.collection('savedScenarios').doc(scenario.challengeId)),
          ...candidateEntries.map((e) => tx.get(db.collection('savedScenarios').doc(e.challengeId))),
        ]);
        const validEntries: UserSavedChallengeEntry[] = [];
        for (let i = 0; i < candidateEntries.length; i += 1) {
          const scSnap = scenarioSnaps[i];
          if (!scSnap || !scSnap.exists) continue;
          const sc = scSnap.data() as SavedScenarioRecord;
          if (sc && sc.ownerUid === uid && hasSelectionGradingTasks(sc)) {
            validEntries.push(candidateEntries[i]);
          }
        }
        if (targetTombSnap.exists || deletedSet.has(scenario.challengeId)) {
          return {
            saved: false,
            deleted: true,
            count: validEntries.length,
            limit: maxSavedPerUser,
          };
        }
        if (
          !hasSelectionGradingTasks(scenario) ||
          (targetScenarioSnap.exists &&
            (targetScenarioSnap.data() as Partial<SavedScenarioRecord> | undefined)?.ownerUid &&
            (targetScenarioSnap.data() as Partial<SavedScenarioRecord>).ownerUid !== uid)
        ) {
          return {
            saved: false,
            count: validEntries.length,
            limit: maxSavedPerUser,
          };
        }
        const alreadyExists = validEntries.some((e) => e.entryId === entryId);
        if (!alreadyExists && validEntries.length >= maxSavedPerUser) {
          return {
            saved: false,
            libraryFull: true,
            count: validEntries.length,
            limit: maxSavedPerUser,
          };
        }
        const nowIso = new Date().toISOString();
        const entry: UserSavedChallengeEntry = {
          entryId,
          challengeId: scenario.challengeId,
          uid,
          incidentId: scenario.incidentId,
          title: scenario.title,
          domain: scenario.domain,
          difficulty: scenario.difficulty,
          severity: scenario.severity,
          environment: scenario.environment,
          maxScore: scenario.maxScore,
          source: scenario.source,
          version: scenario.version,
          generatedAt: scenario.generatedAt,
          status: 'unfinished',
          solved: false,
          gaveUp: false,
          solutionUnlocked: false,
          bestScore: 0,
          bestScorePercent: 0,
          attemptsCount: 0,
          maxAttempts,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: nowIso,
          completedAt: null,
          activeSessionId: initialSessionId,
          draftState: null,
          latestEvaluation: null,
          lastSubmittedAnswer: null,
        };
        txSetSafe(tx, db.collection('savedScenarios').doc(scenario.challengeId), scenario);
        txSetSafe(tx, db.collection('userSavedChallenges').doc(entryId), entry);
        return {
          saved: true,
          count: alreadyExists ? validEntries.length : validEntries.length + 1,
          limit: maxSavedPerUser,
          entry,
        };
      });
    },
    async isSavedChallengeDeleted(uid, challengeId) {
      const tombSnap = await db
        .collection('deletedDynamicChallenges')
        .doc(buildUserEntryId(uid, challengeId))
        .get();
      return tombSnap.exists;
    },
    async getDeletedChallengeIds(uid) {
      const snap = await db.collection('deletedDynamicChallenges').where('uid', '==', uid).get();
      return snap.docs
        .map((d) => (d.data() as Partial<DeletedChallengeTombstoneRecord>)?.challengeId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0);
    },
    async listUserSavedChallenges(uid, query, limitCap) {
      const [snap, deletedSnap] = await Promise.all([
        db.collection('userSavedChallenges').where('uid', '==', uid).get(),
        db.collection('deletedDynamicChallenges').where('uid', '==', uid).get(),
      ]);
      const deletedSet = new Set<string>(
        deletedSnap.docs
          .map((d) => (d.data() as Partial<DeletedChallengeTombstoneRecord>)?.challengeId)
          .filter((id): id is string => typeof id === 'string')
      );
      const rawEntries = snap.docs
        .map((d) => d.data() as UserSavedChallengeEntry)
        .filter(
          (e) =>
            e &&
            e.uid === uid &&
            typeof e.challengeId === 'string' &&
            !deletedSet.has(e.challengeId) &&
            !hasExplicitLegacyDynamicMarker(e)
        );
      const entries: UserSavedChallengeEntry[] = [];
      if (rawEntries.length > 0) {
        const scenarioSnaps = await Promise.all(
          rawEntries.map((e) => db.collection('savedScenarios').doc(e.challengeId).get())
        );
        for (let i = 0; i < rawEntries.length; i += 1) {
          const scSnap = scenarioSnaps[i];
          if (!scSnap.exists) continue;
          const sc = scSnap.data() as SavedScenarioRecord;
          if (sc && sc.ownerUid === uid && hasSelectionGradingTasks(sc)) {
            entries.push(rawEntries[i]);
          }
        }
      }
      return filterAndPaginateSavedChallenges(entries, query, limitCap);
    },
    async getSavedChallengeForOwner(uid, challengeId) {
      const entryId = buildUserEntryId(uid, challengeId);
      const [tombSnap, scenarioSnap, entrySnap] = await Promise.all([
        db.collection('deletedDynamicChallenges').doc(entryId).get(),
        db.collection('savedScenarios').doc(challengeId).get(),
        db.collection('userSavedChallenges').doc(entryId).get(),
      ]);
      if (tombSnap.exists) {
        return { status: 'deleted' };
      }
      if (!scenarioSnap.exists) {
        return { status: 'not_found' };
      }
      const scenario = scenarioSnap.data() as SavedScenarioRecord;
      if (!hasSelectionGradingTasks(scenario)) {
        return { status: 'not_found' };
      }
      if (scenario.ownerUid !== uid) {
        return { status: 'forbidden' };
      }
      if (!entrySnap.exists) {
        return { status: 'not_found' };
      }
      const entry = entrySnap.data() as UserSavedChallengeEntry;
      if (hasExplicitLegacyDynamicMarker(entry)) {
        return { status: 'not_found' };
      }
      const attemptsSnap = await db
        .collection('dynamicChallengeAttempts')
        .where('uid', '==', uid)
        .where('challengeId', '==', challengeId)
        .get();
      const attempts = attemptsSnap.docs
        .map((d) => d.data() as SavedChallengeAttemptRecord)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
      return {
        status: 'ok',
        scenario,
        entry: entrySnap.data() as UserSavedChallengeEntry,
        attempts,
      };
    },
    async saveChallengeDraft(uid, challengeId, draft, options) {
      await assertAccountWritable(uid);
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);

      return db.runTransaction<SaveChallengeDraftResult>(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [tombSnap, scenarioSnap, entrySnap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (tombSnap.exists) return { status: 'deleted' };
        if (!scenarioSnap.exists) return { status: 'not_found' };
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (!hasSelectionGradingTasks(scenario)) return { status: 'not_found' };
        if (scenario.ownerUid !== uid) return { status: 'forbidden' };
        if (!entrySnap.exists) return { status: 'not_found' };
        const existingEntry = entrySnap.data() as UserSavedChallengeEntry;
        if (hasExplicitLegacyDynamicMarker(existingEntry)) return { status: 'not_found' };

        const nowIso = new Date().toISOString();
        const incomingTs = draft.updatedAt ? Date.parse(draft.updatedAt) : NaN;
        const targetExisting = resolveEffectiveDynamicDraft(existingEntry);
        const existingRev = getDraftRevision(targetExisting);
        const rawExpectedRev =
          options?.expectedRevision !== undefined ? options.expectedRevision : draft.revision;
        const hasExpectedRev =
          typeof rawExpectedRev === 'number' &&
          Number.isInteger(rawExpectedRev) &&
          rawExpectedRev >= 0;
        const existingTs = targetExisting?.updatedAt ? Date.parse(targetExisting.updatedAt) : NaN;

        if (hasExpectedRev && rawExpectedRev < existingRev) {
          return {
            status: 'conflict',
            revision: existingRev,
            updatedAt: targetExisting?.updatedAt,
            existingDraft: targetExisting ? structuredClone(targetExisting) : null,
          };
        }
        if (
          !hasExpectedRev &&
          Number.isFinite(existingTs) &&
          Number.isFinite(incomingTs) &&
          existingTs > incomingTs
        ) {
          return {
            status: 'conflict',
            revision: existingRev,
            updatedAt: targetExisting?.updatedAt,
            existingDraft: targetExisting ? structuredClone(targetExisting) : null,
          };
        }

        const nextRevision = Math.max(existingRev, hasExpectedRev ? rawExpectedRev : 0) + 1;
        const effectiveUpdatedAt = Number.isFinite(incomingTs)
          ? new Date(incomingTs).toISOString()
          : nowIso;
        tx.update(entryRef, {
          draftState: { ...draft, revision: nextRevision, updatedAt: effectiveUpdatedAt },
          replayDraftState: null,
          lastPlayedAt:
            !existingEntry.lastPlayedAt || nowIso > existingEntry.lastPlayedAt
              ? nowIso
              : existingEntry.lastPlayedAt,
        });
        return { status: 'ok', revision: nextRevision, updatedAt: effectiveUpdatedAt };
      });
    },
    async setChallengeFavorite(uid, challengeId, favorite) {
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [tombSnap, scenarioSnap, entrySnap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (tombSnap.exists) return { status: 'deleted' };
        if (!scenarioSnap.exists) return { status: 'not_found' };
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (!hasSelectionGradingTasks(scenario)) return { status: 'not_found' };
        if (scenario.ownerUid !== uid) return { status: 'forbidden' };
        if (!entrySnap.exists) return { status: 'not_found' };
        const entry = entrySnap.data() as UserSavedChallengeEntry;
        if (hasExplicitLegacyDynamicMarker(entry)) return { status: 'not_found' };
        tx.update(entryRef, { favorite });
        return { status: 'ok', entry: { ...entry, favorite } };
      });
    },
    async deleteSavedChallenge(uid, challengeId) {
      await assertAccountWritable(uid);
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);

      const [tombSnap, scenarioSnap, entrySnap, attemptsSnap, sessionsSnap] = await Promise.all([
        tombRef.get(),
        scenarioRef.get(),
        entryRef.get(),
        db
          .collection('dynamicChallengeAttempts')
          .where('uid', '==', uid)
          .where('challengeId', '==', challengeId)
          .get(),
        db.collection('dynamicSessions').where('challengeId', '==', challengeId).get(),
      ]);

      let preservedSig: EncounterScenarioSignature | null = null;
      if (scenarioSnap.exists) {
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (scenario.ownerUid !== uid) return 'forbidden';
        preservedSig = buildSignatureFromServerScenario(scenario);
      } else if (entrySnap.exists) {
        const entry = entrySnap.data() as UserSavedChallengeEntry;
        if (entry.uid !== uid) return 'forbidden';
        const legacy = legacyScenarioKeyToSignature(
          normalizeScenarioKey(entry.difficulty, entry.title)
        );
        if (legacy) {
          preservedSig = {
            ...legacy,
            id: entry.challengeId,
            domain: entry.domain || legacy.domain,
            seenAt: entry.generatedAt || legacy.seenAt,
          };
        }
      }

      const ownedSessionRefs: FirebaseFirestore.DocumentReference[] = [];
      for (const doc of sessionsSnap.docs) {
        const sess = doc.data() as Partial<DynamicChallengeSession>;
        if (sess.ownerType === 'user' && sess.ownerId === uid) {
          ownedSessionRefs.push(doc.ref);
        }
      }

      // Check for linked client Firestore savedChallenges doc AND AI Assistant tutor threads & messages
      const clientSavedDeleteRefs: FirebaseFirestore.DocumentReference[] = [];
      const tutorDeleteRefs: FirebaseFirestore.DocumentReference[] = [];
      const userDocRef = db.collection('users').doc(uid) as FirebaseFirestore.DocumentReference & {
        collection?: (name: string) => FirebaseFirestore.CollectionReference;
      };
      if (typeof userDocRef.collection === 'function') {
        const clientSavedRef = userDocRef.collection('savedChallenges').doc(challengeId);
        const clientSavedSnap = await clientSavedRef.get();
        if (clientSavedSnap.exists) {
          const clientData = clientSavedSnap.data() as Record<string, unknown> | undefined;
          if (!clientData?.uid || clientData.uid === uid) {
            clientSavedDeleteRefs.push(clientSavedRef);
            if (!preservedSig && typeof clientData?.title === 'string' && typeof clientData?.difficulty === 'string') {
              const legacy = legacyScenarioKeyToSignature(
                normalizeScenarioKey(clientData.difficulty as ChallengeDifficulty, clientData.title)
              );
              if (legacy) {
                preservedSig = {
                  ...legacy,
                  id: challengeId,
                  domain: typeof clientData.domain === 'string' ? clientData.domain : legacy.domain,
                  seenAt: typeof clientData.generatedAt === 'string' ? clientData.generatedAt : legacy.seenAt,
                };
              }
            }
          }
        }
        const clientActivityRef = userDocRef.collection('dynamicActivity').doc(challengeId);
        const clientActivitySnap = await clientActivityRef.get();
        if (clientActivitySnap.exists) {
          const actData = clientActivitySnap.data() as Record<string, unknown> | undefined;
          if (!actData?.uid || actData.uid === uid) {
            clientSavedDeleteRefs.push(clientActivityRef);
          }
        }
        const threadDocId = toFirestoreThreadDocId(`dynamic:${challengeId}`);
        const threadRef = userDocRef.collection('tutorThreads').doc(threadDocId) as FirebaseFirestore.DocumentReference & {
          collection?: (name: string) => FirebaseFirestore.CollectionReference;
        };
        const threadSnap = await threadRef.get();
        if (threadSnap.exists) {
          if (typeof threadRef.collection === 'function') {
            const msgSnap = await threadRef.collection('messages').get();
            for (const msgDoc of msgSnap.docs) {
              tutorDeleteRefs.push(msgDoc.ref);
            }
          }
          tutorDeleteRefs.push(threadRef);
        }
      }

      // Phase 1, 1b & 2: Transactionally fence tombstone persistence and encounter signature update
      // against concurrent account deletion so deleting a challenge cannot recreate tombstones or
      // private subcollection docs once account deletion has started.
      const nowIso = new Date().toISOString();
      const existingTomb = tombSnap.exists
        ? (tombSnap.data() as Partial<DeletedChallengeTombstoneRecord>)
        : null;
      const tombstoneRecord: DeletedChallengeTombstoneRecord = {
        uid,
        challengeId,
        deletedAt:
          typeof existingTomb?.deletedAt === 'string' && existingTomb.deletedAt
            ? existingTomb.deletedAt
            : nowIso,
        cleanupComplete: false,
        updatedAt: nowIso,
      };
      const clientTombstoneRef =
        typeof userDocRef.collection === 'function'
          ? userDocRef.collection('private').doc('deletedChallenges')
          : null;
      const validPreservedSig = preservedSig ? sanitizeEncounterSignature(preservedSig) : null;
      const encounterDocId = crypto.createHash('sha256').update(`user:${uid}`).digest('hex');
      const encounterRef = db.collection('encounteredDynamicScenarios').doc(encounterDocId);

      const ownershipOk = await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [freshScenarioSnap, freshEntrySnap, clientTombSnap, encSnap] = await Promise.all([
          tx.get(scenarioRef),
          tx.get(entryRef),
          clientTombstoneRef ? tx.get(clientTombstoneRef) : Promise.resolve(null),
          validPreservedSig ? tx.get(encounterRef) : Promise.resolve(null),
        ]);
        if (freshScenarioSnap.exists) {
          const sc = freshScenarioSnap.data() as SavedScenarioRecord;
          if (sc.ownerUid !== uid) return false;
        } else if (freshEntrySnap.exists) {
          const en = freshEntrySnap.data() as UserSavedChallengeEntry;
          if (en.uid !== uid) return false;
        }

        txSetSafe(tx, tombRef, tombstoneRecord);

        if (clientTombstoneRef && clientTombSnap) {
          const nowDate = new Date();
          const existingIds: string[] = [];
          if (clientTombSnap.exists) {
            const raw = (clientTombSnap.data() as { deletedIds?: unknown } | undefined)?.deletedIds;
            if (Array.isArray(raw)) {
              for (const item of raw) {
                if (typeof item === 'string' && item.trim().length > 0 && item.length <= 64) {
                  existingIds.push(item.trim());
                }
              }
            }
          }
          const updatedDeletedIds = Array.from(new Set([...existingIds, challengeId])).slice(-250);
          if (!clientTombSnap.exists) {
            tx.set(clientTombstoneRef, {
              uid,
              deletedIds: updatedDeletedIds,
              createdAt: nowDate,
              updatedAt: nowDate,
            });
          } else {
            const existingData = clientTombSnap.data() as { uid?: unknown; createdAt?: unknown } | undefined;
            if (existingData?.uid === uid && existingData?.createdAt !== undefined) {
              tx.update(clientTombstoneRef, {
                deletedIds: updatedDeletedIds,
                updatedAt: nowDate,
              });
            } else {
              tx.set(clientTombstoneRef, {
                uid,
                deletedIds: updatedDeletedIds,
                createdAt: nowDate,
                updatedAt: nowDate,
              });
            }
          }
        }

        if (validPreservedSig && encSnap) {
          const encData = (encSnap.exists ? encSnap.data() : {}) as {
            keys?: unknown;
            signatures?: unknown;
          };
          const existingSigs = Array.isArray(encData.signatures)
            ? encData.signatures
                .map((item) => sanitizeEncounterSignature(item))
                .filter((item): item is EncounterScenarioSignature => Boolean(item))
            : [];
          const existingKeys = Array.isArray(encData.keys)
            ? encData.keys.filter((k): k is string => typeof k === 'string')
            : [];
          const mergedSigs = mergeEncounterSignatures(
            existingSigs,
            [validPreservedSig],
            MAX_ENCOUNTER_HISTORY_ENTRIES
          );
          const keySet = new Set(existingKeys);
          for (const s of mergedSigs) {
            keySet.add(normalizeScenarioKey(s.difficulty, s.titleKey));
          }
          const nextKeys = Array.from(keySet).slice(-MAX_ENCOUNTER_HISTORY_ENTRIES);
          txSetSafe(
            tx,
            encounterRef,
            {
              keys: nextKeys,
              signatures: mergedSigs,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          );
        }
        return true;
      });

      if (!ownershipOk) return 'forbidden';

      // Phase 3: Delete entry, scenario, attempts, linked sessions, client saved doc, and tutor threads/messages in safe <=400 batches
      const deleteRefs: FirebaseFirestore.DocumentReference[] = [];
      if (entrySnap.exists) deleteRefs.push(entryRef);
      if (scenarioSnap.exists) deleteRefs.push(scenarioRef);
      for (const doc of attemptsSnap.docs) {
        deleteRefs.push(doc.ref);
      }
      for (const ref of ownedSessionRefs) {
        deleteRefs.push(ref);
      }
      for (const ref of clientSavedDeleteRefs) {
        deleteRefs.push(ref);
      }
      for (const ref of tutorDeleteRefs) {
        deleteRefs.push(ref);
      }
      const CHUNK_SIZE = 400;
      for (let i = 0; i < deleteRefs.length; i += CHUNK_SIZE) {
        const batch = db.batch();
        for (const ref of deleteRefs.slice(i, i + CHUNK_SIZE)) {
          batch.delete(ref);
        }
        await batch.commit();
      }

      // Phase 4: Mark tombstone cleanup complete inside a transaction fenced against account deletion
      await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const curTomb = await tx.get(tombRef);
        if (curTomb.exists) {
          txSetSafe(tx, tombRef, {
            ...tombstoneRecord,
            cleanupComplete: true,
            updatedAt: new Date().toISOString(),
          });
        }
      });
      return 'ok';
    },
    async recordSavedChallengeHintReveal(uid, challengeId, hintsRevealed) {
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [txTomb, scenarioSnap, snap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (txTomb.exists || !scenarioSnap.exists || !snap.exists) return;
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
        const entry = snap.data() as UserSavedChallengeEntry;
        if (entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
        tx.update(entryRef, {
          hintsRevealed: Math.max(entry.hintsRevealed ?? 0, hintsRevealed),
          lastPlayedAt: new Date().toISOString(),
        });
      });
    },
    async recordSavedChallengeAttempt(params) {
      const entryId = buildUserEntryId(params.uid, params.challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(params.challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      const attemptId = crypto.randomUUID();
      const attemptRef = db.collection('dynamicChallengeAttempts').doc(attemptId);
      const nowIso = new Date().toISOString();
      await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, params.uid);
        const [txTomb, scenarioSnap, snap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (txTomb.exists || !scenarioSnap.exists || !snap.exists) return;
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (scenario.ownerUid !== params.uid || !hasSelectionGradingTasks(scenario)) return;
        const entry = snap.data() as UserSavedChallengeEntry;
        if (entry.uid !== params.uid || hasExplicitLegacyDynamicMarker(entry)) return;

        const attemptRecord: SavedChallengeAttemptRecord = {
          attemptId,
          challengeId: params.challengeId,
          sessionId: params.sessionId,
          uid: params.uid,
          runMode: params.runMode,
          attemptNumber: params.attemptNumber,
          submittedAnswer: params.submittedAnswer,
          evaluation: { ...params.evaluation },
          createdAt: nowIso,
        };
        txSetSafe(tx, attemptRef, attemptRecord);

        const updates: Partial<UserSavedChallengeEntry> = {
          lastPlayedAt: nowIso,
        };

        if (!params.gaveUp) {
          const evalScore =
            typeof params.evaluation.score === 'number' && Number.isFinite(params.evaluation.score)
              ? Math.max(0, Math.round(params.evaluation.score))
              : 0;
          const scorePercent =
            typeof params.evaluation.scorePercent === 'number' && Number.isFinite(params.evaluation.scorePercent)
              ? Math.min(100, Math.max(0, Math.round(params.evaluation.scorePercent)))
              : evalScore > 0 && entry.maxScore > 0
              ? Math.min(100, Math.max(0, Math.round((evalScore / entry.maxScore) * 100)))
              : params.evaluation.correct
              ? 100
              : 0;
          if (params.runMode === 'primary') {
            updates.bestScore = Math.max(entry.bestScore ?? 0, evalScore);
          }
          updates.bestScorePercent = Math.max(entry.bestScorePercent ?? 0, scorePercent);
        }

        if (params.runMode === 'primary') {
          if (!params.gaveUp) {
            updates.lastSubmittedAnswer = params.submittedAnswer;
          }
          updates.latestEvaluation = { ...params.evaluation };
          if (params.evaluation.correct) {
            updates.solved = true;
          }
          if (params.gaveUp) {
            updates.gaveUp = true;
          }
          if (params.isFinal || params.gaveUp) {
            updates.status = 'completed';
            updates.solutionUnlocked = true;
            updates.completedAt = entry.completedAt ?? nowIso;
          }
        }
        txUpdateSafe(tx, entryRef, updates);
      });
    },
    async recordSavedChallengeReplayStart(uid, challengeId, sessionId, options) {
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const [txTomb, scenarioSnap, snap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (txTomb.exists || !scenarioSnap.exists || !snap.exists) return;
        const scenario = scenarioSnap.data() as SavedScenarioRecord;
        if (scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
        const entry = snap.data() as UserSavedChallengeEntry;
        if (entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
        const nowIso = new Date().toISOString();
        const updates: Record<string, unknown> = {
          activeSessionId: sessionId,
          lastPlayedAt: nowIso,
        };
        if (!options?.preserveDraft) {
          updates.replayCount = (entry.replayCount ?? 0) + 1;
        }
        // Preserve any existing draftState untouched until the user explicitly saves or submits.
        tx.update(entryRef, updates);
      });
    },
    async recordSavedChallengeSessionLink(uid, challengeId, sessionId) {
      const entryId = buildUserEntryId(uid, challengeId);
      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      await db
        .runTransaction(async (tx) => {
          await txAssertAccountWritable(tx, uid);
          const [tombSnap, scenarioSnap, entrySnap] = await Promise.all([
            tx.get(tombRef),
            tx.get(scenarioRef),
            tx.get(entryRef),
          ]);
          if (tombSnap.exists || !scenarioSnap.exists || !entrySnap.exists) return;
          const scenario = scenarioSnap.data() as SavedScenarioRecord;
          if (scenario.ownerUid !== uid || !hasSelectionGradingTasks(scenario)) return;
          const entry = entrySnap.data() as UserSavedChallengeEntry;
          if (entry.uid !== uid || hasExplicitLegacyDynamicMarker(entry)) return;
          tx.update(entryRef, {
            activeSessionId: sessionId,
            lastPlayedAt: new Date().toISOString(),
          });
        })
        .catch((err) => {
          if (err instanceof AccountDeletionBlockedError) throw err;
        });
    },
    async upsertRehydratedSavedChallenge(params) {
      await assertAccountWritable(params.uid);
      const entryId = buildUserEntryId(params.uid, params.scenario.challengeId);
      if (
        params.scenario.ownerUid !== params.uid ||
        params.entry.uid !== params.uid ||
        !hasSelectionGradingTasks(params.scenario)
      ) {
        return {
          status: 'forbidden',
          scenario: params.scenario,
          entry: { ...params.entry, entryId },
          attempts: [],
        };
      }

      const tombRef = db.collection('deletedDynamicChallenges').doc(entryId);
      const scenarioRef = db.collection('savedScenarios').doc(params.scenario.challengeId);
      const entryRef = db.collection('userSavedChallenges').doc(entryId);
      const storedAttempts = (params.attempts ?? [])
        .map((a) => ({ ...a, uid: params.uid, challengeId: params.scenario.challengeId }))
        .slice(-50);

      const txOutcome = await db.runTransaction<{
        status: 'ok' | 'forbidden' | 'deleted';
        scenario: SavedScenarioRecord;
        entry: UserSavedChallengeEntry;
        createdFresh: boolean;
      }>(async (tx) => {
        await txAssertAccountWritable(tx, params.uid);
        const [tombSnap, scenarioSnap, entrySnap] = await Promise.all([
          tx.get(tombRef),
          tx.get(scenarioRef),
          tx.get(entryRef),
        ]);
        if (tombSnap.exists) {
          return {
            status: 'deleted',
            scenario: params.scenario,
            entry: { ...params.entry, entryId },
            createdFresh: false,
          };
        }
        const existingScenario = scenarioSnap.exists
          ? (scenarioSnap.data() as SavedScenarioRecord)
          : null;
        if (existingScenario && existingScenario.ownerUid !== params.uid) {
          return {
            status: 'forbidden',
            scenario: params.scenario,
            entry: { ...params.entry, entryId },
            createdFresh: false,
          };
        }
        const existingEntry = entrySnap.exists
          ? (entrySnap.data() as UserSavedChallengeEntry)
          : null;
        if (existingEntry && existingEntry.uid !== params.uid) {
          return {
            status: 'forbidden',
            scenario: params.scenario,
            entry: { ...params.entry, entryId },
            createdFresh: false,
          };
        }

        if (existingScenario && existingEntry && !hasExplicitLegacyDynamicMarker(existingEntry)) {
          const verifiedCompleted =
            params.entry.status === 'completed' && Boolean(params.entry.solutionUnlocked);
          const nextBestScore = Math.max(existingEntry.bestScore ?? 0, params.entry.bestScore ?? 0);
          const nextBestScorePercent = Math.max(
            existingEntry.bestScorePercent ?? 0,
            params.entry.bestScorePercent ?? 0
          );
          const incomingDraft = resolveEffectiveDynamicDraft(params.entry);
          const existingDraft = resolveEffectiveDynamicDraft(existingEntry);
          const incomingDraftRev = getDraftRevision(incomingDraft);
          const existingDraftRev = getDraftRevision(existingDraft);
          const incomingDraftTs = Date.parse(incomingDraft?.updatedAt ?? '');
          const existingDraftTs = Date.parse(existingDraft?.updatedAt ?? '');
          const useIncomingDraft =
            Boolean(incomingDraft) &&
            (!existingDraft ||
              incomingDraftRev > existingDraftRev ||
              (incomingDraftRev === existingDraftRev &&
                Number.isFinite(incomingDraftTs) &&
                (!Number.isFinite(existingDraftTs) || incomingDraftTs > existingDraftTs)));
          const nextStatus = verifiedCompleted ? 'completed' : existingEntry.status;
          const nextSolved = existingEntry.solved || (verifiedCompleted && params.entry.solved);
          const nextGaveUp = existingEntry.gaveUp || (verifiedCompleted && params.entry.gaveUp);
          const nextUnlocked =
            existingEntry.solutionUnlocked || (verifiedCompleted && params.entry.solutionUnlocked);
          const scoreChanged =
            nextBestScore > (existingEntry.bestScore ?? 0) ||
            nextBestScorePercent > (existingEntry.bestScorePercent ?? 0);
          const completionChanged =
            nextStatus !== existingEntry.status ||
            nextSolved !== existingEntry.solved ||
            nextGaveUp !== existingEntry.gaveUp ||
            nextUnlocked !== existingEntry.solutionUnlocked;

          if (scoreChanged || useIncomingDraft || completionChanged) {
            const patch: Partial<UserSavedChallengeEntry> = {
              ...(scoreChanged
                ? { bestScore: nextBestScore, bestScorePercent: nextBestScorePercent }
                : {}),
              ...(completionChanged
                ? {
                    status: nextStatus,
                    solved: nextSolved,
                    gaveUp: nextGaveUp,
                    solutionUnlocked: nextUnlocked,
                    completedAt: existingEntry.completedAt ?? params.entry.completedAt ?? null,
                  }
                : {}),
              ...(useIncomingDraft ? { draftState: incomingDraft, replayDraftState: null } : {}),
            };
            txUpdateSafe(tx, entryRef, patch);
            return {
              status: 'ok',
              scenario: existingScenario,
              entry: {
                ...existingEntry,
                ...patch,
                ...(useIncomingDraft ? { draftState: incomingDraft } : {}),
              },
              createdFresh: false,
            };
          }
          return {
            status: 'ok',
            scenario: existingScenario,
            entry: existingEntry,
            createdFresh: false,
          };
        }

        const storedEntry: UserSavedChallengeEntry = {
          ...params.entry,
          entryId,
          uid: params.uid,
          challengeId: params.scenario.challengeId,
        };
        txSetSafe(tx, scenarioRef, params.scenario);
        txSetSafe(tx, entryRef, storedEntry);
        for (const att of storedAttempts) {
          txSetSafe(tx, db.collection('dynamicChallengeAttempts').doc(att.attemptId), att);
        }
        return {
          status: 'ok',
          scenario: params.scenario,
          entry: storedEntry,
          createdFresh: true,
        };
      });

      if (txOutcome.status !== 'ok') {
        return {
          status: txOutcome.status,
          scenario: txOutcome.scenario,
          entry: txOutcome.entry,
          attempts: [],
        };
      }

      if (txOutcome.createdFresh) {
        return {
          status: 'ok',
          scenario: txOutcome.scenario,
          entry: txOutcome.entry,
          attempts: storedAttempts,
        };
      }

      const attemptsSnap = await db
        .collection('dynamicChallengeAttempts')
        .where('uid', '==', params.uid)
        .where('challengeId', '==', params.scenario.challengeId)
        .get();
      const existingAttempts = attemptsSnap.docs
        .map((d) => d.data() as SavedChallengeAttemptRecord)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
      return {
        status: 'ok',
        scenario: txOutcome.scenario,
        entry: txOutcome.entry,
        attempts: existingAttempts,
      };
    },
    async startCampaignSession({
      uid,
      roomId,
      sessionTtlMs = config.campaignSessionTtlMs,
      nowMs = Date.now(),
    }) {
      if (!CAMPAIGN_ROOM_SPECS[roomId]) {
        return { status: 'invalid_room' };
      }
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const sessionId = crypto.randomUUID();
      const sessionRef = db.collection('campaignSessions').doc(sessionId);
      return db.runTransaction<StartCampaignSessionResult>(async (tx) => {
        await txAssertAccountWritable(tx, uid, nowMs);
        const userSnap = await tx.get(userRef);
        const profile = userSnap.exists ? (userSnap.data() as UserServerProgress) : null;
        const completed = profile?.completedRooms ?? {};
        if (!isRoomUnlockedForProgress(completed, roomId)) {
          return { status: 'locked' };
        }
        const existingRecord = completed[roomId];
        const isReplay = Boolean(existingRecord && existingRecord.verified === true);
        const activeState = !isReplay ? profile?.activeRoomStates?.[roomId] : undefined;
        const session: CampaignSession = {
          sessionId,
          uid,
          roomId,
          startedAt: activeState?.startedAt ?? nowMs,
          expiresAt: nowMs + sessionTtlMs,
          hintsRevealed: isReplay ? 0 : Math.min(3, Math.max(0, activeState?.hintsRevealed ?? 0)),
          mistakes: isReplay
            ? 0
            : Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, Math.max(0, activeState?.attemptsUsed ?? 0)),
          isReplay,
          status: 'active',
          completedAt: null,
        };
        txSetSafe(tx, sessionRef, {
          ...session,
          expiresAtTimestamp: new Date(session.expiresAt),
        });
        const rawDraftSlots = profile?.roomDrafts?.[roomId];
        const roomDrafts: CampaignRoomDraftSlots | null = rawDraftSlots
          ? {
              roomId,
              officialDraft: sanitizeStoredCampaignDraft(roomId, rawDraftSlots.officialDraft, false),
              replayDraft: sanitizeStoredCampaignDraft(roomId, rawDraftSlots.replayDraft, true),
            }
          : null;
        return {
          status: 'ok',
          session,
          isReplay,
          finalizedRecord:
            isReplay && profile
              ? normalizeHistoricalServerProgress(profile).completedRooms[roomId]
              : null,
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          roomDrafts,
        };
      });
    },
    async revealCampaignHint(sessionId, uid, nowMs = Date.now(), targetHintsRevealed) {
      await assertAccountWritable(uid, nowMs);
      const ref = db.collection('campaignSessions').doc(sessionId);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid, nowMs);
        const [snap, userSnap] = await Promise.all([tx.get(ref), tx.get(userRef)]);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as CampaignSession;
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', roomId: session.roomId, hintsRevealed: session.hintsRevealed };
        }
        const profile: UserServerProgress = userSnap.exists
          ? (userSnap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date(nowMs).toISOString(),
            };
        const isReplay =
          Boolean(session.isReplay) ||
          Boolean(profile.completedRooms[session.roomId]?.verified === true);
        const currentHints = isReplay
          ? session.hintsRevealed ?? 0
          : Math.max(
              session.hintsRevealed ?? 0,
              profile.activeRoomStates?.[session.roomId]?.hintsRevealed ?? 0
            );
        const clampedTarget =
          typeof targetHintsRevealed === 'number' && Number.isInteger(targetHintsRevealed)
            ? Math.min(3, Math.max(1, targetHintsRevealed))
            : null;
        if (clampedTarget !== null && currentHints >= clampedTarget) {
          return { status: 'ok', roomId: session.roomId, hintsRevealed: currentHints };
        }
        if (currentHints >= 3) {
          tx.update(ref, { hintsRevealed: 3 });
          return { status: 'all_revealed', roomId: session.roomId, hintsRevealed: 3 };
        }
        const nextHints =
          clampedTarget !== null
            ? Math.min(3, Math.max(currentHints, clampedTarget))
            : currentHints + 1;
        tx.update(ref, { hintsRevealed: nextHints });
        if (!isReplay) {
          const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
          const prevActive = activeRoomStates[session.roomId];
          activeRoomStates[session.roomId] = {
            roomId: session.roomId,
            attemptsUsed: Math.max(session.mistakes ?? 0, prevActive?.attemptsUsed ?? 0),
            hintsRevealed: nextHints,
            startedAt: prevActive?.startedAt ?? session.startedAt,
          };
          tx.set(userRef, {
            ...profile,
            activeRoomStates,
            updatedAt: new Date(nowMs).toISOString(),
          });
        }
        return { status: 'ok', roomId: session.roomId, hintsRevealed: nextHints };
      });
    },
    async recordCampaignMistake(sessionId, uid, nowMs = Date.now()) {
      await assertAccountWritable(uid, nowMs);
      const ref = db.collection('campaignSessions').doc(sessionId);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);

      const txResult = await db.runTransaction(async (tx): Promise<CampaignMistakeResult> => {
        await txAssertAccountWritable(tx, uid, nowMs);
        const [snap, userSnap] = await Promise.all([tx.get(ref), tx.get(userRef)]);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as CampaignSession;
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', roomId: session.roomId, mistakes: session.mistakes };
        }

        const profile: UserServerProgress = userSnap.exists
          ? (userSnap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date(nowMs).toISOString(),
            };
        const roomId = session.roomId;
        const isReplay =
          Boolean(session.isReplay) ||
          Boolean(profile.completedRooms[roomId]?.verified === true);
        if (isReplay) {
          const nextMistakes = Math.min(50, (session.mistakes ?? 0) + 1);
          tx.update(ref, { mistakes: nextMistakes });
          return {
            status: 'ok',
            roomId,
            mistakes: nextMistakes,
            attemptsUsed: nextMistakes,
            attemptsRemaining: null,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: true,
          };
        }

        const prevActive = profile.activeRoomStates?.[roomId];
        const priorAttempts = Math.max(session.mistakes ?? 0, prevActive?.attemptsUsed ?? 0);
        const hintsUsed = Math.min(
          3,
          Math.max(session.hintsRevealed ?? 0, prevActive?.hintsRevealed ?? 0)
        );
        const nextAttempts = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, priorAttempts + 1);

        if (nextAttempts >= MAX_CAMPAIGN_ROOM_ATTEMPTS) {
          const startedAt = prevActive?.startedAt ?? session.startedAt;
          const elapsedSeconds = Math.min(
            86_400,
            Math.max(1, Math.round((nowMs - startedAt) / 1000))
          );
          tx.update(ref, {
            mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            hintsRevealed: hintsUsed,
            status: 'completed',
            completedAt: nowMs,
          });
          const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
          delete activeRoomStates[roomId];
          profile.completedRooms = {
            ...profile.completedRooms,
            [roomId]: {
              roomId,
              bestScore: 0,
              bestTimeSeconds: elapsedSeconds,
              hintsUsed,
              attempts: 1,
              evaluatedAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              outcome: 'unsuccessful',
              firstAttemptSuccess: false,
              forfeited: false,
              completedAt: new Date(nowMs).toISOString(),
              verified: true,
            },
          };
          profile.activeRoomStates = activeRoomStates;
          profile.updatedAt = new Date(nowMs).toISOString();
          tx.set(userRef, profile);

          if (profile.leaderboardHidden !== true && isValidCallsign(profile.callsign)) {
            const summary = summarizeProgressForLeaderboard(profile);
            if (summary.verifiedRoomsCount > 0) {
              const { verifiedRoomsCount: _unused, ...lbFields } = summary;
              tx.set(lbRef, { ...lbFields, verified: true });
            }
          }

          return {
            status: 'finalized_unsuccessful',
            roomId,
            mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsRemaining: 0,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: false,
            hintsUsed,
            progress: normalizeHistoricalServerProgress(profile),
          };
        }

        tx.update(ref, { mistakes: nextAttempts, hintsRevealed: hintsUsed });
        const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
        activeRoomStates[roomId] = {
          roomId,
          attemptsUsed: nextAttempts,
          hintsRevealed: hintsUsed,
          startedAt: prevActive?.startedAt ?? session.startedAt,
        };
        profile.activeRoomStates = activeRoomStates;
        profile.updatedAt = new Date(nowMs).toISOString();
        tx.set(userRef, profile);

        return {
          status: 'ok',
          roomId,
          mistakes: nextAttempts,
          attemptsUsed: nextAttempts,
          attemptsRemaining: MAX_CAMPAIGN_ROOM_ATTEMPTS - nextAttempts,
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          isReplay: false,
          hintsUsed,
        };
      });

      if (
        txResult.status !== 'finalized_unsuccessful' ||
        !txResult.progress ||
        txResult.progress.leaderboardHidden === true ||
        !isValidCallsign(txResult.progress.callsign)
      ) {
        return txResult.status === 'finalized_unsuccessful'
          ? { ...txResult, leaderboardRank: null }
          : txResult;
      }
      const { rank } = await firestoreStore.getLeaderboardRank(uid);
      return { ...txResult, leaderboardRank: rank };
    },
    async forfeitCampaignRoom({
      uid,
      roomId,
      sessionId,
      callsign,
      nowMs = Date.now(),
    }) {
      await assertAccountWritable(uid, nowMs);
      if (!CAMPAIGN_ROOM_SPECS[roomId]) {
        return { status: 'invalid_room' };
      }
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);
      const sessionRef = sessionId ? db.collection('campaignSessions').doc(sessionId) : null;

      const txResult = await db.runTransaction(async (tx): Promise<ForfeitCampaignRoomResult> => {
        await txAssertAccountWritable(tx, uid, nowMs);
        const [userSnap, sessionSnap] = await Promise.all([
          tx.get(userRef),
          sessionRef ? tx.get(sessionRef) : Promise.resolve(null),
        ]);
        const profile: UserServerProgress = userSnap.exists
          ? (userSnap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date(nowMs).toISOString(),
            };
        if (!isRoomUnlockedForProgress(profile.completedRooms, roomId)) {
          return { status: 'locked' };
        }
        const existing = profile.completedRooms[roomId];
        if (existing && existing.verified === true) {
          const normalized = normalizeHistoricalServerProgress(profile);
          return {
            status: 'already_finalized',
            progress: normalized,
            roomScore: normalized.completedRooms[roomId].bestScore,
            pointsAwarded: 0,
            outcome: normalized.completedRooms[roomId].outcome ?? 'solved',
            forfeited: normalized.completedRooms[roomId].forfeited === true,
            hintsUsed: normalized.completedRooms[roomId].hintsUsed,
            attemptsUsed: normalized.completedRooms[roomId].evaluatedAttempts ?? 0,
          };
        }

        const session =
          sessionSnap && sessionSnap.exists ? (sessionSnap.data() as CampaignSession) : undefined;
        const validSession =
          session && session.uid === uid && session.roomId === roomId ? session : undefined;
        const prevActive = profile.activeRoomStates?.[roomId];
        const attemptsUsed = Math.min(
          MAX_CAMPAIGN_ROOM_ATTEMPTS,
          Math.max(validSession?.mistakes ?? 0, prevActive?.attemptsUsed ?? 0)
        );
        const hintsUsed = Math.min(
          3,
          Math.max(validSession?.hintsRevealed ?? 0, prevActive?.hintsRevealed ?? 0)
        );
        const startedAt = prevActive?.startedAt ?? validSession?.startedAt ?? nowMs;
        const elapsedSeconds = Math.min(
          86_400,
          Math.max(0, Math.round((nowMs - startedAt) / 1000))
        );

        if (sessionRef && validSession && validSession.status !== 'completed') {
          tx.update(sessionRef, { status: 'completed', completedAt: nowMs });
        }
        if (callsign && isValidCallsign(callsign)) {
          profile.callsign = callsign.trim();
        }

        const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
        delete activeRoomStates[roomId];
        profile.completedRooms = {
          ...profile.completedRooms,
          [roomId]: {
            roomId,
            bestScore: 0,
            bestTimeSeconds: elapsedSeconds,
            hintsUsed,
            attempts: 1,
            evaluatedAttempts: attemptsUsed,
            outcome: 'unsuccessful',
            firstAttemptSuccess: false,
            forfeited: true,
            completedAt: new Date(nowMs).toISOString(),
            verified: true,
          },
        };
        profile.activeRoomStates = activeRoomStates;
        profile.updatedAt = new Date(nowMs).toISOString();
        tx.set(userRef, profile);

        if (profile.leaderboardHidden !== true && isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            tx.set(lbRef, { ...lbFields, verified: true });
          }
        }

        return {
          status: 'ok',
          progress: normalizeHistoricalServerProgress(profile),
          roomScore: 0,
          pointsAwarded: 0,
          outcome: 'unsuccessful',
          forfeited: true,
          hintsUsed,
          attemptsUsed,
        };
      });

      if (
        txResult.status !== 'ok' ||
        !txResult.progress ||
        txResult.progress.leaderboardHidden === true ||
        !isValidCallsign(txResult.progress.callsign)
      ) {
        return txResult.status === 'ok' ? { ...txResult, leaderboardRank: null } : txResult;
      }
      const { rank } = await firestoreStore.getLeaderboardRank(uid);
      return { ...txResult, leaderboardRank: rank };
    },
    async completeVerifiedCampaignSession({
      uid,
      roomId,
      sessionId,
      callsign,
      solutionValid,
      nowMs = Date.now(),
    }) {
      await assertAccountWritable(uid, nowMs);
      const sessionRef = db.collection('campaignSessions').doc(sessionId);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);

      const txResult = await db.runTransaction(async (tx): Promise<CompleteVerifiedCampaignResult> => {
        await txAssertAccountWritable(tx, uid, nowMs);
        const [sessionSnap, userSnap] = await Promise.all([tx.get(sessionRef), tx.get(userRef)]);
        if (!sessionSnap.exists) return { status: 'not_found' };
        const session = sessionSnap.data() as CampaignSession;
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.roomId !== roomId) return { status: 'room_mismatch' };
        if (session.status === 'completed') return { status: 'already_completed' };
        if (session.expiresAt <= nowMs) {
          tx.delete(sessionRef);
          return { status: 'expired' };
        }

        const profile: UserServerProgress = userSnap.exists
          ? (userSnap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date(nowMs).toISOString(),
            };

        if (!isRoomUnlockedForProgress(profile.completedRooms, roomId)) {
          return { status: 'locked' };
        }

        const prev = profile.completedRooms[roomId];
        const prevVerified = Boolean(prev && prev.verified === true);
        const isReplay = Boolean(session.isReplay) || prevVerified;

        if (isReplay && prevVerified) {
          if (!solutionValid) {
            const nextMistakes = Math.min(50, (session.mistakes ?? 0) + 1);
            tx.update(sessionRef, { mistakes: nextMistakes });
            return {
              status: 'invalid_solution',
              mistakes: nextMistakes,
              attemptsUsed: nextMistakes,
              attemptsRemaining: null,
              maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              isReplay: true,
            };
          }

          const elapsedSeconds = Math.min(
            86_400,
            Math.max(1, Math.round((nowMs - session.startedAt) / 1000))
          );
          tx.update(sessionRef, { status: 'completed', completedAt: nowMs });
          const normalized = normalizeHistoricalServerProgress(profile);
          const lockedRecord = normalized.completedRooms[roomId];
          return {
            status: 'ok',
            progress: normalized,
            roomScore: lockedRecord.bestScore,
            pointsAwarded: 0,
            isReplay: true,
            outcome: lockedRecord.outcome ?? 'solved',
            firstAttemptSuccess: Boolean(lockedRecord.firstAttemptSuccess),
            attemptsUsed: lockedRecord.evaluatedAttempts ?? 1,
            attemptsRemaining: 0,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            elapsedSeconds,
            hintsUsed: session.hintsRevealed ?? 0,
            mistakes: session.mistakes ?? 0,
            newlyUnlocked: [],
          };
        }

        const prevActive = profile.activeRoomStates?.[roomId];
        const priorFailedAttempts = Math.max(session.mistakes ?? 0, prevActive?.attemptsUsed ?? 0);
        const hintsUsed = Math.min(
          3,
          Math.max(session.hintsRevealed ?? 0, prevActive?.hintsRevealed ?? 0)
        );
        const startedAt = prevActive?.startedAt ?? session.startedAt;
        const elapsedSeconds = Math.min(
          86_400,
          Math.max(1, Math.round((nowMs - startedAt) / 1000))
        );

        if (!solutionValid) {
          const nextAttempts = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, priorFailedAttempts + 1);
          if (nextAttempts >= MAX_CAMPAIGN_ROOM_ATTEMPTS) {
            tx.update(sessionRef, {
              mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              hintsRevealed: hintsUsed,
              status: 'completed',
              completedAt: nowMs,
            });
            if (callsign && isValidCallsign(callsign)) {
              profile.callsign = callsign.trim();
            }
            const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
            delete activeRoomStates[roomId];
            profile.completedRooms = {
              ...profile.completedRooms,
              [roomId]: {
                roomId,
                bestScore: 0,
                bestTimeSeconds: elapsedSeconds,
                hintsUsed,
                attempts: 1,
                evaluatedAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
                outcome: 'unsuccessful',
                firstAttemptSuccess: false,
                forfeited: false,
                completedAt: new Date(nowMs).toISOString(),
                verified: true,
              },
            };
            profile.activeRoomStates = activeRoomStates;
            profile.updatedAt = new Date(nowMs).toISOString();
            tx.set(userRef, profile);

            if (profile.leaderboardHidden !== true && isValidCallsign(profile.callsign)) {
              const summary = summarizeProgressForLeaderboard(profile);
              if (summary.verifiedRoomsCount > 0) {
                const { verifiedRoomsCount: _unused, ...lbFields } = summary;
                tx.set(lbRef, { ...lbFields, verified: true });
              }
            }

            return {
              status: 'finalized_unsuccessful',
              progress: normalizeHistoricalServerProgress(profile),
              roomScore: 0,
              pointsAwarded: 0,
              isReplay: false,
              outcome: 'unsuccessful',
              firstAttemptSuccess: false,
              attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              attemptsRemaining: 0,
              maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              elapsedSeconds,
              hintsUsed,
              mistakes: MAX_CAMPAIGN_ROOM_ATTEMPTS,
              newlyUnlocked: [],
            };
          }

          tx.update(sessionRef, { mistakes: nextAttempts, hintsRevealed: hintsUsed });
          const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
          activeRoomStates[roomId] = {
            roomId,
            attemptsUsed: nextAttempts,
            hintsRevealed: hintsUsed,
            startedAt,
          };
          profile.activeRoomStates = activeRoomStates;
          profile.updatedAt = new Date(nowMs).toISOString();
          tx.set(userRef, profile);
          return {
            status: 'invalid_solution',
            mistakes: nextAttempts,
            attemptsUsed: nextAttempts,
            attemptsRemaining: MAX_CAMPAIGN_ROOM_ATTEMPTS - nextAttempts,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: false,
          };
        }

        const mistakes = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS - 1, Math.max(0, priorFailedAttempts));
        const evaluatedAttempts = mistakes + 1;
        const firstAttemptSuccess = evaluatedAttempts === 1;

        tx.update(sessionRef, {
          status: 'completed',
          completedAt: nowMs,
          hintsRevealed: hintsUsed,
          mistakes,
        });

        if (callsign && isValidCallsign(callsign)) {
          profile.callsign = callsign.trim();
        }
        const roomScore = calculateCampaignRoomScore({
          roomId,
          hintsUsed,
          mistakes,
        });
        const activeRoomStates = { ...(profile.activeRoomStates ?? {}) };
        delete activeRoomStates[roomId];
        profile.completedRooms = {
          ...profile.completedRooms,
          [roomId]: {
            roomId,
            bestScore: roomScore,
            bestTimeSeconds: elapsedSeconds,
            hintsUsed,
            attempts: 1,
            evaluatedAttempts,
            outcome: 'solved',
            firstAttemptSuccess,
            forfeited: false,
            completedAt: new Date(nowMs).toISOString(),
            verified: true,
          },
        };
        profile.activeRoomStates = activeRoomStates;
        const prevAch = new Set(profile.unlockedAchievements);
        const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
          roomId,
          hintsUsed,
          mistakes,
        });
        for (const a of prevAch) {
          if (!nextAch.includes(a)) nextAch.push(a);
        }
        profile.unlockedAchievements = nextAch;
        profile.updatedAt = new Date(nowMs).toISOString();
        tx.set(userRef, profile);

        if (profile.leaderboardHidden !== true && isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            tx.set(lbRef, { ...lbFields, verified: true });
          }
        }

        return {
          status: 'ok',
          progress: normalizeHistoricalServerProgress(profile),
          roomScore,
          pointsAwarded: roomScore,
          isReplay: false,
          outcome: 'solved',
          firstAttemptSuccess,
          attemptsUsed: evaluatedAttempts,
          attemptsRemaining: Math.max(0, MAX_CAMPAIGN_ROOM_ATTEMPTS - evaluatedAttempts),
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          elapsedSeconds,
          hintsUsed,
          mistakes,
          newlyUnlocked: nextAch.filter((a) => !prevAch.has(a)),
        };
      });

      if (
        (txResult.status !== 'ok' && txResult.status !== 'finalized_unsuccessful') ||
        !txResult.progress ||
        txResult.progress.leaderboardHidden === true ||
        !isValidCallsign(txResult.progress.callsign)
      ) {
        return txResult.status === 'ok' || txResult.status === 'finalized_unsuccessful'
          ? { ...txResult, leaderboardRank: null }
          : txResult;
      }
      const { rank } = await firestoreStore.getLeaderboardRank(uid);
      return { ...txResult, leaderboardRank: rank };
    },
    async getUserProgress(uid) {
      const snap = await db.collection('userCampaignProgress').doc(uid).get();
      return snap.exists ? normalizeHistoricalServerProgress(snap.data() as UserServerProgress) : null;
    },
    async saveCampaignRoomDraft(params) {
      const draftNow = params.nowMs ?? Date.now();
      await assertAccountWritable(params.uid, draftNow);
      if (!CAMPAIGN_ROOM_SPECS[params.roomId]) {
        return { status: 'invalid_room', drafts: buildEmptyDraftSlots(params.roomId) };
      }
      const ref = db.collection('userCampaignProgress').doc(params.uid);
      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, params.uid, draftNow);
        const snap = await tx.get(ref);
        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid: params.uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date(params.nowMs ?? Date.now()).toISOString(),
            };
        if (!isRoomUnlockedForProgress(profile.completedRooms ?? {}, params.roomId)) {
          return { status: 'locked', drafts: buildEmptyDraftSlots(params.roomId) };
        }
        const { result, mutated } = applyCampaignRoomDraftToProfile(profile, {
          ...params,
          nowMs: params.nowMs ?? Date.now(),
        });
        if (mutated) {
          tx.set(ref, profile);
        }
        return result;
      });
    },
    async markIntelRead(uid, intelId) {
      await assertAccountWritable(uid);
      const ref = db.collection('userCampaignProgress').doc(uid);
      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const snap = await tx.get(ref);
        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
          profile.readIntelIds = [...profile.readIntelIds, intelId];
          profile.unlockedAchievements = Array.from(
            new Set([
              ...profile.unlockedAchievements,
              ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
            ])
          );
          profile.updatedAt = new Date().toISOString();
          tx.set(ref, profile);
        }
        return normalizeHistoricalServerProgress(profile);
      });
    },
    async migrateLocalProgress(params) {
      await assertAccountWritable(params.uid);
      const userRef = db.collection('userCampaignProgress').doc(params.uid);
      const lbRef = db.collection('leaderboard').doc(params.uid);
      const snapshotId = params.guestSnapshotId?.trim() || undefined;
      const claimRef = snapshotId ? db.collection('claimedGuestSnapshots').doc(snapshotId) : null;

      return db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, params.uid);
        const [snap, claimSnap] = await Promise.all([
          tx.get(userRef),
          claimRef ? tx.get(claimRef) : Promise.resolve(null),
        ]);

        if (claimSnap && claimSnap.exists) {
          const claimData = claimSnap.data() as ClaimedGuestSnapshotRecord;
          if (claimData.claimedByUid !== params.uid) {
            const currentProfile: UserServerProgress = snap.exists
              ? (snap.data() as UserServerProgress)
              : {
                  uid: params.uid,
                  callsign: '',
                  completedRooms: {},
                  unlockedAchievements: [],
                  readIntelIds: [],
                  migratedLocalAt: null,
                  updatedAt: new Date().toISOString(),
                };
            return {
              progress: normalizeHistoricalServerProgress(currentProfile),
              importedRoomsCount: 0,
              skippedRoomsCount: Object.keys(params.completedRooms).length,
              alreadyMigrated: false,
              alreadyClaimedByOtherAccount: true,
              claimedByUid: claimData.claimedByUid,
            };
          }
        }

        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid: params.uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        if (profile.migratedLocalAt) {
          return {
            progress: normalizeHistoricalServerProgress(profile),
            importedRoomsCount: 0,
            skippedRoomsCount: Object.keys(params.completedRooms).length,
            alreadyMigrated: true,
          };
        }
        if (!profile.callsign && params.callsign && isValidCallsign(params.callsign)) {
          profile.callsign = params.callsign.trim();
        }
        let importedRoomsCount = 0;
        let skippedRoomsCount = 0;
        for (const [rawId, item] of Object.entries(params.completedRooms)) {
          const roomId = Number(rawId);
          if (!CAMPAIGN_ROOM_SPECS[roomId] || !item || typeof item !== 'object' || profile.completedRooms[roomId]) {
            skippedRoomsCount += 1;
            continue;
          }
          const rawElapsed = item.elapsedSeconds !== undefined ? Number(item.elapsedSeconds) : 1;
          const safeElapsed =
            Number.isFinite(rawElapsed) && rawElapsed >= 0 && rawElapsed <= 86_400
              ? Math.round(rawElapsed)
              : 1;
          const hints = Number(item.hintsUsed ?? 0);
          const mistakes = Number(item.mistakes ?? 0);
          const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
          const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
          const isUnsuccessful =
            item.outcome === 'unsuccessful' ||
            item.forfeited === true ||
            (typeof item.bestScore === 'number' && item.bestScore <= 0);
          const parsedEvaluated =
            typeof item.evaluatedAttempts === 'number' && Number.isFinite(item.evaluatedAttempts)
              ? Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, Math.max(0, Math.round(item.evaluatedAttempts)))
              : isUnsuccessful
              ? item.forfeited
                ? safeMistakes
                : MAX_CAMPAIGN_ROOM_ATTEMPTS
              : Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, safeMistakes + 1);
          const validCompletedAt =
            typeof item.completedAt === 'string' && !Number.isNaN(Date.parse(item.completedAt))
              ? new Date(item.completedAt).toISOString()
              : new Date().toISOString();
          profile.completedRooms[roomId] = {
            roomId,
            bestScore: isUnsuccessful
              ? 0
              : calculateCampaignRoomScore({
                  roomId,
                  hintsUsed: safeHints,
                  mistakes: safeMistakes,
                }),
            bestTimeSeconds: safeElapsed,
            hintsUsed: safeHints,
            attempts: 1,
            evaluatedAttempts: parsedEvaluated,
            outcome: isUnsuccessful ? 'unsuccessful' : 'solved',
            firstAttemptSuccess: !isUnsuccessful && parsedEvaluated === 1,
            forfeited: item.forfeited === true,
            completedAt: validCompletedAt,
            verified: false,
          };
          importedRoomsCount += 1;
        }
        for (const intelId of params.readIntelIds) {
          if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
            profile.readIntelIds.push(intelId);
          }
        }
        profile.unlockedAchievements = Array.from(
          new Set([
            ...profile.unlockedAchievements,
            ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
          ])
        );
        profile.migratedLocalAt = new Date().toISOString();
        profile.updatedAt = new Date().toISOString();
        tx.set(userRef, profile);
        if (claimRef && snapshotId && (!claimSnap || !claimSnap.exists)) {
          tx.set(claimRef, {
            snapshotId,
            claimedByUid: params.uid,
            claimedAt: new Date().toISOString(),
          });
        }
        if (profile.leaderboardHidden !== true && isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            tx.set(lbRef, { ...lbFields, verified: true });
          }
        }
        return {
          progress: normalizeHistoricalServerProgress(profile),
          importedRoomsCount,
          skippedRoomsCount,
          alreadyMigrated: false,
        };
      });
    },
    async auditCampaignIsolation() {
      const [usersSnap, lbSnap, claimsSnap] = await Promise.all([
        db.collection('userCampaignProgress').get(),
        db.collection('leaderboard').get(),
        db.collection('claimedGuestSnapshots').get(),
      ]);
      const lbMap = new Map<string, VerifiedLeaderboardEntry>();
      for (const doc of lbSnap.docs) {
        lbMap.set(doc.id, doc.data() as VerifiedLeaderboardEntry);
      }

      const accounts: IsolationAuditAccountEntry[] = [];
      let contaminatedAccountsCount = 0;
      let verifiedProtectedAccountsCount = 0;

      for (const doc of usersSnap.docs) {
        const profile = doc.data() as UserServerProgress;
        const entry = buildIsolationAuditEntry(profile, lbMap.get(profile.uid) ?? null);
        if (entry.anomalyFlags.length > 0) contaminatedAccountsCount += 1;
        if (entry.verifiedRoomsCount > 0) verifiedProtectedAccountsCount += 1;
        accounts.push(entry);
      }

      accounts.sort((a, b) => a.uid.localeCompare(b.uid));
      return {
        generatedAt: new Date().toISOString(),
        mode: 'firestore-admin',
        totalAccounts: accounts.length,
        contaminatedAccountsCount,
        verifiedProtectedAccountsCount,
        claimedGuestSnapshotsCount: claimsSnap.size,
        accounts,
      };
    },
    async remediateCampaignIsolation(options = {}) {
      const dryRun = options.dryRun !== false;
      const stripUnverified = options.stripUnverifiedMigrations !== false;
      const targetFilter =
        Array.isArray(options.targetUids) && options.targetUids.length > 0
          ? new Set(options.targetUids.map((u) => u.trim()).filter(Boolean))
          : null;

      const usersSnap = await db.collection('userCampaignProgress').get();
      const outcomes: IsolationRemediationAccountOutcome[] = [];
      let accountsScanned = 0;
      let accountsModified = 0;
      let totalUnverifiedRoomsStripped = 0;
      let totalVerifiedRoomsPreserved = 0;

      const candidateDocs = [...usersSnap.docs].sort((a, b) => a.id.localeCompare(b.id));
      for (const docSnap of candidateDocs) {
        const uid = docSnap.id;
        if (targetFilter && !targetFilter.has(uid)) continue;
        accountsScanned += 1;

        const userRef = db.collection('userCampaignProgress').doc(uid);
        const lbRef = db.collection('leaderboard').doc(uid);

        const txOutcome = await db.runTransaction(async (tx) => {
          const [delSnap, freshUserSnap, freshLbSnap] = await Promise.all([
            tx.get(db.collection('accountDeletions').doc(uid)),
            tx.get(userRef),
            tx.get(lbRef),
          ]);
          if (
            delSnap.exists &&
            isDeletionDocBlocking(
              delSnap.data() as Partial<AccountDeletionStatusRecord> | undefined,
              Date.now()
            )
          ) {
            return null;
          }
          if (!freshUserSnap.exists) return null;
          const profile = freshUserSnap.data() as UserServerProgress;
          const lbEntry = freshLbSnap.exists
            ? (freshLbSnap.data() as VerifiedLeaderboardEntry)
            : null;

          const verifiedRooms: Record<number, ServerRoomCompletionRecord> = {};
          const verifiedRoomIds: number[] = [];
          const unverifiedRoomIds: number[] = [];

          for (const [rawId, rec] of Object.entries(profile.completedRooms ?? {})) {
            const roomId = Number(rawId);
            if (!Number.isInteger(roomId) || !rec || typeof rec !== 'object') continue;
            if (rec.verified === true) {
              verifiedRooms[roomId] = rec;
              verifiedRoomIds.push(roomId);
            } else {
              unverifiedRoomIds.push(roomId);
            }
          }
          verifiedRoomIds.sort((a, b) => a - b);
          unverifiedRoomIds.sort((a, b) => a - b);

          const willStripRooms = stripUnverified && unverifiedRoomIds.length > 0;
          const willClearMigratedAt = willStripRooms && profile.migratedLocalAt !== null;
          const willRemoveSpuriousLb =
            Boolean(lbEntry) && (verifiedRoomIds.length === 0 || profile.leaderboardHidden === true);

          if (!dryRun) {
            if (willStripRooms) {
              tx.set(userRef, {
                ...profile,
                completedRooms: verifiedRooms,
                unlockedAchievements: recomputeSafeAchievementsFromVerifiedRooms(
                  verifiedRooms,
                  profile.readIntelIds ?? [],
                  profile.unlockedAchievements ?? []
                ),
                migratedLocalAt: null,
                updatedAt: new Date().toISOString(),
              });
            }
            if (willRemoveSpuriousLb) {
              tx.delete(lbRef);
            }
          }

          return {
            verifiedCount: verifiedRoomIds.length,
            unverifiedStrippedCount: willStripRooms ? unverifiedRoomIds.length : 0,
            modified: willStripRooms || willRemoveSpuriousLb,
            outcome:
              willStripRooms || willRemoveSpuriousLb
                ? {
                    uid,
                    callsign: profile.callsign || '',
                    strippedRoomIds: willStripRooms ? unverifiedRoomIds : [],
                    preservedVerifiedRoomIds: verifiedRoomIds,
                    clearedMigratedLocalAt: willClearMigratedAt,
                    removedUnverifiedLeaderboardEntry: willRemoveSpuriousLb,
                    preservedVerifiedLeaderboardEntry: Boolean(lbEntry) && !willRemoveSpuriousLb,
                  }
                : null,
          };
        });

        if (txOutcome) {
          totalVerifiedRoomsPreserved += txOutcome.verifiedCount;
          if (txOutcome.modified && txOutcome.outcome) {
            accountsModified += 1;
            totalUnverifiedRoomsStripped += txOutcome.unverifiedStrippedCount;
            outcomes.push(txOutcome.outcome);
          }
        }
      }

      return {
        dryRun,
        executedAt: new Date().toISOString(),
        mode: 'firestore-admin',
        accountsScanned,
        accountsModified,
        totalUnverifiedRoomsStripped,
        totalVerifiedRoomsPreserved,
        accounts: outcomes,
      };
    },
    async updateCallsignAndPublish(uid, callsign) {
      await assertAccountWritable(uid);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);
      const txOutcome = await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const snap = await tx.get(userRef);
        const current: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              leaderboardHidden: false,
              updatedAt: new Date().toISOString(),
            };
        const effectiveCallsign =
          typeof callsign === 'string' && callsign.trim()
            ? callsign.trim()
            : (current.callsign || '').trim();
        if (!isValidCallsign(effectiveCallsign)) {
          return { invalidCallsign: true, profile: current };
        }
        current.callsign = effectiveCallsign;
        current.leaderboardHidden = false;
        current.updatedAt = new Date().toISOString();
        tx.set(userRef, current);
        const summary = summarizeProgressForLeaderboard(current);
        if (summary.verifiedRoomsCount > 0) {
          const { verifiedRoomsCount: _unused, ...lbFields } = summary;
          tx.set(lbRef, { ...lbFields, verified: true });
        } else {
          tx.delete(lbRef);
        }
        return { invalidCallsign: false, profile: current };
      });
      const [entries, rankInfo] = await Promise.all([
        firestoreStore.getLeaderboard(100),
        firestoreStore.getLeaderboardRank(uid),
      ]);
      return {
        invalidCallsign: txOutcome.invalidCallsign,
        entries,
        rank: txOutcome.invalidCallsign ? null : rankInfo.rank,
        totalRankedPlayers: rankInfo.totalRankedPlayers,
        progress: normalizeHistoricalServerProgress(txOutcome.profile),
      };
    },
    async withdrawFromLeaderboard(uid) {
      await assertAccountWritable(uid);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);
      const profile = await db.runTransaction(async (tx) => {
        await txAssertAccountWritable(tx, uid);
        const snap = await tx.get(userRef);
        const current: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              leaderboardHidden: true,
              updatedAt: new Date().toISOString(),
            };
        current.leaderboardHidden = true;
        current.updatedAt = new Date().toISOString();
        tx.set(userRef, current);
        tx.delete(lbRef);
        return current;
      });
      const [entries, rankInfo] = await Promise.all([
        firestoreStore.getLeaderboard(100),
        firestoreStore.getLeaderboardRank(uid),
      ]);
      return {
        entries,
        rank: null,
        totalRankedPlayers: rankInfo.totalRankedPlayers,
        progress: normalizeHistoricalServerProgress(profile),
        withdrawn: true,
      };
    },
    async getLeaderboard(limit = 100) {
      try {
        const snap = await db
          .collection('leaderboard')
          .orderBy('roomsCleared', 'desc')
          .orderBy('score', 'desc')
          .orderBy('hintsUsed', 'asc')
          .limit(limit)
          .get();
        return sortLeaderboard(snap.docs.map((d) => d.data() as VerifiedLeaderboardEntry)).slice(0, limit);
      } catch {
        const snap = await db.collection('leaderboard').limit(Math.max(limit, 500)).get();
        return sortLeaderboard(snap.docs.map((d) => d.data() as VerifiedLeaderboardEntry)).slice(0, limit);
      }
    },
    async getLeaderboardRank(uid: string) {
      const entries = await firestoreStore.getLeaderboard(500);
      const idx = entries.findIndex((e) => e.uid === uid);
      return {
        rank: idx >= 0 ? idx + 1 : null,
        totalRankedPlayers: entries.length,
      };
    },
    async getUserLegalAcceptance(uid: string): Promise<UserLegalAcceptanceRecord | null> {
      const ref = db.collection('users').doc(uid).collection('private').doc('legalAcceptance');
      const snap = await ref.get();
      if (!snap.exists) return null;
      const data = snap.data() as Record<string, unknown> | undefined;
      if (!data || typeof data.termsVersion !== 'string' || typeof data.privacyVersion !== 'string') {
        return null;
      }
      return {
        uid: typeof data.uid === 'string' ? data.uid : uid,
        minimumAge: typeof data.minimumAge === 'number' ? data.minimumAge : 18,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: data.termsVersion,
        privacyVersion: data.privacyVersion,
        acceptedAt:
          typeof data.acceptedAt === 'string' ? data.acceptedAt : new Date().toISOString(),
        updatedAt:
          typeof data.updatedAt === 'string' ? data.updatedAt : new Date().toISOString(),
      };
    },
    async saveUserLegalAcceptance(
      record: UserLegalAcceptanceRecord
    ): Promise<UserLegalAcceptanceRecord> {
      const ref = db
        .collection('users')
        .doc(record.uid)
        .collection('private')
        .doc('legalAcceptance');
      return db.runTransaction<UserLegalAcceptanceRecord>(async (tx) => {
        await txAssertAccountWritable(tx, record.uid);
        const existingSnap = await tx.get(ref);
        const existingData = existingSnap.exists
          ? (existingSnap.data() as Record<string, unknown> | undefined)
          : undefined;
        const nowIso = record.updatedAt || new Date().toISOString();
        const createdAt =
          typeof existingData?.createdAt === 'string' ? existingData.createdAt : nowIso;
        const payload = {
          uid: record.uid,
          minimumAge: record.minimumAge,
          ageConfirmed: true as const,
          termsAccepted: true as const,
          privacyAcknowledged: true as const,
          termsVersion: record.termsVersion,
          privacyVersion: record.privacyVersion,
          acceptedAt: record.acceptedAt || nowIso,
          updatedAt: nowIso,
          createdAt,
        };
        txSetSafe(tx, ref, payload);
        return {
          uid: payload.uid,
          minimumAge: payload.minimumAge,
          ageConfirmed: true,
          termsAccepted: true,
          privacyAcknowledged: true,
          termsVersion: payload.termsVersion,
          privacyVersion: payload.privacyVersion,
          acceptedAt: payload.acceptedAt,
          updatedAt: payload.updatedAt,
        };
      });
    },
    async getGuestEligibilityByHash(tokenHash: string): Promise<GuestEligibilityRecord | null> {
      const ref = db.collection('guestEligibilityTokens').doc(tokenHash);
      const snap = await ref.get();
      if (!snap.exists) return null;
      const data = snap.data() as Record<string, unknown> | undefined;
      if (
        !data ||
        typeof data.termsVersion !== 'string' ||
        typeof data.privacyVersion !== 'string' ||
        typeof data.expiresAtMs !== 'number'
      ) {
        return null;
      }
      return {
        tokenHash: typeof data.tokenHash === 'string' ? data.tokenHash : tokenHash,
        minimumAge: typeof data.minimumAge === 'number' ? data.minimumAge : 18,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: data.termsVersion,
        privacyVersion: data.privacyVersion,
        acceptedAt:
          typeof data.acceptedAt === 'string' ? data.acceptedAt : new Date().toISOString(),
        expiresAt:
          typeof data.expiresAt === 'string'
            ? data.expiresAt
            : new Date(data.expiresAtMs).toISOString(),
        expiresAtMs: data.expiresAtMs,
      };
    },
    async saveGuestEligibility(record: GuestEligibilityRecord): Promise<GuestEligibilityRecord> {
      const ref = db.collection('guestEligibilityTokens').doc(record.tokenHash);
      const payload = {
        tokenHash: record.tokenHash,
        minimumAge: record.minimumAge,
        ageConfirmed: true as const,
        termsAccepted: true as const,
        privacyAcknowledged: true as const,
        termsVersion: record.termsVersion,
        privacyVersion: record.privacyVersion,
        acceptedAt: record.acceptedAt,
        expiresAt: record.expiresAt,
        expiresAtMs: record.expiresAtMs,
        expiresAtTimestamp: new Date(record.expiresAtMs),
      };
      await ref.set(payload);
      return {
        tokenHash: payload.tokenHash,
        minimumAge: payload.minimumAge,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: payload.termsVersion,
        privacyVersion: payload.privacyVersion,
        acceptedAt: payload.acceptedAt,
        expiresAt: payload.expiresAt,
        expiresAtMs: payload.expiresAtMs,
      };
    },
    async exportUserAccountData(uid: string, nowMs?: number): Promise<RawStoreUserExportData> {
      const now = nowMs ?? Date.now();
      const subjectKey = `user:${uid}`;
      const userDocRef = db.collection('users').doc(uid);

      const [
        userPublicSnap,
        userPrivateInfoSnap,
        legalSnap,
        clientDeletedSnap,
        campaignProgress,
        campaignMirrorSnap,
        campaignRoomsSnap,
        academySnap,
        tutorThreadsSnap,
        serverSavedSnap,
        serverDeletedSnap,
        clientSavedSnap,
        serverAttemptsSnap,
        dynamicStats,
        ownLbSnap,
        allLbSnap,
        entitlementRecord,
        dynamicGenerationQuota,
        aiAssistantQuota,
      ] = await Promise.all([
        userDocRef.get(),
        userDocRef.collection('private').doc('info').get(),
        userDocRef.collection('private').doc('legalAcceptance').get(),
        userDocRef.collection('private').doc('deletedChallenges').get(),
        firestoreStore.getUserProgress(uid),
        userDocRef.collection('progress').doc('campaign').get(),
        userDocRef.collection('rooms').get(),
        userDocRef.collection('academyProgress').get(),
        userDocRef.collection('tutorThreads').get(),
        db.collection('userSavedChallenges').where('uid', '==', uid).get(),
        db.collection('deletedDynamicChallenges').where('uid', '==', uid).get(),
        userDocRef.collection('savedChallenges').get(),
        db.collection('dynamicChallengeAttempts').where('uid', '==', uid).get(),
        firestoreStore.getDynamicStats(subjectKey),
        db.collection('leaderboard').doc(uid).get(),
        db.collection('leaderboard').get(),
        firestoreStore.getEntitlement(uid),
        firestoreStore.getUsageQuota(subjectKey, now),
        firestoreStore.getTutorUsageQuota(subjectKey, now),
      ]);

      const publicData = userPublicSnap.exists
        ? (userPublicSnap.data() as Record<string, unknown> | undefined)
        : undefined;
      const privateInfoData = userPrivateInfoSnap.exists
        ? (userPrivateInfoSnap.data() as Record<string, unknown> | undefined)
        : undefined;

      const firestoreAccountProfile = {
        publicCallsign:
          typeof publicData?.callsign === 'string' && publicData.callsign.trim()
            ? publicData.callsign.trim()
            : null,
        publicCreatedAt: publicData?.createdAt ?? null,
        publicUpdatedAt: publicData?.updatedAt ?? null,
        privateDisplayName:
          typeof privateInfoData?.displayName === 'string' && privateInfoData.displayName.trim()
            ? privateInfoData.displayName.trim()
            : null,
        privateDisplayNameSource:
          privateInfoData?.displayNameSource === 'custom'
            ? ('custom' as const)
            : privateInfoData?.displayNameSource === 'provider'
              ? ('provider' as const)
              : null,
        privateCreatedAt: privateInfoData?.createdAt ?? null,
        privateUpdatedAt: privateInfoData?.updatedAt ?? null,
      };

      let legalAcceptance: (UserLegalAcceptanceRecord & { createdAt?: unknown }) | null = null;
      if (legalSnap.exists) {
        const lData = legalSnap.data() as Record<string, unknown> | undefined;
        if (
          lData &&
          typeof lData.termsVersion === 'string' &&
          typeof lData.privacyVersion === 'string' &&
          lData.ageConfirmed !== false &&
          lData.termsAccepted !== false &&
          lData.privacyAcknowledged !== false
        ) {
          legalAcceptance = {
            uid,
            minimumAge: typeof lData.minimumAge === 'number' ? lData.minimumAge : 18,
            ageConfirmed: true,
            termsAccepted: true,
            privacyAcknowledged: true,
            termsVersion: lData.termsVersion,
            privacyVersion: lData.privacyVersion,
            acceptedAt: typeof lData.acceptedAt === 'string' ? lData.acceptedAt : '',
            updatedAt: typeof lData.updatedAt === 'string' ? lData.updatedAt : '',
            createdAt: lData.createdAt,
          };
        }
      }

      const mirrorData = campaignMirrorSnap.exists
        ? (campaignMirrorSnap.data() as Record<string, unknown> | undefined)
        : undefined;
      const mirrorRooms: Record<string, unknown>[] = [];
      for (const roomDoc of campaignRoomsSnap.docs) {
        const rData = roomDoc.data() as Record<string, unknown> | undefined;
        if (!rData) continue;
        if (typeof rData.uid === 'string' && rData.uid !== uid) continue;
        mirrorRooms.push({
          ...rData,
          roomId: rData.roomId ?? Number(roomDoc.id),
        });
      }
      const firestoreCampaignMirror = {
        unlockedAchievements: Array.isArray(mirrorData?.unlockedAchievements)
          ? mirrorData.unlockedAchievements.filter((x): x is string => typeof x === 'string')
          : [],
        readIntelIds: Array.isArray(mirrorData?.readIntelIds)
          ? mirrorData.readIntelIds.filter((x): x is string => typeof x === 'string')
          : [],
        muted: typeof mirrorData?.muted === 'boolean' ? mirrorData.muted : null,
        updatedAt: mirrorData?.updatedAt ?? null,
        rooms: mirrorRooms,
      };

      const academyProgressDocs: Array<{ docId: string; data: Record<string, unknown> }> = [];
      for (const aDoc of academySnap.docs) {
        const aData = aDoc.data() as Record<string, unknown> | undefined;
        if (!aData) continue;
        if (typeof aData.uid === 'string' && aData.uid !== uid) continue;
        academyProgressDocs.push({ docId: aDoc.id, data: aData });
      }

      const deletedSet = new Set<string>();
      for (const dDoc of serverDeletedSnap.docs) {
        const dData = dDoc.data() as Partial<DeletedChallengeTombstoneRecord> | undefined;
        if (dData && dData.uid === uid && typeof dData.challengeId === 'string') {
          deletedSet.add(dData.challengeId);
        }
      }
      if (clientDeletedSnap.exists) {
        const cDelData = clientDeletedSnap.data() as { deletedIds?: unknown } | undefined;
        if (Array.isArray(cDelData?.deletedIds)) {
          for (const cid of cDelData.deletedIds) {
            if (typeof cid === 'string' && cid.trim()) {
              deletedSet.add(cid.trim());
            }
          }
        }
      }

      const candidateServerEntries = serverSavedSnap.docs
        .map((d) => d.data() as UserSavedChallengeEntry)
        .filter(
          (entry) =>
            entry &&
            entry.uid === uid &&
            typeof entry.challengeId === 'string' &&
            !deletedSet.has(entry.challengeId) &&
            !hasExplicitLegacyDynamicMarker(entry)
        );

      const entriesByChallengeId = new Map<string, UserSavedChallengeEntry>();
      if (candidateServerEntries.length > 0) {
        const scenarioSnaps = await Promise.all(
          candidateServerEntries.map((e) => db.collection('savedScenarios').doc(e.challengeId).get())
        );
        for (let i = 0; i < candidateServerEntries.length; i += 1) {
          const scSnap = scenarioSnaps[i];
          if (!scSnap.exists) continue;
          const sc = scSnap.data() as SavedScenarioRecord;
          if (sc && sc.ownerUid === uid && hasSelectionGradingTasks(sc)) {
            entriesByChallengeId.set(candidateServerEntries[i].challengeId, {
              ...candidateServerEntries[i],
            });
          }
        }
      }

      const attemptsById = new Map<string, SavedChallengeAttemptRecord>();

      for (const cDoc of clientSavedSnap.docs) {
        const raw = cDoc.data() as Record<string, unknown> | undefined;
        if (!raw) continue;
        if (typeof raw.uid === 'string' && raw.uid !== uid) continue;
        const challengeId =
          typeof raw.challengeId === 'string' && raw.challengeId.trim()
            ? raw.challengeId.trim()
            : cDoc.id;
        if (!challengeId || deletedSet.has(challengeId) || deletedSet.has(cDoc.id)) continue;
        if (hasExplicitLegacyDynamicMarker(raw)) continue;
        if (!Array.isArray(raw.investigationFields) || raw.investigationFields.length === 0) {
          continue;
        }

        const clientDraft =
          raw.draftState && typeof raw.draftState === 'object' && !Array.isArray(raw.draftState)
            ? (raw.draftState as SavedInvestigationDraft)
            : null;
        const clientEval =
          raw.latestEvaluation &&
          typeof raw.latestEvaluation === 'object' &&
          !Array.isArray(raw.latestEvaluation)
            ? (raw.latestEvaluation as DynamicEvaluationPayload)
            : null;

        const clientEntry: UserSavedChallengeEntry = {
          entryId: buildUserEntryId(uid, challengeId),
          challengeId,
          uid,
          incidentId: typeof raw.incidentId === 'string' ? raw.incidentId : 'INC-001',
          title: typeof raw.title === 'string' ? raw.title : 'Untitled Challenge',
          domain: typeof raw.domain === 'string' ? raw.domain : 'Security Operations',
          difficulty:
            raw.difficulty === 'Easy' ||
            raw.difficulty === 'Medium' ||
            raw.difficulty === 'Hard' ||
            raw.difficulty === 'Expert'
              ? raw.difficulty
              : 'Medium',
          severity:
            raw.severity === 'Low' ||
            raw.severity === 'Medium' ||
            raw.severity === 'High' ||
            raw.severity === 'Critical'
              ? raw.severity
              : 'Medium',
          environment:
            typeof raw.environment === 'string'
              ? raw.environment
              : 'Enterprise Production Network',
          maxScore: typeof raw.maxScore === 'number' ? raw.maxScore : 1000,
          source: raw.source === 'offline_practice' ? 'offline_practice' : 'live_generated',
          version: typeof raw.version === 'number' ? raw.version : 1,
          generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : '',
          status: raw.status === 'completed' ? 'completed' : 'unfinished',
          solved: Boolean(raw.solved),
          gaveUp: Boolean(raw.gaveUp),
          solutionUnlocked: Boolean(raw.solutionUnlocked),
          bestScore: typeof raw.bestScore === 'number' ? raw.bestScore : 0,
          bestScorePercent: typeof raw.bestScorePercent === 'number' ? raw.bestScorePercent : 0,
          attemptsCount: typeof raw.attemptsCount === 'number' ? raw.attemptsCount : 0,
          maxAttempts: typeof raw.maxAttempts === 'number' ? raw.maxAttempts : 3,
          replayCount: typeof raw.replayCount === 'number' ? raw.replayCount : 0,
          hintsRevealed: typeof raw.hintsRevealed === 'number' ? raw.hintsRevealed : 0,
          favorite: Boolean(raw.favorite),
          lastPlayedAt: typeof raw.lastPlayedAt === 'string' ? raw.lastPlayedAt : '',
          completedAt: typeof raw.completedAt === 'string' ? raw.completedAt : null,
          activeSessionId: null,
          draftState: clientDraft,
          latestEvaluation: clientEval,
          lastSubmittedAnswer:
            typeof raw.lastSubmittedAnswer === 'string' ? raw.lastSubmittedAnswer : null,
        };

        const existing = entriesByChallengeId.get(challengeId);
        if (!existing) {
          entriesByChallengeId.set(challengeId, clientEntry);
        } else {
          const existingDraft = resolveEffectiveDynamicDraft(existing);
          const existingRev = getDraftRevision(existingDraft);
          const clientRev = getDraftRevision(clientDraft);
          const existingTs = existingDraft?.updatedAt ? Date.parse(existingDraft.updatedAt) : NaN;
          const clientTs = clientDraft?.updatedAt ? Date.parse(clientDraft.updatedAt) : NaN;
          const preferClientDraft =
            clientDraft !== null &&
            (existingDraft === null ||
              clientRev > existingRev ||
              (clientRev === existingRev &&
                Number.isFinite(clientTs) &&
                (!Number.isFinite(existingTs) || clientTs > existingTs)));

          entriesByChallengeId.set(challengeId, {
            ...existing,
            status:
              existing.status === 'completed' || clientEntry.status === 'completed'
                ? 'completed'
                : 'unfinished',
            solved: existing.solved || clientEntry.solved,
            gaveUp: existing.gaveUp || clientEntry.gaveUp,
            solutionUnlocked: existing.solutionUnlocked || clientEntry.solutionUnlocked,
            bestScore: Math.max(existing.bestScore ?? 0, clientEntry.bestScore ?? 0),
            bestScorePercent: Math.max(
              existing.bestScorePercent ?? 0,
              clientEntry.bestScorePercent ?? 0
            ),
            attemptsCount: Math.max(existing.attemptsCount ?? 0, clientEntry.attemptsCount ?? 0),
            replayCount: Math.max(existing.replayCount ?? 0, clientEntry.replayCount ?? 0),
            hintsRevealed: Math.max(existing.hintsRevealed ?? 0, clientEntry.hintsRevealed ?? 0),
            lastPlayedAt:
              (clientEntry.lastPlayedAt || '') > (existing.lastPlayedAt || '')
                ? clientEntry.lastPlayedAt
                : existing.lastPlayedAt,
            completedAt: existing.completedAt ?? clientEntry.completedAt,
            draftState: preferClientDraft ? clientDraft : existingDraft,
            latestEvaluation: existing.latestEvaluation ?? clientEntry.latestEvaluation,
            lastSubmittedAnswer: existing.lastSubmittedAnswer ?? clientEntry.lastSubmittedAnswer,
          });
        }

        if (Array.isArray(raw.attemptHistory)) {
          for (const rawAtt of raw.attemptHistory) {
            if (!rawAtt || typeof rawAtt !== 'object') continue;
            const att = rawAtt as SavedChallengeAttemptRecord;
            if (typeof att.attemptId !== 'string' || !att.attemptId) continue;
            if (att.uid && att.uid !== uid) continue;
            const attChallengeId =
              typeof att.challengeId === 'string' && att.challengeId ? att.challengeId : challengeId;
            if (deletedSet.has(attChallengeId)) continue;
            attemptsById.set(att.attemptId, {
              ...att,
              uid,
              challengeId: attChallengeId,
            });
          }
        }
      }

      for (const attDoc of serverAttemptsSnap.docs) {
        const att = attDoc.data() as SavedChallengeAttemptRecord | undefined;
        if (!att || att.uid !== uid || typeof att.challengeId !== 'string') continue;
        if (deletedSet.has(att.challengeId) || !entriesByChallengeId.has(att.challengeId)) continue;
        const attemptId =
          typeof att.attemptId === 'string' && att.attemptId ? att.attemptId : attDoc.id;
        attemptsById.set(attemptId, {
          ...att,
          attemptId,
        });
      }

      const validThreadDocs = tutorThreadsSnap.docs.filter((tDoc) => {
        const tData = tDoc.data() as Record<string, unknown> | undefined;
        if (!tData) return false;
        if (typeof tData.uid === 'string' && tData.uid !== uid) return false;
        return true;
      });

      const tutorThreads: RawFirestoreTutorThreadExport[] = await Promise.all(
        validThreadDocs.map(async (tDoc) => {
          const tData = (tDoc.data() as Record<string, unknown>) ?? {};
          const msgsSnap = await tDoc.ref.collection('messages').get();
          const messages: Array<{ docId: string; data: Record<string, unknown> }> = [];
          for (const mDoc of msgsSnap.docs) {
            const mData = mDoc.data() as Record<string, unknown> | undefined;
            if (!mData) continue;
            if (typeof mData.uid === 'string' && mData.uid !== uid) continue;
            messages.push({ docId: mDoc.id, data: mData });
          }
          return {
            docId: tDoc.id,
            data: tData,
            messages,
          };
        })
      );

      let ownLeaderboardEntry: VerifiedLeaderboardEntry | null = null;
      if (ownLbSnap.exists) {
        const lbData = ownLbSnap.data() as VerifiedLeaderboardEntry | undefined;
        if (lbData && lbData.uid === uid && lbData.verified === true && lbData.roomsCleared > 0) {
          ownLeaderboardEntry = { ...lbData };
        }
      }

      const allVerifiedLb = sortLeaderboard(
        allLbSnap.docs
          .map((d) => d.data() as VerifiedLeaderboardEntry)
          .filter((entry) => entry && typeof entry.uid === 'string' && entry.verified === true && entry.roomsCleared > 0)
      );
      const lbIdx = allVerifiedLb.findIndex((entry) => entry.uid === uid);

      return {
        persistenceMode: 'firestore-admin',
        firestoreAccountProfile,
        legalAcceptance,
        campaignProgress,
        firestoreCampaignMirror,
        academyProgressDocs,
        dynamicStats,
        savedChallenges: Array.from(entriesByChallengeId.values()),
        dynamicAttempts: Array.from(attemptsById.values()),
        tutorThreads,
        leaderboardEntry: ownLeaderboardEntry,
        leaderboardRank: lbIdx >= 0 ? lbIdx + 1 : null,
        totalRankedPlayers: allVerifiedLb.length,
        entitlementRecord:
          entitlementRecord && entitlementRecord.uid === uid ? { ...entitlementRecord } : null,
        dynamicGenerationQuota,
        aiAssistantQuota,
      };
    },
    async verifyAccountDeletionStorageCapability(uid: string): Promise<{ available: true }> {
      const probeRef = db.collection('systemHealth').doc(`deletionProbe_${crypto.randomUUID()}`);
      try {
        // 1. Verify server-side Firestore read access.
        await Promise.all([
          db.collection('systemHealth').doc('ping').get(),
          db.collection('accountDeletions').doc(uid).get(),
        ]);
        // 2. Programmatically verify server-side Firestore write AND delete permissions
        //    (datastore.entities.create / update / delete) on an isolated server-only
        //    probe document without modifying any user record.
        await setDocSafe(probeRef, {
          probe: true,
          checkedAt: new Date().toISOString(),
        });
        await probeRef.delete();
        return { available: true };
      } catch (err) {
        await probeRef.delete().catch(() => undefined);
        throw new AccountDeletionUnavailableError(
          'Account deletion is unavailable because server Firestore read, write, and delete permissions are not configured or temporarily unreachable.',
          { retryable: !isFirebasePermissionOrConfigError(err), cause: err }
        );
      }
    },
    async isAccountDeletionBlocked(uid: string, nowMs = Date.now()): Promise<boolean> {
      if (!uid) return false;
      const snap = await db.collection('accountDeletions').doc(uid).get();
      if (!snap.exists) return false;
      const data = snap.data() as Partial<AccountDeletionStatusRecord> | undefined;
      return isDeletionDocBlocking(data, nowMs);
    },
    async getAccountDeletionStatus(uid: string): Promise<AccountDeletionStatusRecord | null> {
      if (!uid) return null;
      const snap = await db.collection('accountDeletions').doc(uid).get();
      if (!snap.exists) return null;
      const data = snap.data() as Partial<AccountDeletionStatusRecord> | undefined;
      if (!data || typeof data.status !== 'string') return null;
      const status =
        data.status === 'completed' || data.status === 'failed' ? data.status : 'in_progress';
      return {
        status,
        leaseId: typeof data.leaseId === 'string' ? data.leaseId : null,
        leaseExpiresAtMs: typeof data.leaseExpiresAtMs === 'number' ? data.leaseExpiresAtMs : 0,
        attemptCount: typeof data.attemptCount === 'number' ? data.attemptCount : 1,
        lastStage: typeof data.lastStage === 'string' ? data.lastStage : 'unknown',
        startedAt: typeof data.startedAt === 'string' ? data.startedAt : new Date(0).toISOString(),
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : new Date(0).toISOString(),
        completedAt: typeof data.completedAt === 'string' ? data.completedAt : null,
        expiresAtMs:
          status === 'completed' && typeof data.expiresAtMs === 'number' ? data.expiresAtMs : null,
      };
    },
    async acquireAccountDeletionLease(
      uid: string,
      nowMs = Date.now()
    ): Promise<AccountDeletionLeaseAcquisition> {
      const ref = db.collection('accountDeletions').doc(uid);
      const leaseId = crypto.randomUUID();
      return db.runTransaction<AccountDeletionLeaseAcquisition>(async (tx) => {
        const snap = await tx.get(ref);
        const existing = snap.exists
          ? (snap.data() as Partial<AccountDeletionStatusRecord> | undefined)
          : undefined;
        // Only completed deletion tombstones expire; incomplete ('in_progress' | 'failed')
        // records remain active indefinitely even if legacy expiresAtMs / expiresAtTimestamp exist.
        const isExpiredCompletedDoc =
          existing?.status === 'completed' &&
          typeof existing.expiresAtMs === 'number' &&
          existing.expiresAtMs <= nowMs;

        if (existing && !isExpiredCompletedDoc) {
          if (existing.status === 'completed') {
            const completedRecord: AccountDeletionStatusRecord = {
              status: 'completed',
              leaseId: null,
              leaseExpiresAtMs: 0,
              attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
              lastStage: 'completed',
              startedAt:
                typeof existing.startedAt === 'string'
                  ? existing.startedAt
                  : new Date(nowMs).toISOString(),
              updatedAt:
                typeof existing.updatedAt === 'string'
                  ? existing.updatedAt
                  : new Date(nowMs).toISOString(),
              completedAt:
                typeof existing.completedAt === 'string'
                  ? existing.completedAt
                  : new Date(nowMs).toISOString(),
              expiresAtMs:
                typeof existing.expiresAtMs === 'number'
                  ? existing.expiresAtMs
                  : nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS,
            };
            return {
              status: 'already_completed',
              record: completedRecord,
            };
          }

          const leaseExpiresAtMs =
            typeof existing.leaseExpiresAtMs === 'number' ? existing.leaseExpiresAtMs : 0;
          if (existing.status === 'in_progress' && leaseExpiresAtMs > nowMs) {
            const retryAfterSeconds = Math.max(1, Math.ceil((leaseExpiresAtMs - nowMs) / 1000));
            const activeRecord: AccountDeletionStatusRecord = {
              status: 'in_progress',
              leaseId: typeof existing.leaseId === 'string' ? existing.leaseId : null,
              leaseExpiresAtMs,
              attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
              lastStage:
                typeof existing.lastStage === 'string' ? existing.lastStage : 'in_progress',
              startedAt:
                typeof existing.startedAt === 'string'
                  ? existing.startedAt
                  : new Date(nowMs).toISOString(),
              updatedAt:
                typeof existing.updatedAt === 'string'
                  ? existing.updatedAt
                  : new Date(nowMs).toISOString(),
              completedAt: null,
              expiresAtMs: null,
            };
            return {
              status: 'in_progress',
              retryAfterSeconds,
              record: activeRecord,
            };
          }
        }

        const nowIso = new Date(nowMs).toISOString();
        const nextAttempt =
          existing && !isExpiredCompletedDoc && typeof existing.attemptCount === 'number'
            ? existing.attemptCount + 1
            : 1;
        const startedAt =
          existing &&
          !isExpiredCompletedDoc &&
          typeof existing.startedAt === 'string' &&
          existing.startedAt
            ? existing.startedAt
            : nowIso;
        const record: AccountDeletionStatusRecord = {
          status: 'in_progress',
          leaseId,
          leaseExpiresAtMs: nowMs + ACCOUNT_DELETION_LEASE_TTL_MS,
          attemptCount: nextAttempt,
          lastStage: 'lease_acquired',
          startedAt,
          updatedAt: nowIso,
          completedAt: null,
          expiresAtMs: null,
        };
        // Full-document txSetSafe without TTL fields ensures incomplete records never receive
        // automatic Firestore TTL timestamps and strips any legacy expiresAtTimestamp fields.
        txSetSafe(tx, ref, record);
        return {
          status: 'acquired',
          leaseId,
          record,
        };
      });
    },
    async updateAccountDeletionStage(
      uid: string,
      leaseId: string,
      stage: string,
      nowMs = Date.now()
    ): Promise<void> {
      const ref = db.collection('accountDeletions').doc(uid);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) {
          throw new AccountDeletionLeaseLostError();
        }
        const existing = snap.data() as Partial<AccountDeletionStatusRecord> | undefined;
        if (
          !existing ||
          existing.status !== 'in_progress' ||
          existing.leaseId !== leaseId ||
          typeof existing.leaseExpiresAtMs !== 'number' ||
          existing.leaseExpiresAtMs <= nowMs
        ) {
          throw new AccountDeletionLeaseLostError();
        }
        const nowIso = new Date(nowMs).toISOString();
        const renewedRecord: AccountDeletionStatusRecord = {
          status: 'in_progress',
          leaseId,
          leaseExpiresAtMs: nowMs + ACCOUNT_DELETION_LEASE_TTL_MS,
          attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
          lastStage: stage.slice(0, 64),
          startedAt: typeof existing.startedAt === 'string' ? existing.startedAt : nowIso,
          updatedAt: nowIso,
          completedAt: null,
          expiresAtMs: null,
        };
        txSetSafe(tx, ref, renewedRecord);
      });
    },
    async markAccountDeletionFailed(
      uid: string,
      leaseId: string,
      stage: string,
      nowMs = Date.now()
    ): Promise<void> {
      const ref = db.collection('accountDeletions').doc(uid);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const existing = snap.data() as Partial<AccountDeletionStatusRecord> | undefined;
        if (!existing || existing.leaseId !== leaseId || existing.status !== 'in_progress') return;
        const nowIso = new Date(nowMs).toISOString();
        const failedRecord: AccountDeletionStatusRecord = {
          status: 'failed',
          leaseId: null,
          leaseExpiresAtMs: 0,
          attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
          lastStage: stage.slice(0, 64),
          startedAt: typeof existing.startedAt === 'string' ? existing.startedAt : nowIso,
          updatedAt: nowIso,
          completedAt: null,
          expiresAtMs: null,
        };
        txSetSafe(tx, ref, failedRecord);
      });
    },
    async finalizeAccountDeletion(
      uid: string,
      leaseId: string,
      nowMs = Date.now()
    ): Promise<AccountDeletionStatusRecord> {
      const ref = db.collection('accountDeletions').doc(uid);
      const nowIso = new Date(nowMs).toISOString();
      const expiresAtMs = nowMs + ACCOUNT_DELETION_COMPLETED_TTL_MS;
      return db.runTransaction<AccountDeletionStatusRecord>(async (tx) => {
        const snap = await tx.get(ref);
        const existing = snap.exists
          ? (snap.data() as Partial<AccountDeletionStatusRecord> | undefined)
          : undefined;
        if (
          !existing ||
          existing.status !== 'in_progress' ||
          existing.leaseId !== leaseId ||
          typeof existing.leaseExpiresAtMs !== 'number' ||
          existing.leaseExpiresAtMs <= nowMs
        ) {
          throw new AccountDeletionLeaseLostError();
        }
        const finalized: AccountDeletionStatusRecord = {
          status: 'completed',
          leaseId: null,
          leaseExpiresAtMs: 0,
          attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
          lastStage: 'completed',
          startedAt: typeof existing.startedAt === 'string' ? existing.startedAt : nowIso,
          updatedAt: nowIso,
          completedAt: nowIso,
          expiresAtMs,
        };
        txSetSafe(tx, ref, {
          ...finalized,
          completedExpiresAtTimestamp: new Date(expiresAtMs),
        });
        return finalized;
      });
    },
    async deleteUserAccountData(
      uid: string,
      leaseId: string,
      options?: { nowMs?: number; nowFn?: () => number; maxBatchSize?: number }
    ): Promise<AccountDeletionExecutionSummary> {
      if (!VALID_FIREBASE_UID_RE.test(uid)) {
        throw new Error('Invalid authenticated account UID.');
      }
      const getNowMs = options?.nowFn ?? (() => options?.nowMs ?? Date.now());
      // Reserve 1 transaction write slot for atomic lease verification + renewal on /accountDeletions/{uid}
      // so every destructive transaction stays <= FIRESTORE_DELETE_BATCH_SIZE (<= 400 ops, < 500 Firestore cap).
      const maxMutationsPerTx = Math.max(1, FIRESTORE_DELETE_BATCH_SIZE - 1);
      const chunkCap = Math.min(
        maxMutationsPerTx,
        Math.max(1, options?.maxBatchSize ?? maxMutationsPerTx)
      );
      let deletedDocumentsCount = 0;
      let anonymizedGuestSnapshotsCount = 0;
      let batchesCommitted = 0;
      let currentStage = 'deleting_account_data';
      const leaseRef = db.collection('accountDeletions').doc(uid);

      const txVerifyAndRenewLease = async (
        tx: FirebaseFirestore.Transaction,
        stage: string
      ): Promise<void> => {
        const currentNow = getNowMs();
        const leaseSnap = await tx.get(leaseRef);
        if (!leaseSnap.exists) {
          throw new AccountDeletionLeaseLostError();
        }
        const existing = leaseSnap.data() as Partial<AccountDeletionStatusRecord> | undefined;
        if (
          !existing ||
          existing.status !== 'in_progress' ||
          existing.leaseId !== leaseId ||
          typeof existing.leaseExpiresAtMs !== 'number' ||
          existing.leaseExpiresAtMs <= currentNow
        ) {
          throw new AccountDeletionLeaseLostError();
        }
        const nowIso = new Date(currentNow).toISOString();
        const renewed: AccountDeletionStatusRecord = {
          status: 'in_progress',
          leaseId,
          leaseExpiresAtMs: currentNow + ACCOUNT_DELETION_LEASE_TTL_MS,
          attemptCount: typeof existing.attemptCount === 'number' ? existing.attemptCount : 1,
          lastStage: stage.slice(0, 64),
          startedAt: typeof existing.startedAt === 'string' ? existing.startedAt : nowIso,
          updatedAt: nowIso,
          completedAt: null,
          expiresAtMs: null,
        };
        txSetSafe(tx, leaseRef, renewed);
      };

      const renewStage = async (stage: string) => {
        currentStage = stage.slice(0, 64);
        await firestoreStore.updateAccountDeletionStage(uid, leaseId, currentStage, getNowMs());
      };

      const commitDeleteRefsChunked = async (
        refs: FirebaseFirestore.DocumentReference[]
      ): Promise<void> => {
        if (refs.length === 0) return;
        const uniqueByPath = new Map<string, FirebaseFirestore.DocumentReference>();
        for (const ref of refs) {
          uniqueByPath.set(ref.path, ref);
        }
        const deduped = Array.from(uniqueByPath.values());
        for (let i = 0; i < deduped.length; i += chunkCap) {
          const slice = deduped.slice(i, i + chunkCap);
          await db.runTransaction(async (tx) => {
            await txVerifyAndRenewLease(tx, currentStage);
            for (const ref of slice) {
              tx.delete(ref);
            }
          });
          batchesCommitted += 1;
          deletedDocumentsCount += slice.length;
        }
      };

      const drainQueryDeletes = async (
        buildQuery: () => FirebaseFirestore.Query,
        predicate?: (data: Record<string, unknown>) => boolean
      ): Promise<void> => {
        for (let pass = 0; pass < 500; pass += 1) {
          const snap = await buildQuery().limit(chunkCap).get();
          if (snap.empty) break;
          const matchingRefs: FirebaseFirestore.DocumentReference[] = [];
          for (const doc of snap.docs) {
            if (!predicate || predicate((doc.data() as Record<string, unknown>) ?? {})) {
              matchingRefs.push(doc.ref);
            }
          }
          if (matchingRefs.length === 0) break;
          await commitDeleteRefsChunked(matchingRefs);
          if (snap.docs.length < chunkCap) break;
        }
      };

      const drainSubcollectionDeletes = async (
        subCol: FirebaseFirestore.CollectionReference
      ): Promise<void> => {
        for (let pass = 0; pass < 500; pass += 1) {
          const snap = await subCol.limit(chunkCap).get();
          if (snap.empty) break;
          await commitDeleteRefsChunked(snap.docs.map((d) => d.ref));
          if (snap.docs.length < chunkCap) break;
        }
      };

      // Step 5: Delete active sessions (dynamicSessions & campaignSessions)
      await renewStage('deleting_active_sessions');
      await drainQueryDeletes(
        () => db.collection('dynamicSessions').where('ownerId', '==', uid),
        (data) => !data.ownerType || data.ownerType === 'user'
      );
      await drainQueryDeletes(() => db.collection('campaignSessions').where('uid', '==', uid));

      // Step 6: Delete nested subcollections bottom-up before parent documents
      await renewStage('deleting_subcollections');
      const userDocRef = db.collection('users').doc(uid);

      // 6a. Discover ALL /users/{uid}/tutorThreads/{threadId} refs — including missing-parent
      //     thread documents and missing /users/{uid} root documents via listDocuments() —
      //     delete nested messages/* in bounded fenced transactions, then delete existing thread docs.
      const expectedThreadPrefix = `users/${uid}/tutorThreads/`;
      const tutorThreadsCol = userDocRef.collection('tutorThreads') as FirebaseFirestore.CollectionReference & {
        listDocuments?: () => Promise<FirebaseFirestore.DocumentReference[]>;
      };
      const discoveredThreadByPath = new Map<string, FirebaseFirestore.DocumentReference>();
      if (typeof tutorThreadsCol.listDocuments === 'function') {
        const listedRefs = await tutorThreadsCol.listDocuments();
        for (const ref of listedRefs) {
          if (
            ref &&
            typeof ref.path === 'string' &&
            ref.path.startsWith(expectedThreadPrefix) &&
            !ref.path.slice(expectedThreadPrefix.length).includes('/')
          ) {
            discoveredThreadByPath.set(ref.path, ref);
          }
        }
      }
      for (let pass = 0; pass < 500; pass += 1) {
        const threadsSnap = await tutorThreadsCol.limit(chunkCap).get();
        if (threadsSnap.empty) break;
        let addedAny = false;
        for (const doc of threadsSnap.docs) {
          if (
            doc.ref.path.startsWith(expectedThreadPrefix) &&
            !doc.ref.path.slice(expectedThreadPrefix.length).includes('/') &&
            !discoveredThreadByPath.has(doc.ref.path)
          ) {
            discoveredThreadByPath.set(doc.ref.path, doc.ref);
            addedAny = true;
          }
        }
        if (!addedAny || threadsSnap.docs.length < chunkCap) break;
      }

      const allThreadRefs = Array.from(discoveredThreadByPath.values());
      for (const threadRef of allThreadRefs) {
        await drainSubcollectionDeletes(threadRef.collection('messages'));
      }
      for (let i = 0; i < allThreadRefs.length; i += chunkCap) {
        const slice = allThreadRefs.slice(i, i + chunkCap);
        const snaps = await Promise.all(slice.map((ref) => ref.get()));
        const existingThreadRefs = snaps.filter((s) => s.exists).map((s) => s.ref);
        if (existingThreadRefs.length > 0) {
          await commitDeleteRefsChunked(existingThreadRefs);
        }
      }

      // 6b. Remaining user subcollections (/savedChallenges, /academyProgress, /dynamicActivity, /academyActivity, /rooms, /progress)
      await drainSubcollectionDeletes(userDocRef.collection('savedChallenges'));
      await drainSubcollectionDeletes(userDocRef.collection('academyProgress'));
      await drainSubcollectionDeletes(userDocRef.collection('dynamicActivity'));
      await drainSubcollectionDeletes(userDocRef.collection('academyActivity'));
      await drainSubcollectionDeletes(userDocRef.collection('rooms'));
      await drainSubcollectionDeletes(userDocRef.collection('progress'));

      // 6c. /users/{uid}/private/info and /users/{uid}/private/encounterHistory first
      // (keeping deletedChallenges & legalAcceptance until Step 7 completes)
      const earlyPrivateRefs: FirebaseFirestore.DocumentReference[] = [];
      const [privateInfoSnap, encounterSnap] = await Promise.all([
        userDocRef.collection('private').doc('info').get(),
        userDocRef.collection('private').doc('encounterHistory').get(),
      ]);
      if (privateInfoSnap.exists) earlyPrivateRefs.push(userDocRef.collection('private').doc('info'));
      if (encounterSnap.exists) {
        earlyPrivateRefs.push(userDocRef.collection('private').doc('encounterHistory'));
      }
      await commitDeleteRefsChunked(earlyPrivateRefs);

      // Step 7: Delete remaining user-owned records, hashed subjectKey docs, tombstones, & parent profile
      await renewStage('deleting_owned_records');

      // 7a. Dynamic Challenge attempts, userSavedChallenges, and savedScenarios owned by uid
      await drainQueryDeletes(() =>
        db.collection('dynamicChallengeAttempts').where('uid', '==', uid)
      );

      // Collect any scenario challengeIds referenced in userSavedChallenges so owned scenarios are never orphaned
      const referencedChallengeIds = new Set<string>();
      for (let pass = 0; pass < 500; pass += 1) {
        const savedEntriesSnap = await db
          .collection('userSavedChallenges')
          .where('uid', '==', uid)
          .limit(chunkCap)
          .get();
        if (savedEntriesSnap.empty) break;
        for (const doc of savedEntriesSnap.docs) {
          const cid = (doc.data() as { challengeId?: unknown } | undefined)?.challengeId;
          if (typeof cid === 'string' && cid.trim()) {
            referencedChallengeIds.add(cid.trim());
          }
        }
        await commitDeleteRefsChunked(savedEntriesSnap.docs.map((d) => d.ref));
        if (savedEntriesSnap.docs.length < chunkCap) break;
      }

      await drainQueryDeletes(() =>
        db.collection('savedScenarios').where('ownerUid', '==', uid)
      );

      if (referencedChallengeIds.size > 0) {
        const extraScenarioRefs: FirebaseFirestore.DocumentReference[] = [];
        const cids = Array.from(referencedChallengeIds);
        const scSnaps = await Promise.all(
          cids.map((cid) => db.collection('savedScenarios').doc(cid).get())
        );
        for (let i = 0; i < cids.length; i += 1) {
          const scSnap = scSnaps[i];
          if (!scSnap.exists) continue;
          const scData = scSnap.data() as Partial<SavedScenarioRecord> | undefined;
          if (scData?.ownerUid === uid) {
            extraScenarioRefs.push(db.collection('savedScenarios').doc(cids[i]));
          }
        }
        await commitDeleteRefsChunked(extraScenarioRefs);
      }

      // 7b. SHA-256 subjectKey records & UID-keyed top-level records (strictly protecting global budget docs)
      const subjectKey = `user:${uid}`;
      const tutorSubjectKey = buildTutorQuotaKey(subjectKey);
      const userSubjectHash = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const tutorSubjectHash = crypto.createHash('sha256').update(tutorSubjectKey).digest('hex');

      const directDocCandidates: FirebaseFirestore.DocumentReference[] = [
        db.collection('dynamicStats').doc(userSubjectHash),
        db.collection('completedDynamicScenarios').doc(userSubjectHash),
        db.collection('encounteredDynamicScenarios').doc(userSubjectHash),
        db.collection('leaderboard').doc(uid),
        db.collection('userCampaignProgress').doc(uid),
        db.collection('entitlements').doc(uid),
      ];
      if (userSubjectHash !== globalDocId && userSubjectHash !== globalFeedbackDocId) {
        directDocCandidates.push(db.collection('usageQuotas').doc(userSubjectHash));
      }
      if (tutorSubjectHash !== globalDocId && tutorSubjectHash !== globalFeedbackDocId) {
        directDocCandidates.push(db.collection('usageQuotas').doc(tutorSubjectHash));
      }

      for (const bucketKey of buildUserRateLimitBucketKeys(uid)) {
        const rlHash = crypto.createHash('sha256').update(bucketKey).digest('hex');
        directDocCandidates.push(db.collection('rateLimits').doc(rlHash));
      }

      const existingDirectRefs: FirebaseFirestore.DocumentReference[] = [];
      const directSnaps = await Promise.all(directDocCandidates.map((ref) => ref.get()));
      for (let i = 0; i < directDocCandidates.length; i += 1) {
        if (directSnaps[i].exists) {
          existingDirectRefs.push(directDocCandidates[i]);
        }
      }
      await commitDeleteRefsChunked(existingDirectRefs);

      // 7c. Anonymize /claimedGuestSnapshots where claimedByUid == uid inside fenced transactions
      //     so UID linkage is removed without allowing duplicate re-import of already-claimed snapshots.
      for (let pass = 0; pass < 500; pass += 1) {
        const claimedSnap = await db
          .collection('claimedGuestSnapshots')
          .where('claimedByUid', '==', uid)
          .limit(chunkCap)
          .get();
        if (claimedSnap.empty) break;
        const sliceRefs = claimedSnap.docs.map((d) => d.ref);
        let anonymizedInBatch = 0;
        await db.runTransaction(async (tx) => {
          const freshSnaps = await Promise.all(sliceRefs.map((r) => tx.get(r)));
          await txVerifyAndRenewLease(tx, currentStage);
          const nowIso = new Date(getNowMs()).toISOString();
          anonymizedInBatch = 0;
          for (const freshSnap of freshSnaps) {
            if (!freshSnap.exists) continue;
            const prev = (freshSnap.data() as Partial<ClaimedGuestSnapshotRecord> | undefined) ?? {};
            if (prev.claimedByUid !== uid) continue;
            txSetSafe(tx, freshSnap.ref, {
              snapshotId:
                typeof prev.snapshotId === 'string' && prev.snapshotId
                  ? prev.snapshotId
                  : freshSnap.id,
              claimedByUid: 'deleted',
              claimedAt:
                typeof prev.claimedAt === 'string' && prev.claimedAt ? prev.claimedAt : nowIso,
            });
            anonymizedInBatch += 1;
          }
        });
        batchesCommitted += 1;
        anonymizedGuestSnapshotsCount += anonymizedInBatch;
        if (claimedSnap.docs.length < chunkCap) break;
      }

      // 7d. Delete server challenge tombstones, remaining /users/{uid}/private/* docs, and /users/{uid}
      await drainQueryDeletes(() =>
        db.collection('deletedDynamicChallenges').where('uid', '==', uid)
      );
      await drainSubcollectionDeletes(userDocRef.collection('private'));

      const userRootSnap = await userDocRef.get();
      if (userRootSnap.exists) {
        await commitDeleteRefsChunked([userDocRef]);
      }

      await renewStage('storage_deleted');
      return {
        deletedDocumentsCount,
        anonymizedGuestSnapshotsCount,
        batchesCommitted,
      };
    },
    async verifyUserAccountDataDeleted(uid: string): Promise<AccountDeletionVerificationResult> {
      if (!VALID_FIREBASE_UID_RE.test(uid)) {
        throw new Error('Invalid authenticated account UID.');
      }
      const subjectKey = `user:${uid}`;
      const tutorSubjectKey = buildTutorQuotaKey(subjectKey);
      const userSubjectHash = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const tutorSubjectHash = crypto.createHash('sha256').update(tutorSubjectKey).digest('hex');
      const userDocRef = db.collection('users').doc(uid);

      const remainingLocations: string[] = [];

      const [
        userRootSnap,
        userPrivateSnap,
        userProgressSnap,
        userRoomsSnap,
        userSavedChallengesSubSnap,
        userAcademySnap,
        userDynamicActivitySnap,
        userAcademyActivitySnap,
        userTutorThreadsSnap,
        campaignProgressSnap,
        leaderboardSnap,
        entitlementSnap,
        campaignSessionsSnap,
        dynamicSessionsSnap,
        savedScenariosSnap,
        userSavedChallengesTopSnap,
        dynamicAttemptsSnap,
        deletedChallengesTopSnap,
        dynamicStatsSnap,
        completedScenariosSnap,
        encounteredScenariosSnap,
        genQuotaSnap,
        tutorQuotaSnap,
        claimedSnapshotsSnap,
      ] = await Promise.all([
        userDocRef.get(),
        userDocRef.collection('private').limit(1).get(),
        userDocRef.collection('progress').limit(1).get(),
        userDocRef.collection('rooms').limit(1).get(),
        userDocRef.collection('savedChallenges').limit(1).get(),
        userDocRef.collection('academyProgress').limit(1).get(),
        userDocRef.collection('dynamicActivity').limit(1).get(),
        userDocRef.collection('academyActivity').limit(1).get(),
        userDocRef.collection('tutorThreads').limit(1).get(),
        db.collection('userCampaignProgress').doc(uid).get(),
        db.collection('leaderboard').doc(uid).get(),
        db.collection('entitlements').doc(uid).get(),
        db.collection('campaignSessions').where('uid', '==', uid).limit(1).get(),
        db.collection('dynamicSessions').where('ownerId', '==', uid).limit(20).get(),
        db.collection('savedScenarios').where('ownerUid', '==', uid).limit(1).get(),
        db.collection('userSavedChallenges').where('uid', '==', uid).limit(1).get(),
        db.collection('dynamicChallengeAttempts').where('uid', '==', uid).limit(1).get(),
        db.collection('deletedDynamicChallenges').where('uid', '==', uid).limit(1).get(),
        db.collection('dynamicStats').doc(userSubjectHash).get(),
        db.collection('completedDynamicScenarios').doc(userSubjectHash).get(),
        db.collection('encounteredDynamicScenarios').doc(userSubjectHash).get(),
        db.collection('usageQuotas').doc(userSubjectHash).get(),
        db.collection('usageQuotas').doc(tutorSubjectHash).get(),
        db.collection('claimedGuestSnapshots').where('claimedByUid', '==', uid).limit(1).get(),
      ]);

      if (userRootSnap.exists) remainingLocations.push('users');
      if (!userPrivateSnap.empty) remainingLocations.push('users.private');
      if (!userProgressSnap.empty) remainingLocations.push('users.progress');
      if (!userRoomsSnap.empty) remainingLocations.push('users.rooms');
      if (!userSavedChallengesSubSnap.empty) remainingLocations.push('users.savedChallenges');
      if (!userAcademySnap.empty) remainingLocations.push('users.academyProgress');
      if (!userDynamicActivitySnap.empty) remainingLocations.push('users.dynamicActivity');
      if (!userAcademyActivitySnap.empty) remainingLocations.push('users.academyActivity');
      let hasRemainingTutorThread = !userTutorThreadsSnap.empty;
      let hasRemainingTutorMessage = false;

      // Independently inspect all tutorThreads DocumentReferences (including missing-parent
      // threads and missing /users/{uid} root docs) so orphaned AI Assistant messages are
      // always detected without scanning other users' conversations.
      const expectedThreadPrefix = `users/${uid}/tutorThreads/`;
      const tutorThreadsCol = userDocRef.collection('tutorThreads') as FirebaseFirestore.CollectionReference & {
        listDocuments?: () => Promise<FirebaseFirestore.DocumentReference[]>;
      };
      const threadRefsToVerify = new Map<string, FirebaseFirestore.DocumentReference>();
      if (typeof tutorThreadsCol.listDocuments === 'function') {
        const listedRefs = await tutorThreadsCol.listDocuments();
        for (const ref of listedRefs) {
          if (
            ref &&
            typeof ref.path === 'string' &&
            ref.path.startsWith(expectedThreadPrefix) &&
            !ref.path.slice(expectedThreadPrefix.length).includes('/')
          ) {
            threadRefsToVerify.set(ref.path, ref);
          }
        }
      }
      for (const doc of userTutorThreadsSnap.docs) {
        if (
          doc.ref.path.startsWith(expectedThreadPrefix) &&
          !doc.ref.path.slice(expectedThreadPrefix.length).includes('/')
        ) {
          threadRefsToVerify.set(doc.ref.path, doc.ref);
        }
      }
      const verifyThreadList = Array.from(threadRefsToVerify.values());
      for (let i = 0; i < verifyThreadList.length; i += 25) {
        if (hasRemainingTutorThread && hasRemainingTutorMessage) break;
        const slice = verifyThreadList.slice(i, i + 25);
        const checks = await Promise.all(
          slice.map(async (tRef) => {
            const [tSnap, mSnap] = await Promise.all([
              hasRemainingTutorThread ? Promise.resolve(null) : tRef.get(),
              hasRemainingTutorMessage
                ? Promise.resolve(null)
                : tRef.collection('messages').limit(1).get(),
            ]);
            return {
              threadExists: Boolean(tSnap?.exists),
              hasMessages: Boolean(mSnap && !mSnap.empty),
            };
          })
        );
        for (const chk of checks) {
          if (chk.threadExists) hasRemainingTutorThread = true;
          if (chk.hasMessages) hasRemainingTutorMessage = true;
        }
      }
      if (hasRemainingTutorThread) remainingLocations.push('users.tutorThreads');
      if (hasRemainingTutorMessage) remainingLocations.push('users.tutorThreads.messages');

      if (campaignProgressSnap.exists) remainingLocations.push('userCampaignProgress');
      if (leaderboardSnap.exists) remainingLocations.push('leaderboard');
      if (entitlementSnap.exists) remainingLocations.push('entitlements');
      if (!campaignSessionsSnap.empty) remainingLocations.push('campaignSessions');
      const hasUserDynamicSession = dynamicSessionsSnap.docs.some((d) => {
        const ownerType = (d.data() as { ownerType?: unknown } | undefined)?.ownerType;
        return !ownerType || ownerType === 'user';
      });
      if (hasUserDynamicSession) remainingLocations.push('dynamicSessions');
      if (!savedScenariosSnap.empty) remainingLocations.push('savedScenarios');
      if (!userSavedChallengesTopSnap.empty) remainingLocations.push('userSavedChallenges');
      if (!dynamicAttemptsSnap.empty) remainingLocations.push('dynamicChallengeAttempts');
      if (!deletedChallengesTopSnap.empty) remainingLocations.push('deletedDynamicChallenges');
      if (dynamicStatsSnap.exists) remainingLocations.push('dynamicStats');
      if (completedScenariosSnap.exists) remainingLocations.push('completedDynamicScenarios');
      if (encounteredScenariosSnap.exists) remainingLocations.push('encounteredDynamicScenarios');
      if (
        userSubjectHash !== globalDocId &&
        userSubjectHash !== globalFeedbackDocId &&
        genQuotaSnap.exists
      ) {
        remainingLocations.push('usageQuotas.generation');
      }
      if (
        tutorSubjectHash !== globalDocId &&
        tutorSubjectHash !== globalFeedbackDocId &&
        tutorQuotaSnap.exists
      ) {
        remainingLocations.push('usageQuotas.tutor');
      }
      if (!claimedSnapshotsSnap.empty) remainingLocations.push('claimedGuestSnapshots');

      const rlSnaps = await Promise.all(
        buildUserRateLimitBucketKeys(uid).map((bucketKey) => {
          const rlHash = crypto.createHash('sha256').update(bucketKey).digest('hex');
          return db.collection('rateLimits').doc(rlHash).get();
        })
      );
      if (rlSnaps.some((s) => s.exists)) {
        remainingLocations.push('rateLimits');
      }

      return {
        verified: remainingLocations.length === 0,
        remainingLocations,
      };
    },
    async cleanupExpiredRecords(options = {}) {
      const now = options.nowMs ?? Date.now();
      const maxBatch = Math.min(500, Math.max(1, options.maxBatch ?? 200));

      const cleanupCompletedAccountDeletions = async (): Promise<number> => {
        const snap = await db
          .collection('accountDeletions')
          .where('expiresAtMs', '<=', now)
          .limit(maxBatch)
          .get();
        if (snap.empty) return 0;
        let deletedCount = 0;
        for (const doc of snap.docs) {
          const deleted = await db.runTransaction(async (tx) => {
            const freshSnap = await tx.get(doc.ref);
            if (!freshSnap.exists) return false;
            const freshData = freshSnap.data() as
              | (Partial<AccountDeletionStatusRecord> & Record<string, unknown>)
              | undefined;
            if (!freshData || typeof freshData.status !== 'string') return false;
            // NEVER remove incomplete ('in_progress' | 'failed') deletion records, even if
            // a legacy record had numeric expiresAtMs or expiresAtTimestamp fields.
            if (freshData.status !== 'completed') {
              const sanitizedIncomplete: AccountDeletionStatusRecord = {
                status: freshData.status === 'failed' ? 'failed' : 'in_progress',
                leaseId: typeof freshData.leaseId === 'string' ? freshData.leaseId : null,
                leaseExpiresAtMs:
                  typeof freshData.leaseExpiresAtMs === 'number' ? freshData.leaseExpiresAtMs : 0,
                attemptCount:
                  typeof freshData.attemptCount === 'number' ? freshData.attemptCount : 1,
                lastStage:
                  typeof freshData.lastStage === 'string' ? freshData.lastStage : 'in_progress',
                startedAt:
                  typeof freshData.startedAt === 'string'
                    ? freshData.startedAt
                    : new Date(now).toISOString(),
                updatedAt:
                  typeof freshData.updatedAt === 'string'
                    ? freshData.updatedAt
                    : new Date(now).toISOString(),
                completedAt: null,
                expiresAtMs: null,
              };
              txSetSafe(tx, doc.ref, sanitizedIncomplete);
              return false;
            }
            if (typeof freshData.expiresAtMs === 'number' && freshData.expiresAtMs <= now) {
              tx.delete(doc.ref);
              return true;
            }
            return false;
          });
          if (deleted) deletedCount += 1;
        }
        return deletedCount;
      };

      const [
        deletedDynamicSessions,
        deletedCampaignSessions,
        deletedRateLimits,
        deletedUsageQuotas,
        deletedGuestEligibility,
        deletedAccountDeletionStatuses,
      ] = await Promise.all([
        deleteByQuery(db.collection('dynamicSessions').where('expiresAt', '<=', now), maxBatch),
        deleteByQuery(db.collection('campaignSessions').where('expiresAt', '<=', now), maxBatch),
        deleteByQuery(db.collection('rateLimits').where('expiresAtMs', '<=', now), maxBatch),
        deleteByQuery(
          db.collection('usageQuotas').where('expiresAt', '<=', now),
          maxBatch,
          new Set([globalDocId, globalFeedbackDocId])
        ),
        deleteByQuery(
          db.collection('guestEligibilityTokens').where('expiresAtMs', '<=', now),
          maxBatch
        ),
        cleanupCompletedAccountDeletions(),
      ]);
      return {
        deletedDynamicSessions,
        deletedCampaignSessions,
        deletedRateLimits,
        deletedUsageQuotas,
        deletedGuestEligibility,
        deletedAccountDeletionStatuses,
      };
    },
    async flush() {
      // Firestore writes commit atomically per operation
    },
  };

  try {
    await firestoreStore.healthCheck();
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
    const message = err instanceof Error ? err.message : String(err);
    const isPermissionDenied =
      code === '7' ||
      code === 'permission-denied' ||
      /PERMISSION_DENIED|Missing or insufficient permissions/i.test(message);
    const isNotFound =
      code === '5' || code === 'not-found' || /\bNOT_FOUND\b/i.test(message);

    if (isNotFound) {
      const attemptedDb = config.firebaseDatabaseId || '(default)';
      const isDefaultDbAttempt = !config.firebaseDatabaseId || config.firebaseDatabaseId === '(default)';
      if (isDefaultDbAttempt && !internalOpts?.retriedNamedDatabase) {
        const fbFallback = readFirebaseConfigFallback();
        const sameProject =
          !config.firebaseProjectId ||
          !fbFallback.projectId ||
          config.firebaseProjectId === fbFallback.projectId;
        if (
          sameProject &&
          fbFallback.firestoreDatabaseId &&
          fbFallback.firestoreDatabaseId !== '(default)'
        ) {
          console.warn(
            JSON.stringify({
              timestamp: new Date().toISOString(),
              severity: 'WARN',
              event: 'firestore_database_id_default_not_found_using_applet_config',
              projectId: config.firebaseProjectId || fbFallback.projectId || '(unset)',
              attemptedDatabaseId: attemptedDb,
              resolvedDatabaseId: fbFallback.firestoreDatabaseId,
              message:
                'Firestore database "(default)" was not found; retrying with the named database from firebase-applet-config.json. Update FIREBASE_DATABASE_ID in your deployment environment.',
            })
          );
          return createPersistenceStore(
            {
              ...config,
              firebaseProjectId: config.firebaseProjectId || fbFallback.projectId,
              firebaseDatabaseId: fbFallback.firestoreDatabaseId,
            },
            { retriedNamedDatabase: true }
          );
        }
      }
      throw new Error(
        `Firestore Admin SDK returned NOT_FOUND for project "${config.firebaseProjectId || '(unset)'}" database "${attemptedDb}". Verify FIREBASE_PROJECT_ID and FIREBASE_DATABASE_ID match an existing Firestore database.`
      );
    }

    if (isPermissionDenied) {
      if (config.isProduction && !config.allowLocalPersistenceInProduction) {
        throw new Error(
          `Firestore Admin SDK returned PERMISSION_DENIED in production for project "${config.firebaseProjectId || '(unset)'}" database "${config.firebaseDatabaseId || '(default)'}". Grant roles/datastore.user to the runtime service account before running with FIRESTORE_ADMIN_ENABLED=true. Refusing to silently fall back to local storage in production.`
        );
      }
      console.warn(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          severity: 'WARN',
          event: 'firestore_admin_starter_tier_fallback',
          projectId: config.firebaseProjectId || '(unset)',
          databaseId: config.firebaseDatabaseId || '(default)',
          message:
            'Server-side Firestore Admin SDK returned PERMISSION_DENIED (expected on Starter Tier projects without IAM). Falling back to local-atomic server persistence while client-side Firestore handles durable cloud sync.',
        })
      );
      return new LocalAtomicStore(config);
    }
    throw err;
  }

  return firestoreStore;
}
