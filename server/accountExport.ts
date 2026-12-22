import {
  ACADEMY_TOPIC_BY_SLUG,
  type AcademyTopicSlug,
} from '../shared/academy';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  MINIMUM_AGE_REQUIREMENT,
  isAcceptanceCurrent,
  type UserLegalAcceptanceRecord,
} from '../shared/eligibility';
import type { AuthenticatedUser } from './auth';
import type { CampaignRoomOutcome, ServerRoomCompletionRecord } from './campaignSpecs';
import type { ServerConfig } from './config';
import {
  getQuotaResetWindows,
  resolveEffectiveEntitlement,
  type ChallengeDifficulty,
  type SubscriptionEntitlementRecord,
  type SubscriptionStatus,
  type SubscriptionTier,
} from './entitlements';
import {
  resolveEffectiveDynamicDraft,
  type ActiveCampaignRoomState,
  type CampaignRoomDraftSlots,
  type CampaignRoomSavedDraftRecord,
  type DynamicChallengeStats,
  type DynamicEvaluationPayload,
  type DynamicRunMode,
  type EvaluationResultStatus,
  type SavedChallengeAttemptRecord,
  type SavedChallengeSource,
  type SavedChallengeStatus,
  type SavedInvestigationDraft,
  type UsageQuotaRecord,
  type UserSavedChallengeEntry,
  type UserServerProgress,
  type VerifiedLeaderboardEntry,
} from './store';

export const ACCOUNT_EXPORT_SCHEMA_VERSION = '1.0' as const;

export interface RawFirestoreUserAccountProfile {
  publicCallsign: string | null;
  publicCreatedAt: unknown;
  publicUpdatedAt: unknown;
  privateDisplayName: string | null;
  privateDisplayNameSource: 'provider' | 'custom' | null;
  privateCreatedAt: unknown;
  privateUpdatedAt: unknown;
}

export interface RawFirestoreCampaignMirror {
  unlockedAchievements: string[];
  readIntelIds: string[];
  muted: boolean | null;
  updatedAt: unknown;
  rooms: Record<string, unknown>[];
}

export interface RawFirestoreTutorThreadExport {
  docId: string;
  data: Record<string, unknown>;
  messages: Array<{ docId: string; data: Record<string, unknown> }>;
}

export interface RawStoreUserExportData {
  persistenceMode: 'local-atomic' | 'firestore-admin';
  firestoreAccountProfile: RawFirestoreUserAccountProfile | null;
  legalAcceptance: (UserLegalAcceptanceRecord & { createdAt?: unknown }) | null;
  campaignProgress: UserServerProgress | null;
  firestoreCampaignMirror: RawFirestoreCampaignMirror | null;
  academyProgressDocs: Array<{ docId: string; data: Record<string, unknown> }> | null;
  dynamicStats: DynamicChallengeStats;
  savedChallenges: UserSavedChallengeEntry[];
  dynamicAttempts: SavedChallengeAttemptRecord[];
  tutorThreads: RawFirestoreTutorThreadExport[] | null;
  leaderboardEntry: VerifiedLeaderboardEntry | null;
  leaderboardRank: number | null;
  totalRankedPlayers: number;
  entitlementRecord: SubscriptionEntitlementRecord | null;
  dynamicGenerationQuota: UsageQuotaRecord;
  aiAssistantQuota: UsageQuotaRecord;
}

export interface ExportedCampaignCompletion {
  roomId: number;
  outcome: CampaignRoomOutcome;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  evaluatedAttempts: number | null;
  firstAttemptSuccess: boolean;
  forfeited: boolean;
  verified: boolean;
  completedAt: string | null;
}

export interface ExportedCampaignActiveRoom {
  roomId: number;
  attemptsUsed: number;
  hintsRevealed: number;
  startedAt: string | null;
}

export interface ExportedCampaignDraft {
  roomId: number;
  isReplay: boolean;
  completed: boolean;
  puzzleState: Record<string, unknown>;
  notes: string | null;
  hintsRevealed: number | null;
  attemptsUsed: number | null;
  updatedAt: string | null;
}

export interface ExportedCampaignRoomDraftSlots {
  roomId: number;
  officialDraft: ExportedCampaignDraft | null;
  replayDraft: ExportedCampaignDraft | null;
}

export interface ExportedAcademyAttempt {
  attemptNumber: number;
  scorePercent: number;
  passed: boolean;
  submittedAt: string | null;
  answers: Record<string, string | string[]>;
  practiceMode: boolean;
}

export interface ExportedAcademyDraft {
  answers: Record<string, string | string[]>;
  notes: string;
  bookmarkedEvidenceIds: string[];
  markedLines: Record<string, number[]>;
  practiceMode: boolean;
  optionOrderByField: Record<string, string[]> | null;
  updatedAt: string | null;
}

