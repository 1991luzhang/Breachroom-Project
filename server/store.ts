import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ServerConfig } from './config';
import {
  CAMPAIGN_ROOM_SPECS,
  type ServerRoomCompletionRecord,
  VALID_INTEL_IDS,
  calculateCampaignRoomScore,
  computeServerAchievements,
  getVerifiedCompletedRooms,
} from './campaignSpecs';
import type { ChallengeDifficulty, SubscriptionEntitlementRecord } from './entitlements';
import type {
  NetworkTopologyData,
  RubricCategoryAssessment,
  ScenarioRubricCategory,
} from './scenarioQuality';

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
  stepByStepExplanation: string[];
  keyEvidence: string[];
  cybersecurityConcepts: string[];
  defensiveRecommendations: string[];
}

export interface DynamicEvaluationPayload {
  sessionId: string;
  resultStatus?: EvaluationResultStatus;
  correct: boolean;
  scorePercent?: number;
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
  solutionBreakdown?: DynamicSolutionBreakdown | null;
  alreadySubmitted: boolean;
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
  recommendedReportSections?: string[];
  hints: [string, string, string];
  hintsRevealed: number;
  expectedAnswer: string;
  evaluationCriteria: string[];
  rubric?: ScenarioRubricCategory[];
  explanation: string;
  stepByStepExplanation?: string[];
  keyEvidenceSupportingSolution?: string[];
  cybersecurityConcepts?: string[];
  defensiveRecommendations?: string[];
  maxScore: number;
  attemptsUsed?: number;
  maxAttempts?: number;
  bestPointsAwarded?: number;
  bestScorePercent?: number;
  statsAttemptRecorded?: boolean;
  statsSolvedRecorded?: boolean;
  gaveUp?: boolean;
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
  status: CampaignSessionStatus;
  completedAt: number | null;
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
  totalTokens: number;
  expiresAt?: number;
  updatedAt: string;
}

export interface VerifiedLeaderboardEntry {
  uid: string;
  callsign: string;
  score: number;
  roomsCleared: number;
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
  unlockedAchievements: string[];
  readIntelIds: string[];
  migratedLocalAt: string | null;
  updatedAt: string;
}

export interface RevealHintResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked' | 'all_revealed';
  hintsRevealed?: number;
  revealedHints?: string[];
  hintPenalty?: number;
}

export interface BeginGradingResult {
  status: 'acquired' | 'not_found' | 'forbidden' | 'expired' | 'already_completed' | 'in_progress' | 'retry_exhausted';
  lockId?: string;
  session?: DynamicChallengeSession;
  cachedEvaluation?: DynamicEvaluationPayload;
}

export interface GiveUpSessionResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'in_progress';
  evaluation?: DynamicEvaluationPayload;
}

export interface StartCampaignSessionResult {
  status: 'ok' | 'locked' | 'invalid_room';
  session?: CampaignSession;
}

export interface CampaignHintResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked' | 'all_revealed';
  hintsRevealed?: number;
}

export interface CampaignMistakeResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked';
  mistakes?: number;
}

export interface CompleteVerifiedCampaignResult {
  status:
    | 'ok'
    | 'not_found'
    | 'forbidden'
    | 'room_mismatch'
    | 'expired'
    | 'already_completed'
    | 'locked'
    | 'invalid_solution';
  progress?: UserServerProgress;
  roomScore?: number;
  elapsedSeconds?: number;
  hintsUsed?: number;
  mistakes?: number;
  newlyUnlocked?: string[];
  leaderboardRank?: number | null;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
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
}

export interface PersistenceStore {
  readonly mode: 'local-atomic' | 'firestore-admin';
  healthCheck(): Promise<{ ok: boolean; mode: string }>;
  consumeRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  getUsageQuota(subjectKey: string): Promise<UsageQuotaRecord>;
  checkAndConsumeGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number,
    maxDailyFailed?: number
  ): Promise<QuotaCheckResult>;
  refundGenerationQuota(subjectKey: string, options?: { countAsFailure?: boolean }): Promise<void>;
  recordTokenUsage(subjectKey: string, tokens: number): Promise<void>;
  reserveGlobalGeminiAttemptBudget(
    limits: GlobalQuotaLimits,
    reserveTokens: number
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
  getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null>;
  getDynamicStats(subjectKey: string): Promise<DynamicChallengeStats>;
  createDynamicSession(session: DynamicChallengeSession): Promise<void>;
  getRecentSessionTitles(limit?: number): Promise<string[]>;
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
    lockId: string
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
  revealCampaignHint(sessionId: string, uid: string, nowMs?: number): Promise<CampaignHintResult>;
  recordCampaignMistake(sessionId: string, uid: string, nowMs?: number): Promise<CampaignMistakeResult>;
  completeVerifiedCampaignSession(params: {
    uid: string;
    roomId: number;
    sessionId: string;
    callsign?: string;
    solutionValid: boolean;
    nowMs?: number;
  }): Promise<CompleteVerifiedCampaignResult>;
  getUserProgress(uid: string): Promise<UserServerProgress | null>;
  markIntelRead(uid: string, intelId: string): Promise<UserServerProgress>;
  migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    completedRooms: Record<string, { elapsedSeconds: number; hintsUsed: number; mistakes?: number }>;
    readIntelIds: string[];
  }): Promise<{
    progress: UserServerProgress;
    importedRoomsCount: number;
    skippedRoomsCount: number;
    alreadyMigrated: boolean;
  }>;
  updateCallsignAndPublish(uid: string, callsign: string): Promise<{
    entries: VerifiedLeaderboardEntry[];
    rank: number | null;
    progress: UserServerProgress;
  }>;
  getLeaderboard(limit?: number): Promise<VerifiedLeaderboardEntry[]>;
  cleanupExpiredRecords(options?: { nowMs?: number; quotaRetentionDays?: number; maxBatch?: number }): Promise<CleanupResult>;
  flush(): Promise<void>;
}

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;
const GLOBAL_GEMINI_KEY = '__global_gemini__';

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

function sortLeaderboard(entries: VerifiedLeaderboardEntry[]): VerifiedLeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.roomsCleared !== a.roomsCleared) return b.roomsCleared - a.roomsCleared;
    if (b.score !== a.score) return b.score - a.score;
    return a.totalTimeSeconds - b.totalTimeSeconds;
  });
}

function summarizeProgressForLeaderboard(
  progress: UserServerProgress
): Omit<VerifiedLeaderboardEntry, 'verified'> & { verifiedRoomsCount: number } {
  const verifiedRooms = getVerifiedCompletedRooms(progress.completedRooms);
  const records = Object.values(verifiedRooms);
  return {
    uid: progress.uid,
    callsign: progress.callsign,
    score: records.reduce((sum, r) => sum + r.bestScore, 0),
    roomsCleared: records.length,
    totalTimeSeconds: records.reduce((sum, r) => sum + r.bestTimeSeconds, 0),
    hintsUsed: records.reduce((sum, r) => sum + r.hintsUsed, 0),
    achievementsUnlocked: progress.unlockedAchievements.length,
    updatedAt: new Date().toISOString(),
    verifiedRoomsCount: records.length,
  };
}

function isRoomUnlockedForProgress(completed: Record<number, ServerRoomCompletionRecord>, roomId: number): boolean {
  if (roomId === 1) return true;
  return completed[roomId - 1]?.verified === true || completed[roomId]?.verified === true;
}

function computeQuotaExpiryMs(nowMs: number, retentionDays: number): number {
  return nowMs + retentionDays * 86_400_000;
}