export interface ExportedAcademyRecord {
  challengeId: string;
  topicSlug: AcademyTopicSlug;
  status: 'not_started' | 'in_progress' | 'completed';
  completed: boolean;
  solutionViewed: boolean;
  favorite: boolean;
  attemptsCount: number;
  bestScorePercent: number;
  firstAttempt: ExportedAcademyAttempt | null;
  bestAttempt: ExportedAcademyAttempt | null;
  latestAttempt: ExportedAcademyAttempt | null;
  revealedHintIndexes: number[];
  draft: ExportedAcademyDraft;
  lastPlayedAt: string | null;
  firstCompletedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface ExportedDynamicDraft {
  answer: string;
  answerFormat: 'selection';
  selectedAnswers: Record<string, string | string[]>;
  optionOrderByField: Record<string, string[]> | null;
  notes: string;
  bookmarkedEvidenceIds: string[];
  markedLines: Record<string, number[]>;
  elapsedSeconds: number | null;
  playMode: 'learning' | 'timed' | null;
  completed: boolean;
  revision: number | null;
  updatedAt: string | null;
}

export interface ExportedDynamicEvaluationSummary {
  resultStatus: EvaluationResultStatus | null;
  correct: boolean;
  scorePercent: number | null;
  passingScorePercent: number | null;
  score: number;
  pointsAwarded: number;
  maxScore: number;
  hintsUsed: number;
  hintPenalty: number;
  attemptsUsed: number | null;
  maxAttempts: number | null;
  completed: boolean;
  gaveUp: boolean;
  isReplay: boolean;
  unrankedPractice: boolean;
}

export interface ExportedDynamicSavedChallenge {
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
  generatedAt: string | null;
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
  lastPlayedAt: string | null;
  completedAt: string | null;
  lastSubmittedAnswer: string | null;
  draftState: ExportedDynamicDraft | null;
  latestEvaluation: ExportedDynamicEvaluationSummary | null;
}

export interface ExportedDynamicAttempt {
  attemptId: string;
  challengeId: string;
  runMode: DynamicRunMode;
  attemptNumber: number;
  submittedAnswer: string;
  evaluation: ExportedDynamicEvaluationSummary | null;
  createdAt: string | null;
}

export interface ExportedTutorMessage {
  messageId: string;
  role: 'user' | 'assistant';
  text: string;
  mode: 'active_learning' | 'post_completion';
  selectedEvidence: {
    artifactId: string;
    label: string;
    lineNumber?: number;
  } | null;
  createdAt: string | null;
}

export interface ExportedTutorThread {
  threadId: string;
  threadKey: string;
  challengeType: 'general' | 'campaign' | 'academy' | 'dynamic';
  challengeTitle: string;
  domain: string;
  lastMode: 'active_learning' | 'post_completion';
  messageCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  messages: ExportedTutorMessage[];
}

export interface PersonalDataExportPayload {
  exportMetadata: {
    schemaVersion: typeof ACCOUNT_EXPORT_SCHEMA_VERSION;
    exportedAt: string;
    format: 'json';
  };
  dataCoverage: {
    persistenceMode: 'local-atomic' | 'firestore-admin';
    backendComplete: boolean;
    includesBrowserOnlyStorage: false;
    unavailableBackendSections: string[];
    notes: string[];
  };
  account: {
    uid: string;
    email: string | null;
    emailVerified: boolean;
    authDisplayName: string | null;
    profile: {
      firestoreProfileAvailable: boolean;
      customDisplayName: string | null;
      displayNameSource: 'provider' | 'custom' | null;
      campaignCallsign: string;
      migratedLocalAt: string | null;
      createdAt: string | null;
      updatedAt: string | null;
    };
  };
  legalAcceptance: {
    record: {
      minimumAge: number;
      ageConfirmed: boolean;
      termsAccepted: boolean;
      privacyAcknowledged: boolean;
      termsVersion: string;
      privacyVersion: string;
      acceptedAt: string | null;
      updatedAt: string | null;
      createdAt: string | null;
    } | null;
    currentPolicyStatus: {
      requiredTermsVersion: string;
      requiredPrivacyVersion: string;
      minimumAge: number;
      isCurrent: boolean;
    };
  };
  campaign: {
    availableFromBackend: true;
    callsign: string;
    leaderboardHidden: boolean;
    unlockedAchievements: string[];
    readIntelIds: string[];
    muted: boolean | null;
    migratedLocalAt: string | null;
    updatedAt: string | null;
    completedRooms: ExportedCampaignCompletion[];
    activeRoomStates: ExportedCampaignActiveRoom[];
    roomDrafts: ExportedCampaignRoomDraftSlots[];
  };
  trainingAcademy: {
    availableFromBackend: boolean;
    unavailableReason: string | null;
    totalChallengesRecorded: number | null;
    records: ExportedAcademyRecord[] | null;
  };
  dynamicChallenges: {
    availableFromBackend: true;
    includesClientOnlyFirestoreRecords: boolean;
    stats: {
      challengesAttempted: number;
      challengesSolved: number;
      totalPoints: number;
      averageScorePercent: number;
      evaluatedSessionsCount: number;
      updatedAt: string | null;
    };
    totalSavedChallenges: number;
    savedChallenges: ExportedDynamicSavedChallenge[];
    totalAttempts: number;
    attempts: ExportedDynamicAttempt[];
  };
  aiAssistantConversations: {
    availableFromBackend: boolean;
    unavailableReason: string | null;
    totalThreads: number | null;
    totalMessages: number | null;
    threads: ExportedTutorThread[] | null;
  };
  leaderboard: {
    availableFromBackend: true;
    leaderboardHidden: boolean;
    rank: number | null;
    totalRankedPlayers: number;
    entry: {
      callsign: string;
      score: number;
      roomsCleared: number;
      roomsCompleted: number | null;
      unsuccessfulRooms: number | null;
      firstAttemptSolves: number | null;
      totalTimeSeconds: number;
      hintsUsed: number;
      achievementsUnlocked: number;
      verified: boolean;
      updatedAt: string | null;
    } | null;
  };
  usageAndEntitlements: {
    availableFromBackend: true;
    entitlement: {
      effectiveTier: SubscriptionTier;
      status: SubscriptionStatus;
      unlimitedQuota: boolean;
      isDeveloper: boolean;
      canGenerateDynamic: boolean;
      allowedDifficulties: ChallengeDifficulty[];
      currentPeriodEnd: string | null;
      subscriptionRecord: {
        tier: 'free' | 'pro';
        status: SubscriptionStatus;
        currentPeriodEnd: string | null;
        updatedAt: string | null;
      } | null;
    };
    quotas: {
      dynamicGeneration: {
        dailyDate: string;
        dailyUsed: number;
        dailyLimit: number | null;
        dailyFailedCount: number;
        dailyTokens: number;
        monthlyDate: string;
        monthlyUsed: number;
        monthlyLimit: number | null;
        monthlyTokens: number;
        totalTokens: number;
        dailyResetAt: string;
        monthlyResetAt: string;
        updatedAt: string | null;
      };
      aiAssistant: {
        dailyDate: string;
        dailyUsed: number;
        dailyLimit: number | null;
        dailyTokens: number;
        monthlyDate: string;
        monthlyUsed: number;
        monthlyLimit: number | null;
        monthlyTokens: number;
        totalTokens: number;
        dailyResetAt: string;
        monthlyResetAt: string;
        updatedAt: string | null;
      };
    };
  };
}

export function buildAccountExportFilename(exportedAtIso: string): string {
  const parsedMs = Date.parse(exportedAtIso);
  const safeIso = Number.isFinite(parsedMs)
    ? new Date(parsedMs).toISOString()
    : new Date().toISOString();
  const datePart = safeIso.slice(0, 10);
  return `breachroom-data-export-${datePart}.json`;
}

export function normalizeExportTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? value.toISOString() : null;
  }
  if (typeof value === 'object') {
    const maybeTimestamp = value as {
      toDate?: () => unknown;
      seconds?: unknown;
      _seconds?: unknown;
    };
    if (typeof maybeTimestamp.toDate === 'function') {
      const converted = maybeTimestamp.toDate();
      if (converted instanceof Date && Number.isFinite(converted.getTime())) {
        return converted.toISOString();
      }
    }
    const rawSec =
      typeof maybeTimestamp.seconds === 'number'
        ? maybeTimestamp.seconds
        : typeof maybeTimestamp._seconds === 'number'
          ? maybeTimestamp._seconds
          : null;
    if (rawSec !== null && Number.isFinite(rawSec)) {
      return new Date(rawSec * 1000).toISOString();
    }
  }
  return null;
}

function sanitizeJsonSafeValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return null;
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => sanitizeJsonSafeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      if (!k || k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (v === undefined) continue;
      out[k] = sanitizeJsonSafeValue(v, depth + 1);
    }
    return out;
  }
  return null;
}

function sanitizeAnswersRecord(raw: unknown): Record<string, string | string[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | string[]> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || key.length > 128) continue;
    if (Array.isArray(val)) {
      out[key] = val.filter((item): item is string => typeof item === 'string');
    } else if (typeof val === 'string') {
      out[key] = val;
    }
  }
  return out;
}

function sanitizeMarkedLinesRecord(raw: unknown): Record<string, number[]> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, number[]> = {};
  for (const [artifactId, lines] of Object.entries(raw as Record<string, unknown>)) {
    if (!artifactId || !Array.isArray(lines)) continue;
    out[artifactId] = lines.filter(
      (n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1
    );
  }
  return out;
}

function sanitizeOptionOrderRecord(raw: unknown): Record<string, string[]> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, string[]> = {};
  for (const [fieldId, ids] of Object.entries(raw as Record<string, unknown>)) {
    if (!fieldId || !Array.isArray(ids)) continue;
    const clean = ids.filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    if (clean.length > 0) {
      out[fieldId] = clean;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeCampaignCompletion(
  roomId: number,
  rec: ServerRoomCompletionRecord | Record<string, unknown>
): ExportedCampaignCompletion {
  const outcome: CampaignRoomOutcome =
    rec.outcome === 'unsuccessful' || Number(rec.bestScore ?? 0) <= 0 ? 'unsuccessful' : 'solved';
  return {
    roomId,
    outcome,
    bestScore:
      typeof rec.bestScore === 'number' && Number.isFinite(rec.bestScore)
        ? Math.max(0, Math.round(rec.bestScore))
        : 0,
    bestTimeSeconds:
      typeof rec.bestTimeSeconds === 'number' && Number.isFinite(rec.bestTimeSeconds)
        ? Math.max(0, Math.round(rec.bestTimeSeconds))
        : 0,
    hintsUsed:
      typeof rec.hintsUsed === 'number' && Number.isFinite(rec.hintsUsed)
        ? Math.max(0, Math.round(rec.hintsUsed))
        : 0,
    attempts:
      typeof rec.attempts === 'number' && Number.isFinite(rec.attempts)
        ? Math.max(0, Math.round(rec.attempts))
        : 0,
    evaluatedAttempts:
      typeof rec.evaluatedAttempts === 'number' && Number.isFinite(rec.evaluatedAttempts)
        ? Math.max(0, Math.round(rec.evaluatedAttempts))
        : null,
    firstAttemptSuccess: outcome === 'solved' && rec.firstAttemptSuccess === true,
    forfeited: rec.forfeited === true,
    verified: rec.verified === true,
    completedAt: normalizeExportTimestamp(rec.completedAt),
  };
}

function sanitizeCampaignActiveRoom(
  roomId: number,
  state: ActiveCampaignRoomState
): ExportedCampaignActiveRoom {
  return {
    roomId,
    attemptsUsed:
      typeof state.attemptsUsed === 'number' && Number.isFinite(state.attemptsUsed)
        ? Math.max(0, Math.round(state.attemptsUsed))
        : 0,
    hintsRevealed:
      typeof state.hintsRevealed === 'number' && Number.isFinite(state.hintsRevealed)
        ? Math.max(0, Math.round(state.hintsRevealed))
        : 0,
    startedAt: normalizeExportTimestamp(state.startedAt),
  };
}

function sanitizeCampaignDraft(
  roomId: number,
  draft: CampaignRoomSavedDraftRecord | null | undefined,
  isReplay: boolean
): ExportedCampaignDraft | null {
  if (!draft || typeof draft !== 'object') return null;
  const cleanState = sanitizeJsonSafeValue(draft.puzzleState ?? {});
  const puzzleState =
    cleanState && typeof cleanState === 'object' && !Array.isArray(cleanState)
      ? (cleanState as Record<string, unknown>)
      : {};
  return {
    roomId,
    isReplay,
    completed: draft.completed === true,
    puzzleState,
    notes: typeof draft.notes === 'string' ? draft.notes : null,
    hintsRevealed:
      typeof draft.hintsRevealed === 'number' && Number.isFinite(draft.hintsRevealed)
        ? Math.max(0, Math.round(draft.hintsRevealed))
        : null,
    attemptsUsed:
      typeof draft.attemptsUsed === 'number' && Number.isFinite(draft.attemptsUsed)
        ? Math.max(0, Math.round(draft.attemptsUsed))
        : null,
    updatedAt: normalizeExportTimestamp(draft.updatedAt),
  };
}

function sanitizeAcademyAttempt(raw: unknown): ExportedAcademyAttempt | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const attemptNumber = Number(rec.attemptNumber);
  const scorePercent = Number(rec.scorePercent);
  if (!Number.isFinite(attemptNumber) || !Number.isFinite(scorePercent)) return null;
  return {
    attemptNumber: Math.max(1, Math.round(attemptNumber)),
    scorePercent: Math.max(0, Math.min(100, Math.round(scorePercent))),
    passed: Boolean(rec.passed),
    submittedAt: normalizeExportTimestamp(rec.submittedAt),
    answers: sanitizeAnswersRecord(rec.answers),
    practiceMode: Boolean(rec.practiceMode),
  };
}

function sanitizeAcademyRecord(
  docId: string,
  raw: Record<string, unknown>
): ExportedAcademyRecord | null {
  const challengeId =
    typeof raw.challengeId === 'string' && raw.challengeId.trim() ? raw.challengeId.trim() : docId;
  if (!/^[a-z0-9-]{2,64}$/.test(challengeId)) return null;
  const topicSlug = raw.topicSlug as AcademyTopicSlug;
  if (!ACADEMY_TOPIC_BY_SLUG[topicSlug]) return null;

  const firstAttempt = sanitizeAcademyAttempt(raw.firstAttempt);
  const bestAttempt = sanitizeAcademyAttempt(raw.bestAttempt);
  const latestAttempt = sanitizeAcademyAttempt(raw.latestAttempt);

  const legacyCompleted =
    Boolean(raw.completed) ||
    Boolean(raw.solutionViewed) ||
    Boolean(firstAttempt?.passed || bestAttempt?.passed || latestAttempt?.passed) ||
    (typeof raw.status === 'string' &&
      ['completed', 'completed_independent', 'completed_assisted', 'independent', 'solution_assisted', 'assisted'].includes(
        raw.status
      ));

  const rawDraft =
    raw.draft && typeof raw.draft === 'object' && !Array.isArray(raw.draft)
      ? (raw.draft as Record<string, unknown>)
      : {};
  const draft: ExportedAcademyDraft = {
    answers: sanitizeAnswersRecord(rawDraft.answers),
    notes: typeof rawDraft.notes === 'string' ? rawDraft.notes : '',
    bookmarkedEvidenceIds: Array.isArray(rawDraft.bookmarkedEvidenceIds)
      ? rawDraft.bookmarkedEvidenceIds.filter((id): id is string => typeof id === 'string')
      : [],
    markedLines: sanitizeMarkedLinesRecord(rawDraft.markedLines),
    practiceMode: rawDraft.practiceMode === true,
    optionOrderByField: sanitizeOptionOrderRecord(rawDraft.optionOrderByField),
    updatedAt: normalizeExportTimestamp(rawDraft.updatedAt),
  };

  const attemptsCount = Math.max(
    0,
    Number.isFinite(Number(raw.attemptsCount)) ? Math.round(Number(raw.attemptsCount)) : 0
  );
  const bestScorePercent = Math.max(
    0,
    Math.min(
      100,
      Number.isFinite(Number(raw.bestScorePercent))
        ? Math.round(Number(raw.bestScorePercent))
        : bestAttempt?.scorePercent ?? 0
    )
  );
  const revealedHintIndexes = Array.isArray(raw.revealedHintIndexes)
    ? raw.revealedHintIndexes.filter(
        (idx): idx is number => typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx <= 2
      )
    : [];

  const hasActivity =
    attemptsCount > 0 ||
    revealedHintIndexes.length > 0 ||
    draft.notes.trim().length > 0 ||
    draft.bookmarkedEvidenceIds.length > 0 ||
    Object.keys(draft.answers).length > 0 ||
    Object.keys(draft.markedLines).length > 0;

  const status: 'not_started' | 'in_progress' | 'completed' = legacyCompleted
    ? 'completed'
    : raw.status === 'in_progress' || hasActivity
      ? 'in_progress'
      : 'not_started';

  return {
    challengeId,
    topicSlug,
    status,
    completed: status === 'completed',
    solutionViewed: Boolean(raw.solutionViewed),
    favorite: Boolean(raw.favorite),
    attemptsCount,
    bestScorePercent,
    firstAttempt,
    bestAttempt,
    latestAttempt,
    revealedHintIndexes,
    draft,
    lastPlayedAt: normalizeExportTimestamp(raw.lastPlayedAt),
    firstCompletedAt: normalizeExportTimestamp(raw.firstCompletedAt),
    createdAt: normalizeExportTimestamp(raw.createdAt),
    updatedAt: normalizeExportTimestamp(raw.updatedAt),
  };
}

function sanitizeDynamicDraft(
  draft: SavedInvestigationDraft | null | undefined
): ExportedDynamicDraft | null {
  if (!draft || typeof draft !== 'object') return null;
  return {
    answer: typeof draft.answer === 'string' ? draft.answer : '',
    answerFormat: 'selection',
    selectedAnswers: sanitizeAnswersRecord(draft.selectedAnswers),
    optionOrderByField: sanitizeOptionOrderRecord(draft.optionOrderByField),
    notes: typeof draft.notes === 'string' ? draft.notes : '',
    bookmarkedEvidenceIds: Array.isArray(draft.bookmarkedEvidenceIds)
      ? draft.bookmarkedEvidenceIds.filter((id): id is string => typeof id === 'string')
      : [],
    markedLines: sanitizeMarkedLinesRecord(draft.markedLines),
    elapsedSeconds:
      typeof draft.elapsedSeconds === 'number' && Number.isFinite(draft.elapsedSeconds)
        ? Math.max(0, Math.round(draft.elapsedSeconds))
        : null,
    playMode:
      draft.playMode === 'learning' || draft.playMode === 'timed' ? draft.playMode : null,
    completed: draft.completed === true,
    revision:
      typeof draft.revision === 'number' && Number.isInteger(draft.revision) && draft.revision >= 0
        ? draft.revision
        : null,
    updatedAt: normalizeExportTimestamp(draft.updatedAt),
  };
}

function sanitizeDynamicEvaluationSummary(
  evaluation: DynamicEvaluationPayload | Record<string, unknown> | null | undefined
): ExportedDynamicEvaluationSummary | null {
  if (!evaluation || typeof evaluation !== 'object' || Array.isArray(evaluation)) return null;
  const ev = evaluation as Record<string, unknown>;
  const resultStatus: EvaluationResultStatus | null =
    ev.resultStatus === 'correct' ||
    ev.resultStatus === 'partially_correct' ||
    ev.resultStatus === 'incorrect'
      ? ev.resultStatus
      : null;

  return {
    resultStatus,
    correct: ev.correct === true,
    scorePercent:
      typeof ev.scorePercent === 'number' && Number.isFinite(ev.scorePercent)
        ? Math.max(0, Math.min(100, Math.round(ev.scorePercent)))
        : null,
    passingScorePercent:
      typeof ev.passingScorePercent === 'number' && Number.isFinite(ev.passingScorePercent)
        ? Math.max(0, Math.min(100, Math.round(ev.passingScorePercent)))
        : null,
    score:
      typeof ev.score === 'number' && Number.isFinite(ev.score) ? Math.max(0, Math.round(ev.score)) : 0,
    pointsAwarded:
      typeof ev.pointsAwarded === 'number' && Number.isFinite(ev.pointsAwarded)
        ? Math.max(0, Math.round(ev.pointsAwarded))
        : 0,
    maxScore:
      typeof ev.maxScore === 'number' && Number.isFinite(ev.maxScore) && ev.maxScore > 0
        ? Math.round(ev.maxScore)
        : 1000,
    hintsUsed:
      typeof ev.hintsUsed === 'number' && Number.isFinite(ev.hintsUsed)
        ? Math.max(0, Math.round(ev.hintsUsed))
        : 0,
    hintPenalty:
      typeof ev.hintPenalty === 'number' && Number.isFinite(ev.hintPenalty)
        ? Math.max(0, Math.round(ev.hintPenalty))
        : 0,
    attemptsUsed:
      typeof ev.attemptsUsed === 'number' && Number.isFinite(ev.attemptsUsed)
        ? Math.max(0, Math.round(ev.attemptsUsed))
        : null,
    maxAttempts:
      typeof ev.maxAttempts === 'number' && Number.isFinite(ev.maxAttempts)
        ? Math.max(1, Math.round(ev.maxAttempts))
        : null,
    completed: ev.completed === true,
    gaveUp: ev.gaveUp === true,
    isReplay: ev.isReplay === true,
    unrankedPractice: ev.unrankedPractice === true,
  };
}

function normalizeDifficulty(raw: unknown): ChallengeDifficulty {
  if (raw === 'Easy' || raw === 'Medium' || raw === 'Hard' || raw === 'Expert') return raw;
  return 'Medium';
}

function normalizeSeverity(raw: unknown): 'Low' | 'Medium' | 'High' | 'Critical' {
  if (raw === 'Low' || raw === 'Medium' || raw === 'High' || raw === 'Critical') return raw;
  return 'Medium';
}

function sanitizeDynamicSavedChallenge(
  entry: UserSavedChallengeEntry
): ExportedDynamicSavedChallenge {
  const effectiveDraft = resolveEffectiveDynamicDraft(entry);
  const maxScore =
    typeof entry.maxScore === 'number' && Number.isFinite(entry.maxScore) && entry.maxScore > 0
      ? Math.round(entry.maxScore)
      : 1000;
  const bestScore =
    typeof entry.bestScore === 'number' && Number.isFinite(entry.bestScore)
      ? Math.max(0, Math.round(entry.bestScore))
      : 0;
  const bestScorePercent =
    typeof entry.bestScorePercent === 'number' && Number.isFinite(entry.bestScorePercent)
      ? Math.max(0, Math.min(100, Math.round(entry.bestScorePercent)))
      : bestScore > 0
        ? Math.max(0, Math.min(100, Math.round((bestScore / maxScore) * 100)))
        : 0;

  return {
    challengeId: entry.challengeId,
    incidentId: typeof entry.incidentId === 'string' && entry.incidentId ? entry.incidentId : 'INC-001',
    title: typeof entry.title === 'string' && entry.title ? entry.title : 'Untitled Challenge',
    domain: typeof entry.domain === 'string' && entry.domain ? entry.domain : 'Security Operations',
    difficulty: normalizeDifficulty(entry.difficulty),
    severity: normalizeSeverity(entry.severity),
    environment:
      typeof entry.environment === 'string' && entry.environment
        ? entry.environment
        : 'Enterprise Production Network',
    maxScore,
    source: entry.source === 'offline_practice' ? 'offline_practice' : 'live_generated',
    version:
      typeof entry.version === 'number' && Number.isFinite(entry.version)
        ? Math.max(1, Math.round(entry.version))
        : 1,
    generatedAt: normalizeExportTimestamp(entry.generatedAt),
    status: entry.status === 'completed' ? 'completed' : 'unfinished',
    solved: Boolean(entry.solved),
    gaveUp: Boolean(entry.gaveUp),
    solutionUnlocked: Boolean(entry.solutionUnlocked),
    bestScore,
    bestScorePercent,
    attemptsCount:
      typeof entry.attemptsCount === 'number' && Number.isFinite(entry.attemptsCount)
        ? Math.max(0, Math.round(entry.attemptsCount))
        : 0,
    maxAttempts:
      typeof entry.maxAttempts === 'number' && Number.isFinite(entry.maxAttempts)
        ? Math.max(1, Math.round(entry.maxAttempts))
        : 3,
    replayCount:
      typeof entry.replayCount === 'number' && Number.isFinite(entry.replayCount)
        ? Math.max(0, Math.round(entry.replayCount))
        : 0,
    hintsRevealed:
      typeof entry.hintsRevealed === 'number' && Number.isFinite(entry.hintsRevealed)
        ? Math.max(0, Math.round(entry.hintsRevealed))
        : 0,
    favorite: Boolean(entry.favorite),
    lastPlayedAt: normalizeExportTimestamp(entry.lastPlayedAt),
    completedAt: normalizeExportTimestamp(entry.completedAt),
    lastSubmittedAnswer:
      typeof entry.lastSubmittedAnswer === 'string' ? entry.lastSubmittedAnswer : null,
    draftState: sanitizeDynamicDraft(effectiveDraft),
    latestEvaluation: sanitizeDynamicEvaluationSummary(entry.latestEvaluation),
  };
}

function sanitizeDynamicAttempt(
  attempt: SavedChallengeAttemptRecord
): ExportedDynamicAttempt {
  return {
    attemptId: attempt.attemptId,
    challengeId: attempt.challengeId,
    runMode: attempt.runMode === 'replay' ? 'replay' : 'primary',
    attemptNumber:
      typeof attempt.attemptNumber === 'number' && Number.isFinite(attempt.attemptNumber)
        ? Math.max(1, Math.round(attempt.attemptNumber))
        : 1,
    submittedAnswer: typeof attempt.submittedAnswer === 'string' ? attempt.submittedAnswer : '',
    evaluation: sanitizeDynamicEvaluationSummary(attempt.evaluation),
    createdAt: normalizeExportTimestamp(attempt.createdAt),
  };
}

function sanitizeTutorThread(rawThread: RawFirestoreTutorThreadExport): ExportedTutorThread {
  const data = rawThread.data;
  const threadKey =
    typeof data.threadKey === 'string' && data.threadKey.trim()
      ? data.threadKey.trim()
      : rawThread.docId;
  const challengeType: 'general' | 'campaign' | 'academy' | 'dynamic' =
    threadKey === 'global:assistant' || data.challengeType === 'general'
      ? 'general'
      : data.challengeType === 'campaign'
        ? 'campaign'
        : data.challengeType === 'academy'
          ? 'academy'
          : 'dynamic';

  const messages: ExportedTutorMessage[] = [];
  for (const msgDoc of rawThread.messages) {
    const m = msgDoc.data;
    const text = typeof m.text === 'string' ? m.text : '';
    if (!text) continue;
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const mode: 'active_learning' | 'post_completion' =
      m.mode === 'post_completion' ? 'post_completion' : 'active_learning';
    const artifactId =
      typeof m.selectedEvidenceArtifactId === 'string' && m.selectedEvidenceArtifactId.trim()
        ? m.selectedEvidenceArtifactId.trim()
        : null;
    const label =
      typeof m.selectedEvidenceLabel === 'string' && m.selectedEvidenceLabel.trim()
        ? m.selectedEvidenceLabel.trim()
        : null;
    const lineNumber =
      typeof m.selectedEvidenceLine === 'number' &&
      Number.isInteger(m.selectedEvidenceLine) &&
      m.selectedEvidenceLine >= 1
        ? m.selectedEvidenceLine
        : undefined;

    messages.push({
      messageId: msgDoc.docId,
      role,
      text,
      mode,
      selectedEvidence:
        artifactId && label
          ? {
              artifactId,
              label,
              ...(lineNumber !== undefined ? { lineNumber } : {}),
            }
          : null,
      createdAt: normalizeExportTimestamp(m.createdAt),
    });
  }

  messages.sort((a, b) => {
    const aTs = a.createdAt ?? '';
    const bTs = b.createdAt ?? '';
    if (aTs !== bTs) return aTs.localeCompare(bTs);
    return a.messageId.localeCompare(b.messageId);
  });

  const storedCount =
    typeof data.messageCount === 'number' && Number.isFinite(data.messageCount)
      ? Math.max(0, Math.round(data.messageCount))
      : 0;

  return {
    threadId: rawThread.docId,
    threadKey,
    challengeType,
    challengeTitle:
      typeof data.challengeTitle === 'string' && data.challengeTitle.trim()
        ? data.challengeTitle.trim()
        : 'AI Assistant',
    domain: typeof data.domain === 'string' ? data.domain : '',
    lastMode: data.lastMode === 'post_completion' ? 'post_completion' : 'active_learning',
    messageCount: Math.max(storedCount, messages.length),
    createdAt: normalizeExportTimestamp(data.createdAt),
    updatedAt: normalizeExportTimestamp(data.updatedAt),
    messages,
  };
}

export function buildPersonalDataExportPayload(params: {
  authUser: AuthenticatedUser;
  rawData: RawStoreUserExportData;
  config: ServerConfig;
  nowMs?: number;
}): PersonalDataExportPayload {
  const nowMs = params.nowMs ?? Date.now();
  const exportedAt = new Date(nowMs).toISOString();
  const { authUser, rawData, config } = params;
  const uid = authUser.uid;
  const isFirestoreAdmin = rawData.persistenceMode === 'firestore-admin';

  // 1. Account profile
  const campaignProgress = rawData.campaignProgress;
  const firestoreProfile = rawData.firestoreAccountProfile;
  const firestoreMirror = rawData.firestoreCampaignMirror;
  const resolvedCampaignCallsign =
    (campaignProgress?.callsign && campaignProgress.callsign.trim()) ||
    (firestoreProfile?.publicCallsign && firestoreProfile.publicCallsign.trim()) ||
    '';

  const accountCreatedAt =
    normalizeExportTimestamp(firestoreProfile?.privateCreatedAt) ??
    normalizeExportTimestamp(firestoreProfile?.publicCreatedAt);
  const accountUpdatedAt =
    normalizeExportTimestamp(firestoreProfile?.privateUpdatedAt) ??
    normalizeExportTimestamp(firestoreProfile?.publicUpdatedAt) ??
    normalizeExportTimestamp(campaignProgress?.updatedAt);

  // 2. Legal acceptance
  const legalRecord = rawData.legalAcceptance;
  const acceptanceIsCurrent = legalRecord
    ? isAcceptanceCurrent(legalRecord, CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION)
    : false;

  // 3. Campaign progress, drafts, and client-mirror merge
  const completedRoomsMap = new Map<number, ExportedCampaignCompletion>();
  if (campaignProgress?.completedRooms) {
    for (const [rawId, rec] of Object.entries(campaignProgress.completedRooms)) {
      const roomId = Number(rawId);
      if (!Number.isInteger(roomId) || roomId < 1 || !rec || typeof rec !== 'object') continue;
      completedRoomsMap.set(roomId, sanitizeCampaignCompletion(roomId, rec));
    }
  }
  if (firestoreMirror?.rooms) {
    for (const rawRoom of firestoreMirror.rooms) {
      const roomId = Number(rawRoom.roomId);
      if (!Number.isInteger(roomId) || roomId < 1 || completedRoomsMap.has(roomId)) continue;
      completedRoomsMap.set(
        roomId,
        sanitizeCampaignCompletion(roomId, { ...rawRoom, verified: false })
      );
    }
  }
  const completedRooms = Array.from(completedRoomsMap.values()).sort(
    (a, b) => a.roomId - b.roomId
  );

  const activeRoomStates: ExportedCampaignActiveRoom[] = [];
  if (campaignProgress?.activeRoomStates) {
    for (const [rawId, st] of Object.entries(campaignProgress.activeRoomStates)) {
      const roomId = Number(rawId);
      if (!Number.isInteger(roomId) || roomId < 1 || !st || typeof st !== 'object') continue;
      activeRoomStates.push(sanitizeCampaignActiveRoom(roomId, st));
    }
  }
  activeRoomStates.sort((a, b) => a.roomId - b.roomId);

  const roomDrafts: ExportedCampaignRoomDraftSlots[] = [];
  if (campaignProgress?.roomDrafts) {
    for (const [rawId, slots] of Object.entries(campaignProgress.roomDrafts)) {
      const roomId = Number(rawId);
      if (!Number.isInteger(roomId) || roomId < 1 || !slots || typeof slots !== 'object') continue;
      const officialDraft = sanitizeCampaignDraft(roomId, slots.officialDraft, false);
      const replayDraft = sanitizeCampaignDraft(roomId, slots.replayDraft, true);
      if (officialDraft || replayDraft) {
        roomDrafts.push({
          roomId,
          officialDraft,
          replayDraft,
        });
      }
    }
  }
  roomDrafts.sort((a, b) => a.roomId - b.roomId);

  const unlockedAchievements = Array.from(
    new Set([
      ...(Array.isArray(campaignProgress?.unlockedAchievements)
        ? campaignProgress.unlockedAchievements.filter((x): x is string => typeof x === 'string')
        : []),
      ...(Array.isArray(firestoreMirror?.unlockedAchievements)
        ? firestoreMirror.unlockedAchievements.filter((x): x is string => typeof x === 'string')
        : []),
    ])
  );
  const readIntelIds = Array.from(
    new Set([
      ...(Array.isArray(campaignProgress?.readIntelIds)
        ? campaignProgress.readIntelIds.filter((x): x is string => typeof x === 'string')
        : []),
      ...(Array.isArray(firestoreMirror?.readIntelIds)
        ? firestoreMirror.readIntelIds.filter((x): x is string => typeof x === 'string')
        : []),
    ])
  );

  // 4. Training Academy
  let trainingAcademy: PersonalDataExportPayload['trainingAcademy'];
  if (rawData.academyProgressDocs !== null) {
    const records: ExportedAcademyRecord[] = [];
    for (const docItem of rawData.academyProgressDocs) {
      const sanitized = sanitizeAcademyRecord(docItem.docId, docItem.data);
      if (sanitized) records.push(sanitized);
    }
    records.sort((a, b) => a.challengeId.localeCompare(b.challengeId));
    trainingAcademy = {
      availableFromBackend: true,
      unavailableReason: null,
      totalChallengesRecorded: records.length,
      records,
    };
  } else {
    trainingAcademy = {
      availableFromBackend: false,
      unavailableReason:
        'Training Academy progress is stored in client-side Cloud Firestore and browser storage, which cannot be queried by the backend when FIRESTORE_ADMIN_ENABLED is false.',
      totalChallengesRecorded: null,
      records: null,
    };
  }

  // 5. Dynamic Challenges
  const savedChallenges = rawData.savedChallenges
    .filter((entry) => entry && entry.uid === uid && typeof entry.challengeId === 'string')
    .map((entry) => sanitizeDynamicSavedChallenge(entry))
    .sort((a, b) => {
      const aTs = a.lastPlayedAt ?? a.generatedAt ?? '';
      const bTs = b.lastPlayedAt ?? b.generatedAt ?? '';
      if (aTs !== bTs) return bTs.localeCompare(aTs);
      return a.challengeId.localeCompare(b.challengeId);
    });

  const attempts = rawData.dynamicAttempts
    .filter(
      (att) =>
        att &&
        att.uid === uid &&
        typeof att.challengeId === 'string' &&
        typeof att.attemptId === 'string'
    )
    .map((att) => sanitizeDynamicAttempt(att))
    .sort((a, b) => {
      const aTs = a.createdAt ?? '';
      const bTs = b.createdAt ?? '';
      if (aTs !== bTs) return aTs.localeCompare(bTs);
      return a.attemptId.localeCompare(b.attemptId);
    });

  // 6. AI Assistant conversations
  let aiAssistantConversations: PersonalDataExportPayload['aiAssistantConversations'];
  if (rawData.tutorThreads !== null) {
    const threads = rawData.tutorThreads
      .map((t) => sanitizeTutorThread(t))
      .sort((a, b) => {
        const aTs = a.updatedAt ?? a.createdAt ?? '';
        const bTs = b.updatedAt ?? b.createdAt ?? '';
        if (aTs !== bTs) return bTs.localeCompare(aTs);
        return a.threadId.localeCompare(b.threadId);
      });
    const totalMessages = threads.reduce((sum, t) => sum + t.messages.length, 0);
    aiAssistantConversations = {
      availableFromBackend: true,
      unavailableReason: null,
      totalThreads: threads.length,
      totalMessages,
      threads,
    };
  } else {
    aiAssistantConversations = {
      availableFromBackend: false,
      unavailableReason:
        'AI Assistant conversation history is stored in client-side Cloud Firestore and browser storage, which cannot be queried by the backend when FIRESTORE_ADMIN_ENABLED is false.',
      totalThreads: null,
      totalMessages: null,
      threads: null,
    };
  }

  // 7. Leaderboard (strictly user's own entry only)
  const ownLb =
    rawData.leaderboardEntry && rawData.leaderboardEntry.uid === uid
      ? rawData.leaderboardEntry
      : null;

  // 8. Usage & entitlements (strictly user's own records, excluding payment processor IDs & internal reservations)
  const effectiveEntitlement = resolveEffectiveEntitlement(
    uid,
    rawData.entitlementRecord,
    config,
    authUser
  );
  const resetWindows = getQuotaResetWindows(nowMs);
  const genQuota = rawData.dynamicGenerationQuota;
  const tutorQuota = rawData.aiAssistantQuota;

  const unavailableBackendSections = isFirestoreAdmin
    ? []
    : [
        'account.profile.customDisplayName',
        'trainingAcademy',
        'aiAssistantConversations',
        'dynamicChallenges.clientOnlyCloudRecords',
      ];

  const coverageNotes: string[] = [
    'Unsynchronized browser-only data (such as unsaved local drafts, local theme/audio preferences, and browser caches) exists exclusively on your local device and is not included in server-generated exports.',
    'Challenge solutions, private grading criteria, cryptographic verification tokens, authentication credentials, and other users’ data are excluded by security policy.',
  ];
  if (!isFirestoreAdmin) {
    coverageNotes.push(
      'This server instance uses local-atomic persistence (FIRESTORE_ADMIN_ENABLED=false) without server-side Firestore Admin IAM access. Sections persisted exclusively in client-side Cloud Firestore (Training Academy progress, AI Assistant conversations, custom Firestore profile display name, and any Dynamic Challenges not yet synchronized with this server instance) are marked availableFromBackend: false.'
    );
  }

  return {
    exportMetadata: {
      schemaVersion: ACCOUNT_EXPORT_SCHEMA_VERSION,
      exportedAt,
      format: 'json',
    },
    dataCoverage: {
      persistenceMode: rawData.persistenceMode,
      backendComplete: isFirestoreAdmin,
      includesBrowserOnlyStorage: false,
      unavailableBackendSections,
      notes: coverageNotes,
    },
    account: {
      uid,
      email: authUser.email,
      emailVerified: Boolean(authUser.emailVerified),
      authDisplayName: authUser.name,
      profile: {
        firestoreProfileAvailable: isFirestoreAdmin,
        customDisplayName: firestoreProfile?.privateDisplayName ?? null,
        displayNameSource: firestoreProfile?.privateDisplayNameSource ?? null,
        campaignCallsign: resolvedCampaignCallsign,
        migratedLocalAt: normalizeExportTimestamp(campaignProgress?.migratedLocalAt),
        createdAt: accountCreatedAt,
        updatedAt: accountUpdatedAt,
      },
    },
    legalAcceptance: {
      record: legalRecord
        ? {
            minimumAge:
              typeof legalRecord.minimumAge === 'number'
                ? legalRecord.minimumAge
                : MINIMUM_AGE_REQUIREMENT,
            ageConfirmed: Boolean(legalRecord.ageConfirmed),
            termsAccepted: Boolean(legalRecord.termsAccepted),
            privacyAcknowledged: Boolean(legalRecord.privacyAcknowledged),
            termsVersion: legalRecord.termsVersion,
            privacyVersion: legalRecord.privacyVersion,
            acceptedAt: normalizeExportTimestamp(legalRecord.acceptedAt),
            updatedAt: normalizeExportTimestamp(legalRecord.updatedAt),
            createdAt: normalizeExportTimestamp(legalRecord.createdAt),
          }
        : null,
      currentPolicyStatus: {
        requiredTermsVersion: CURRENT_TERMS_VERSION,
        requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
        minimumAge: MINIMUM_AGE_REQUIREMENT,
        isCurrent: acceptanceIsCurrent,
      },
    },
    campaign: {
      availableFromBackend: true,
      callsign: resolvedCampaignCallsign,
      leaderboardHidden: campaignProgress?.leaderboardHidden === true,
      unlockedAchievements,
      readIntelIds,
      muted: typeof firestoreMirror?.muted === 'boolean' ? firestoreMirror.muted : null,
      migratedLocalAt: normalizeExportTimestamp(campaignProgress?.migratedLocalAt),
      updatedAt:
        normalizeExportTimestamp(campaignProgress?.updatedAt) ??
        normalizeExportTimestamp(firestoreMirror?.updatedAt),
      completedRooms,
      activeRoomStates,
      roomDrafts,
    },
    trainingAcademy,
    dynamicChallenges: {
      availableFromBackend: true,
      includesClientOnlyFirestoreRecords: isFirestoreAdmin,
      stats: {
        challengesAttempted: Math.max(0, Math.round(rawData.dynamicStats.challengesAttempted ?? 0)),
        challengesSolved: Math.max(0, Math.round(rawData.dynamicStats.challengesSolved ?? 0)),
        totalPoints: Math.max(0, Math.round(rawData.dynamicStats.totalPoints ?? 0)),
        averageScorePercent: Math.max(
          0,
          Math.min(100, Math.round(rawData.dynamicStats.averageScorePercent ?? 0))
        ),
        evaluatedSessionsCount: Math.max(
          0,
          Math.round(rawData.dynamicStats.evaluatedSessionsCount ?? 0)
        ),
        updatedAt: normalizeExportTimestamp(rawData.dynamicStats.updatedAt),
      },
      totalSavedChallenges: savedChallenges.length,
      savedChallenges,
      totalAttempts: attempts.length,
      attempts,
    },
    aiAssistantConversations,
    leaderboard: {
      availableFromBackend: true,
      leaderboardHidden: campaignProgress?.leaderboardHidden === true,
      rank: rawData.leaderboardRank,
      totalRankedPlayers: rawData.totalRankedPlayers,
      entry: ownLb
        ? {
            callsign: ownLb.callsign,
            score: ownLb.score,
            roomsCleared: ownLb.roomsCleared,
            roomsCompleted:
              typeof ownLb.roomsCompleted === 'number' ? ownLb.roomsCompleted : null,
            unsuccessfulRooms:
              typeof ownLb.unsuccessfulRooms === 'number' ? ownLb.unsuccessfulRooms : null,
            firstAttemptSolves:
              typeof ownLb.firstAttemptSolves === 'number' ? ownLb.firstAttemptSolves : null,
            totalTimeSeconds: ownLb.totalTimeSeconds,
            hintsUsed: ownLb.hintsUsed,
            achievementsUnlocked: ownLb.achievementsUnlocked,
            verified: ownLb.verified === true,
            updatedAt: normalizeExportTimestamp(ownLb.updatedAt),
          }
        : null,
    },
    usageAndEntitlements: {
      availableFromBackend: true,
      entitlement: {
        effectiveTier: effectiveEntitlement.tier,
        status: effectiveEntitlement.status,
        unlimitedQuota: effectiveEntitlement.unlimitedQuota,
        isDeveloper: effectiveEntitlement.isDeveloper,
        canGenerateDynamic: effectiveEntitlement.canGenerateDynamic,
        allowedDifficulties: [...effectiveEntitlement.allowedDifficulties],
        currentPeriodEnd: normalizeExportTimestamp(effectiveEntitlement.currentPeriodEnd),
        subscriptionRecord:
          rawData.entitlementRecord && rawData.entitlementRecord.uid === uid
            ? {
                tier: rawData.entitlementRecord.tier === 'pro' ? 'pro' : 'free',
                status: rawData.entitlementRecord.status,
                currentPeriodEnd: normalizeExportTimestamp(
                  rawData.entitlementRecord.currentPeriodEnd
                ),
                updatedAt: normalizeExportTimestamp(rawData.entitlementRecord.updatedAt),
              }
            : null,
      },
      quotas: {
        dynamicGeneration: {
          dailyDate: genQuota.dailyDate,
          dailyUsed: Math.max(0, Math.round(genQuota.dailyCount ?? 0)),
          dailyLimit: effectiveEntitlement.dailyLimit,
          dailyFailedCount: Math.max(0, Math.round(genQuota.dailyFailedCount ?? 0)),
          dailyTokens: Math.max(0, Math.round(genQuota.dailyTokens ?? 0)),
          monthlyDate: genQuota.monthlyDate,
          monthlyUsed: Math.max(0, Math.round(genQuota.monthlyCount ?? 0)),
          monthlyLimit: effectiveEntitlement.monthlyLimit,
          monthlyTokens: Math.max(0, Math.round(genQuota.monthlyTokens ?? 0)),
          totalTokens: Math.max(0, Math.round(genQuota.totalTokens ?? 0)),
          dailyResetAt: resetWindows.dailyResetAt,
          monthlyResetAt: resetWindows.monthlyResetAt,
          updatedAt: normalizeExportTimestamp(genQuota.updatedAt),
        },
        aiAssistant: {
          dailyDate: tutorQuota.dailyDate,
          dailyUsed: Math.max(0, Math.round(tutorQuota.dailyCount ?? 0)),
          dailyLimit: effectiveEntitlement.tutorDailyLimit,
          dailyTokens: Math.max(0, Math.round(tutorQuota.dailyTokens ?? 0)),
          monthlyDate: tutorQuota.monthlyDate,
          monthlyUsed: Math.max(0, Math.round(tutorQuota.monthlyCount ?? 0)),
          monthlyLimit: effectiveEntitlement.tutorMonthlyLimit,
          monthlyTokens: Math.max(0, Math.round(tutorQuota.monthlyTokens ?? 0)),
          totalTokens: Math.max(0, Math.round(tutorQuota.totalTokens ?? 0)),
          dailyResetAt: resetWindows.dailyResetAt,
          monthlyResetAt: resetWindows.monthlyResetAt,
          updatedAt: normalizeExportTimestamp(tutorQuota.updatedAt),
        },
      },
    },
  };
}