export function buildSessionSolutionBreakdown(
  session: DynamicChallengeSession
): DynamicSolutionBreakdown {
  const stepByStepExplanation =
    session.stepByStepExplanation && session.stepByStepExplanation.length > 0
      ? session.stepByStepExplanation
      : [
          session.explanation || `Authoritative finding: ${session.expectedAnswer}.`,
          ...session.evaluationCriteria.slice(0, 3),
        ];
  const keyEvidence =
    session.keyEvidenceSupportingSolution && session.keyEvidenceSupportingSolution.length > 0
      ? session.keyEvidenceSupportingSolution
      : session.evidence.slice(0, 4).map((ev) => `${ev.label} (${ev.category})`);
  const cybersecurityConcepts =
    session.cybersecurityConcepts && session.cybersecurityConcepts.length > 0
      ? session.cybersecurityConcepts
      : [session.domain, `${session.difficulty} Incident Analysis`];
  const defensiveRecommendations =
    session.defensiveRecommendations && session.defensiveRecommendations.length > 0
      ? session.defensiveRecommendations
      : session.evaluationCriteria.length > 0
      ? session.evaluationCriteria
      : [`Enforce defense-in-depth controls for ${session.domain}.`];

  return {
    correctSolution: session.expectedAnswer,
    stepByStepExplanation,
    keyEvidence,
    cybersecurityConcepts,
    defensiveRecommendations,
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
  const attemptsUsed = session.attemptsUsed ?? 0;
  const maxAttempts = session.maxAttempts ?? 3;
  return {
    sessionId: session.sessionId,
    resultStatus: prev?.resultStatus ?? 'incorrect',
    correct: false,
    scorePercent: prev?.scorePercent ?? 0,
    score: session.bestPointsAwarded ?? prev?.score ?? 0,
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
    solutionBreakdown: breakdown,
    alreadySubmitted: false,
  };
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
  private readonly recentTitles: string[] = [];

  private readonly files: {
    sessions: string;
    campaignSessions: string;
    quotas: string;
    dynamicStats: string;
    entitlements: string;
    users: string;
    leaderboard: string;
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

  private hydrateFromDisk(): void {
    const now = Date.now();
    const rawSessions = this.readJsonFile<DynamicChallengeSession[]>(this.files.sessions, []);
    for (const s of rawSessions) {
      if (s && typeof s.sessionId === 'string' && s.expiresAt > now) {
        if (s.status === 'grading') {
          s.status = 'failed';
          s.gradingStartedAt = null;
          s.gradingLockExpiresAt = null;
          s.gradingLockId = null;
        } else {
          s.gradingLockExpiresAt = s.gradingLockExpiresAt ?? null;
          s.gradingLockId = s.gradingLockId ?? null;
        }
        this.sessions.set(s.sessionId, s);
      }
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

  async getUsageQuota(subjectKey: string): Promise<UsageQuotaRecord> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys();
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

      if (dailyUsed >= dailyLimit) {
        return {
          allowed: false,
          reason: `Daily challenge limit reached (${dailyLimit}/day).`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
          monthlyLimit,
        };
      }

      if (monthlyUsed >= monthlyLimit) {
        return {
          allowed: false,
          reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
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

  async reserveGlobalGeminiAttemptBudget(
    limits: GlobalQuotaLimits,
    reserveTokens: number
  ): Promise<GlobalBudgetReservationResult> {
    const normalizedReserve = Number.isFinite(reserveTokens)
      ? Math.max(0, Math.round(reserveTokens))
      : 0;
    return this.runWithLock(`quota:${GLOBAL_GEMINI_KEY}`, () => {
      const now = Date.now();
      const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
      const prev = this.quotas.get(GLOBAL_GEMINI_KEY);
      const dailyRequests = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const monthlyRequests = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;
      const dailyTokens = prev && prev.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0;
      const monthlyTokens = prev && prev.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0;
      const reservedDaily = prev && prev.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
      const reservedMonthly = prev && prev.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;

      if (dailyRequests >= limits.dailyRequestLimit) {
        return {
          allowed: false,
          reason: 'Application-wide daily AI request ceiling reached. Please try again tomorrow.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }
      if (monthlyRequests >= limits.monthlyRequestLimit) {
        return {
          allowed: false,
          reason: 'Application-wide monthly AI request ceiling reached.',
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

      if (effectiveDaily + reserveDaily > limits.dailyTokenLimit) {
        return {
          allowed: false,
          reason: 'Application-wide daily AI token ceiling reached. Please try again tomorrow.',
          reservedDailyTokens: 0,
          reservedMonthlyTokens: 0,
          dailyRequests,
          monthlyRequests,
          dailyTokens,
          monthlyTokens,
        };
      }
      if (effectiveMonthly + reserveMonthly > limits.monthlyTokenLimit) {
        return {
          allowed: false,
          reason: 'Application-wide monthly AI token ceiling reached.',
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

  async getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null> {
    return this.entitlements.get(uid) ?? null;
  }

  async getDynamicStats(subjectKey: string): Promise<DynamicChallengeStats> {
    return this.dynamicStats.get(subjectKey) ?? emptyDynamicStats();
  }

  async createDynamicSession(session: DynamicChallengeSession): Promise<void> {
    await this.runWithLock('sessions:global', () => {
      this.pruneSessions();
      this.sessions.set(session.sessionId, session);
      this.recentTitles.push(session.title);
      if (this.recentTitles.length > 20) this.recentTitles.shift();
      this.persistSessions();
    });
  }

  async getRecentSessionTitles(limit = 6): Promise<string[]> {
    return this.recentTitles.slice(-limit);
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
      const attemptsUsed = (session.attemptsUsed ?? 0) + 1;
      const maxAttempts = session.maxAttempts ?? 3;
      const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed);
      const isFinal = Boolean(evaluation.correct) || attemptsRemaining === 0;
      const subjectKey = `${ownerType}:${ownerId}`;
      const { nextStats, nextBestScorePercent } = applyDynamicStatsForEvaluation(
        this.dynamicStats.get(subjectKey),
        session,
        evaluation
      );

      session.attemptsUsed = attemptsUsed;
      session.maxAttempts = maxAttempts;
      session.bestPointsAwarded = Math.max(session.bestPointsAwarded ?? 0, evaluation.score);
      session.bestScorePercent = nextBestScorePercent;
      session.statsAttemptRecorded = true;
      session.statsSolvedRecorded = Boolean(session.statsSolvedRecorded || evaluation.correct);
      session.status = isFinal ? 'completed' : 'active';
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;
      session.cachedEvaluation = {
        ...evaluation,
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
      this.persistSessions();
      this.persistDynamicStats();
      return true;
    });
  }

  async failSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    lockId: string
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
      session.status = 'failed';
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;
      session.retryCount += 1;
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

      const subjectKey = `${ownerType}:${ownerId}`;
      const nextStats = applyDynamicStatsForSolutionView(
        this.dynamicStats.get(subjectKey),
        session,
        nowMs
      );
      session.status = 'completed';
      session.gaveUp = true;
      session.statsAttemptRecorded = true;
      session.gradingStartedAt = null;
      session.gradingLockExpiresAt = null;
      session.gradingLockId = null;
      const evaluation = buildGiveUpEvaluation(session);
      session.cachedEvaluation = evaluation;
      this.dynamicStats.set(subjectKey, nextStats);
      this.persistSessions();
      this.persistDynamicStats();
      return { status: 'ok', evaluation };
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
      updatedAt: new Date().toISOString(),
    };
    this.users.set(uid, created);
    return created;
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

      this.pruneCampaignSessions(nowMs);
      const session: CampaignSession = {
        sessionId: crypto.randomUUID(),
        uid,
        roomId,
        startedAt: nowMs,
        expiresAt: nowMs + sessionTtlMs,
        hintsRevealed: 0,
        mistakes: 0,
        status: 'active',
        completedAt: null,
      };
      this.campaignSessions.set(session.sessionId, session);
      this.persistCampaignSessions();
      return { status: 'ok', session: { ...session } };
    });
  }

  async revealCampaignHint(
    sessionId: string,
    uid: string,
    nowMs = Date.now()
  ): Promise<CampaignHintResult> {
    return this.runWithLock(`cs:${sessionId}`, () => {
      const session = this.campaignSessions.get(sessionId);
      if (!session) return { status: 'not_found' };
      if (session.uid !== uid) return { status: 'forbidden' };
      if (session.expiresAt <= nowMs) {
        this.campaignSessions.delete(sessionId);
        this.persistCampaignSessions();
        return { status: 'expired' };
      }
      if (session.status === 'completed') {
        return { status: 'locked', hintsRevealed: session.hintsRevealed };
      }
      if (session.hintsRevealed >= 3) {
        return { status: 'all_revealed', hintsRevealed: 3 };
      }
      session.hintsRevealed += 1;
      this.persistCampaignSessions();
      return { status: 'ok', hintsRevealed: session.hintsRevealed };
    });
  }

  async recordCampaignMistake(
    sessionId: string,
    uid: string,
    nowMs = Date.now()
  ): Promise<CampaignMistakeResult> {
    return this.runWithLock(`cs:${sessionId}`, () => {
      const session = this.campaignSessions.get(sessionId);
      if (!session) return { status: 'not_found' };
      if (session.uid !== uid) return { status: 'forbidden' };
      if (session.expiresAt <= nowMs) {
        this.campaignSessions.delete(sessionId);
        this.persistCampaignSessions();
        return { status: 'expired' };
      }
      if (session.status === 'completed') {
        return { status: 'locked', mistakes: session.mistakes };
      }
      session.mistakes = Math.min(50, session.mistakes + 1);
      this.persistCampaignSessions();
      return { status: 'ok', mistakes: session.mistakes };
    });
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

        if (!solutionValid) {
          session.mistakes = Math.min(50, session.mistakes + 1);
          this.persistCampaignSessions();
          return { status: 'invalid_solution', mistakes: session.mistakes };
        }

        // Authoritative elapsed time, hintsRevealed, and mistakes derived strictly server-side
        const elapsedSeconds = Math.min(86_400, Math.max(1, Math.round((nowMs - session.startedAt) / 1000)));
        const hintsUsed = Math.min(3, Math.max(0, session.hintsRevealed));
        const mistakes = Math.min(50, Math.max(0, session.mistakes));

        session.status = 'completed';
        session.completedAt = nowMs;
        this.persistCampaignSessions();

        if (callsign && isValidCallsign(callsign)) {
          profile.callsign = callsign.trim();
        }

        const roomScore = calculateCampaignRoomScore({
          roomId,
          elapsedSeconds,
          hintsUsed,
          mistakes,
        });

        const prev = profile.completedRooms[roomId];
        const prevVerified = prev && prev.verified === true;
        profile.completedRooms[roomId] = {
          roomId,
          bestScore: prevVerified ? Math.max(prev.bestScore, roomScore) : roomScore,
          bestTimeSeconds: prevVerified ? Math.min(prev.bestTimeSeconds, elapsedSeconds) : elapsedSeconds,
          hintsUsed: prevVerified ? Math.min(prev.hintsUsed, hintsUsed) : hintsUsed,
          attempts: (prevVerified ? prev.attempts : 0) + 1,
          completedAt: new Date(nowMs).toISOString(),
          verified: true,
        };

        const prevAch = new Set(profile.unlockedAchievements);
        const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
          roomId,
          elapsedSeconds,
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

        let leaderboardRank: number | null = null;
        if (isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            const entry: VerifiedLeaderboardEntry = {
              ...lbFields,
              verified: true,
            };
            this.leaderboard.set(profile.uid, entry);
            this.persistLeaderboard();
            const sorted = sortLeaderboard(Array.from(this.leaderboard.values()));
            const idx = sorted.findIndex((e) => e.uid === profile.uid);
            leaderboardRank = idx >= 0 ? idx + 1 : null;
          }
        }

        return {
          status: 'ok',
          progress: { ...profile },
          roomScore,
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
    return this.users.get(uid) ?? null;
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
      return { ...profile };
    });
  }

  async migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    completedRooms: Record<string, { elapsedSeconds: number; hintsUsed: number; mistakes?: number }>;
    readIntelIds: string[];
  }) {
    return this.runWithLock(`user:${params.uid}`, () => {
      const profile = this.getOrCreateUser(params.uid);
      if (profile.migratedLocalAt) {
        return {
          progress: { ...profile },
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

        const elapsed = Number(item.elapsedSeconds);
        const hints = Number(item.hintsUsed ?? 0);
        const mistakes = Number(item.mistakes ?? 0);
        if (!Number.isFinite(elapsed) || elapsed < 1 || elapsed > 86_400) {
          skippedRoomsCount += 1;
          continue;
        }

        const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
        const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
        const serverScore = calculateCampaignRoomScore({
          roomId,
          elapsedSeconds: elapsed,
          hintsUsed: safeHints,
          mistakes: safeMistakes,
        });

        // Migrated local rooms remain unlocked for UX convenience, but explicitly unverified
        // so they never contaminate the competitive global leaderboard.
        profile.completedRooms[roomId] = {
          roomId,
          bestScore: serverScore,
          bestTimeSeconds: Math.round(elapsed),
          hintsUsed: safeHints,
          attempts: 1,
          completedAt: new Date().toISOString(),
          verified: false,
        };
        importedRoomsCount += 1;
      }

      for (const intelId of params.readIntelIds) {
        if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
          profile.readIntelIds.push(intelId);
        }
      }

      profile.unlockedAchievements = computeServerAchievements(
        profile.completedRooms,
        profile.readIntelIds
      );
      profile.migratedLocalAt = new Date().toISOString();
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      // Only publish to leaderboard if verified server-validated rooms exist
      if (isValidCallsign(profile.callsign)) {
        const summary = summarizeProgressForLeaderboard(profile);
        if (summary.verifiedRoomsCount > 0) {
          const { verifiedRoomsCount: _unused, ...lbFields } = summary;
          this.leaderboard.set(profile.uid, {
            ...lbFields,
            verified: true,
          });
          this.persistLeaderboard();
        }
      }

      return {
        progress: { ...profile },
        importedRoomsCount,
        skippedRoomsCount,
        alreadyMigrated: false,
      };
    });
  }

  async updateCallsignAndPublish(uid: string, callsign: string) {
    return this.runWithLock(`user:${uid}`, () => {
      const cleanCallsign = callsign.trim();
      const profile = this.getOrCreateUser(uid);
      profile.callsign = cleanCallsign;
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

      const sorted = sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, 100);
      const idx = sorted.findIndex((e) => e.uid === uid);
      return {
        entries: sorted,
        rank: idx >= 0 ? idx + 1 : null,
        progress: { ...profile },
      };
    });
  }

  async getLeaderboard(limit = 100): Promise<VerifiedLeaderboardEntry[]> {
    return sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, limit);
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
        if (key === GLOBAL_GEMINI_KEY) continue;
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

    return {
      deletedDynamicSessions,
      deletedCampaignSessions,
      deletedRateLimits,
      deletedUsageQuotas,
    };
  }

  async flush(): Promise<void> {
    this.persistSessions();
    this.persistCampaignSessions();
    this.persistQuotas();
    this.persistDynamicStats();
    this.persistUsers();
    this.persistLeaderboard();
  }
}

/**
 * Cloud Run multi-instance Firestore store using atomic transactions.
 * Activated ONLY when FIRESTORE_ADMIN_ENABLED=true on a user-owned GCP project
 * where the runtime service account has roles/datastore.user IAM permissions.
 */
export async function createPersistenceStore(config: ServerConfig): Promise<PersistenceStore> {
  if (!config.firestoreAdminEnabled) {
    return new LocalAtomicStore(config);
  }

  const { getApp, getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.firebaseProjectId || undefined });
  const db =
    config.firebaseDatabaseId && config.firebaseDatabaseId !== '(default)'
      ? getFirestore(app, config.firebaseDatabaseId)
      : getFirestore(app);

  const deleteByQuery = async (
    query: FirebaseFirestore.Query,
    maxBatch: number,
    skipDocId?: string
  ): Promise<number> => {
    const snap = await query.limit(maxBatch).get();
    if (snap.empty) return 0;
    const batch = db.batch();
    let count = 0;
    for (const doc of snap.docs) {
      if (skipDocId && doc.id === skipDocId) continue;
      batch.delete(doc.ref);
      count += 1;
    }
    if (count > 0) {
      await batch.commit();
    }
    return count;
  };

  const globalDocId = crypto.createHash('sha256').update(GLOBAL_GEMINI_KEY).digest('hex');

  const firestoreStore: PersistenceStore = {
    mode: 'firestore-admin',
    async healthCheck() {
      await db.collection('systemHealth').doc('ping').get();
      return { ok: true, mode: 'firestore-admin' };
    },
    async consumeRateLimit(bucketKey, limit, windowMs) {
      const ref = db.collection('rateLimits').doc(crypto.createHash('sha256').update(bucketKey).digest('hex'));
      return db.runTransaction(async (tx) => {
        const now = Date.now();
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
    async getUsageQuota(subjectKey) {
      const { dailyDate, monthlyDate } = getDateKeys();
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
    async checkAndConsumeGenerationQuota(
      subjectKey,
      dailyLimit,
      monthlyLimit,
      maxDailyFailed = config.maxDailyFailedGenerations
    ) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const dailyFailed = prev?.dailyDate === dailyDate ? prev.dailyFailedCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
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
        if (dailyUsed >= dailyLimit) {
          return {
            allowed: false,
            reason: `Daily challenge limit reached (${dailyLimit}/day).`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
            monthlyLimit,
          };
        }
        if (monthlyUsed >= monthlyLimit) {
          return {
            allowed: false,
            reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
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
      const countAsFailure = options.countAsFailure !== false;
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const now = Date.now();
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
      const rounded = Math.round(tokens);
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const now = Date.now();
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
    async reserveGlobalGeminiAttemptBudget(limits, reserveTokens) {
      const normalizedReserve = Number.isFinite(reserveTokens)
        ? Math.max(0, Math.round(reserveTokens))
        : 0;
      const ref = db.collection('usageQuotas').doc(globalDocId);
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        const { dailyDate, monthlyDate } = getDateKeys(new Date(now));
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyRequests = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const monthlyRequests = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        const dailyTokens = prev?.dailyDate === dailyDate ? prev.dailyTokens ?? 0 : 0;
        const monthlyTokens = prev?.monthlyDate === monthlyDate ? prev.monthlyTokens ?? 0 : 0;
        const reservedDaily = prev?.dailyDate === dailyDate ? prev.reservedDailyTokens ?? 0 : 0;
        const reservedMonthly = prev?.monthlyDate === monthlyDate ? prev.reservedMonthlyTokens ?? 0 : 0;

        if (dailyRequests >= limits.dailyRequestLimit) {
          return {
            allowed: false,
            reason: 'Application-wide daily AI request ceiling reached. Please try again tomorrow.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }
        if (monthlyRequests >= limits.monthlyRequestLimit) {
          return {
            allowed: false,
            reason: 'Application-wide monthly AI request ceiling reached.',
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

        if (effectiveDaily + reserveDaily > limits.dailyTokenLimit) {
          return {
            allowed: false,
            reason: 'Application-wide daily AI token ceiling reached. Please try again tomorrow.',
            reservedDailyTokens: 0,
            reservedMonthlyTokens: 0,
            dailyRequests,
            monthlyRequests,
            dailyTokens,
            monthlyTokens,
          };
        }
        if (effectiveMonthly + reserveMonthly > limits.monthlyTokenLimit) {
          return {
            allowed: false,
            reason: 'Application-wide monthly AI token ceiling reached.',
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
      await ref.set({
        ...session,
        expiresAtTimestamp: new Date(session.expiresAt),
      });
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
        .filter((d) => typeof d.expiresAt === 'number' && d.expiresAt > now && typeof d.title === 'string')
        .map((d) => d.title as string)
        .slice(0, limit);
    },
    async revealDynamicHint(sessionId, ownerType, ownerId) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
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
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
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
      const ref = db.collection('dynamicSessions').doc(sessionId);
      const subjectKey = `${ownerType}:${ownerId}`;
      const statsDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const statsRef = db.collection('dynamicStats').doc(statsDocId);
      return db.runTransaction(async (tx) => {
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
        const prevStats = statsSnap.exists ? (statsSnap.data() as DynamicChallengeStats) : undefined;
        const { nextStats, nextBestScorePercent } = applyDynamicStatsForEvaluation(
          prevStats,
          session,
          evaluation
        );
        const attemptsUsed = (session.attemptsUsed ?? 0) + 1;
        const maxAttempts = session.maxAttempts ?? 3;
        const attemptsRemaining = Math.max(0, maxAttempts - attemptsUsed);
        const isFinal = Boolean(evaluation.correct) || attemptsRemaining === 0;
        const bestPointsAwarded = Math.max(session.bestPointsAwarded ?? 0, evaluation.score);
        const cachedEvaluation: DynamicEvaluationPayload = {
          ...evaluation,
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
        tx.update(ref, {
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
        tx.set(statsRef, nextStats);
        return true;
      });
    },
    async failSessionGrading(sessionId, ownerType, ownerId, lockId) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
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
        tx.update(ref, {
          status: 'failed',
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          retryCount: (session.retryCount ?? 0) + 1,
        });
        return true;
      });
    },
    async giveUpDynamicSession(sessionId, ownerType, ownerId, nowMs = Date.now()) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      const subjectKey = `${ownerType}:${ownerId}`;
      const statsDocId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const statsRef = db.collection('dynamicStats').doc(statsDocId);
      return db.runTransaction(async (tx) => {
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
        const prevStats = statsSnap.exists ? (statsSnap.data() as DynamicChallengeStats) : undefined;
        const nextStats = applyDynamicStatsForSolutionView(prevStats, session, nowMs);
        const evaluation = buildGiveUpEvaluation(session);
        tx.update(ref, {
          status: 'completed',
          gaveUp: true,
          statsAttemptRecorded: true,
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          cachedEvaluation: evaluation,
        });
        tx.set(statsRef, nextStats);
        return { status: 'ok', evaluation };
      });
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
      const userSnap = await userRef.get();
      const profile = userSnap.exists ? (userSnap.data() as UserServerProgress) : null;
      const completed = profile?.completedRooms ?? {};
      if (!isRoomUnlockedForProgress(completed, roomId)) {
        return { status: 'locked' };
      }
      const session: CampaignSession = {
        sessionId: crypto.randomUUID(),
        uid,
        roomId,
        startedAt: nowMs,
        expiresAt: nowMs + sessionTtlMs,
        hintsRevealed: 0,
        mistakes: 0,
        status: 'active',
        completedAt: null,
      };
      await db.collection('campaignSessions').doc(session.sessionId).set({
        ...session,
        expiresAtTimestamp: new Date(session.expiresAt),
      });
      return { status: 'ok', session };
    },
    async revealCampaignHint(sessionId, uid, nowMs = Date.now()) {
      const ref = db.collection('campaignSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as CampaignSession;
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', hintsRevealed: session.hintsRevealed };
        }
        if (session.hintsRevealed >= 3) {
          return { status: 'all_revealed', hintsRevealed: 3 };
        }
        const nextHints = session.hintsRevealed + 1;
        tx.update(ref, { hintsRevealed: nextHints });
        return { status: 'ok', hintsRevealed: nextHints };
      });
    },
    async recordCampaignMistake(sessionId, uid, nowMs = Date.now()) {
      const ref = db.collection('campaignSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as CampaignSession;
        if (session.uid !== uid) return { status: 'forbidden' };
        if (session.expiresAt <= nowMs) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.status === 'completed') {
          return { status: 'locked', mistakes: session.mistakes };
        }
        const nextMistakes = Math.min(50, (session.mistakes ?? 0) + 1);
        tx.update(ref, { mistakes: nextMistakes });
        return { status: 'ok', mistakes: nextMistakes };
      });
    },
    async completeVerifiedCampaignSession({
      uid,
      roomId,
      sessionId,
      callsign,
      solutionValid,
      nowMs = Date.now(),
    }) {
      const sessionRef = db.collection('campaignSessions').doc(sessionId);
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);

      const txResult = await db.runTransaction(async (tx): Promise<CompleteVerifiedCampaignResult> => {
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

        if (!solutionValid) {
          const nextMistakes = Math.min(50, (session.mistakes ?? 0) + 1);
          tx.update(sessionRef, { mistakes: nextMistakes });
          return { status: 'invalid_solution', mistakes: nextMistakes };
        }

        const elapsedSeconds = Math.min(86_400, Math.max(1, Math.round((nowMs - session.startedAt) / 1000)));
        const hintsUsed = Math.min(3, Math.max(0, session.hintsRevealed ?? 0));
        const mistakes = Math.min(50, Math.max(0, session.mistakes ?? 0));

        tx.update(sessionRef, { status: 'completed', completedAt: nowMs });

        if (callsign && isValidCallsign(callsign)) {
          profile.callsign = callsign.trim();
        }
        const roomScore = calculateCampaignRoomScore({
          roomId,
          elapsedSeconds,
          hintsUsed,
          mistakes,
        });
        const prev = profile.completedRooms[roomId];
        const prevVerified = prev && prev.verified === true;
        profile.completedRooms[roomId] = {
          roomId,
          bestScore: prevVerified ? Math.max(prev.bestScore, roomScore) : roomScore,
          bestTimeSeconds: prevVerified ? Math.min(prev.bestTimeSeconds, elapsedSeconds) : elapsedSeconds,
          hintsUsed: prevVerified ? Math.min(prev.hintsUsed, hintsUsed) : hintsUsed,
          attempts: (prevVerified ? prev.attempts : 0) + 1,
          completedAt: new Date(nowMs).toISOString(),
          verified: true,
        };
        const prevAch = new Set(profile.unlockedAchievements);
        const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
          roomId,
          elapsedSeconds,
          hintsUsed,
          mistakes,
        });
        for (const a of prevAch) {
          if (!nextAch.includes(a)) nextAch.push(a);
        }
        profile.unlockedAchievements = nextAch;
        profile.updatedAt = new Date(nowMs).toISOString();
        tx.set(userRef, profile);

        if (isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            tx.set(lbRef, { ...lbFields, verified: true });
          }
        }

        return {
          status: 'ok',
          progress: profile,
          roomScore,
          elapsedSeconds,
          hintsUsed,
          mistakes,
          newlyUnlocked: nextAch.filter((a) => !prevAch.has(a)),
        };
      });

      if (txResult.status !== 'ok' || !txResult.progress || !isValidCallsign(txResult.progress.callsign)) {
        return txResult;
      }
      const entries = await firestoreStore.getLeaderboard(100);
      const idx = entries.findIndex((e) => e.uid === uid);
      return { ...txResult, leaderboardRank: idx >= 0 ? idx + 1 : null };
    },
    async getUserProgress(uid) {
      const snap = await db.collection('userCampaignProgress').doc(uid).get();
      return snap.exists ? (snap.data() as UserServerProgress) : null;
    },
    async markIntelRead(uid, intelId) {
      const ref = db.collection('userCampaignProgress').doc(uid);
      return db.runTransaction(async (tx) => {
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
        return profile;
      });
    },
    async migrateLocalProgress(params) {
      const userRef = db.collection('userCampaignProgress').doc(params.uid);
      const lbRef = db.collection('leaderboard').doc(params.uid);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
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
            progress: profile,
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
          const elapsed = Number(item.elapsedSeconds);
          const hints = Number(item.hintsUsed ?? 0);
          const mistakes = Number(item.mistakes ?? 0);
          if (!Number.isFinite(elapsed) || elapsed < 1 || elapsed > 86_400) {
            skippedRoomsCount += 1;
            continue;
          }
          const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
          const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
          profile.completedRooms[roomId] = {
            roomId,
            bestScore: calculateCampaignRoomScore({
              roomId,
              elapsedSeconds: elapsed,
              hintsUsed: safeHints,
              mistakes: safeMistakes,
            }),
            bestTimeSeconds: Math.round(elapsed),
            hintsUsed: safeHints,
            attempts: 1,
            completedAt: new Date().toISOString(),
            verified: false,
          };
          importedRoomsCount += 1;
        }
        for (const intelId of params.readIntelIds) {
          if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
            profile.readIntelIds.push(intelId);
          }
        }
        profile.unlockedAchievements = computeServerAchievements(profile.completedRooms, profile.readIntelIds);
        profile.migratedLocalAt = new Date().toISOString();
        profile.updatedAt = new Date().toISOString();
        tx.set(userRef, profile);
        if (isValidCallsign(profile.callsign)) {
          const summary = summarizeProgressForLeaderboard(profile);
          if (summary.verifiedRoomsCount > 0) {
            const { verifiedRoomsCount: _unused, ...lbFields } = summary;
            tx.set(lbRef, { ...lbFields, verified: true });
          }
        }
        return { progress: profile, importedRoomsCount, skippedRoomsCount, alreadyMigrated: false };
      });
    },
    async updateCallsignAndPublish(uid, callsign) {
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);
      const profile = await db.runTransaction(async (tx) => {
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
              updatedAt: new Date().toISOString(),
            };
        current.callsign = callsign.trim();
        current.updatedAt = new Date().toISOString();
        tx.set(userRef, current);
        const summary = summarizeProgressForLeaderboard(current);
        if (summary.verifiedRoomsCount > 0) {
          const { verifiedRoomsCount: _unused, ...lbFields } = summary;
          tx.set(lbRef, { ...lbFields, verified: true });
        } else {
          tx.delete(lbRef);
        }
        return current;
      });
      const entries = await firestoreStore.getLeaderboard(100);
      const idx = entries.findIndex((e) => e.uid === uid);
      return { entries, rank: idx >= 0 ? idx + 1 : null, progress: profile };
    },
    async getLeaderboard(limit = 100) {
      const snap = await db
        .collection('leaderboard')
        .orderBy('roomsCleared', 'desc')
        .orderBy('score', 'desc')
        .orderBy('totalTimeSeconds', 'asc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.data() as VerifiedLeaderboardEntry);
    },
    async cleanupExpiredRecords(options = {}) {
      const now = options.nowMs ?? Date.now();
      const maxBatch = Math.min(500, Math.max(1, options.maxBatch ?? 200));
      const [deletedDynamicSessions, deletedCampaignSessions, deletedRateLimits, deletedUsageQuotas] =
        await Promise.all([
          deleteByQuery(db.collection('dynamicSessions').where('expiresAt', '<=', now), maxBatch),
          deleteByQuery(db.collection('campaignSessions').where('expiresAt', '<=', now), maxBatch),
          deleteByQuery(db.collection('rateLimits').where('expiresAtMs', '<=', now), maxBatch),
          deleteByQuery(db.collection('usageQuotas').where('expiresAt', '<=', now), maxBatch, globalDocId),
        ]);
      return {
        deletedDynamicSessions,
        deletedCampaignSessions,
        deletedRateLimits,
        deletedUsageQuotas,
      };
    },
    async flush() {
      // Firestore writes commit atomically per operation
    },
  };

  return firestoreStore;
}
