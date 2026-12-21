import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createAuthMiddleware, createFirebaseTokenVerifier, type TokenVerifier } from './auth';
import { createAcademyRouter } from './academyRoutes';
import { getAcademyChallengeById } from './academy';
import { ACADEMY_TOPIC_BY_SLUG } from '../shared/academy';
import {
  calculateCampaignRoomScore,
  CAMPAIGN_ROOM_SPECS,
  type CampaignRoomOutcome,
  CAMPAIGN_TUTOR_SPECS,
  MAX_CAMPAIGN_ROOM_ATTEMPTS,
  VALID_INTEL_IDS,
  verifyCampaignRoomSolution,
} from './campaignSpecs';
import {
  getCampaignRoomHints,
  getCampaignRoomSolutionAnalysis,
  signGuestCampaignProof,
  verifyGuestCampaignProof,
} from './campaignSolutions';
import { loadServerConfig, type ServerConfig } from './config';
import {
  ELIGIBILITY_COOKIE_NAME,
  ELIGIBILITY_GUEST_SESSION_HEADER,
  ELIGIBILITY_POLICY_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  ELIGIBILITY_TRANSPORT_HEADER,
  GUEST_SESSION_COOKIE_NAME,
} from '../shared/eligibility';
import {
  assertEligibilitySigningConfigured,
  buildClearCookieHeader,
  buildEligibilityCookieHeader,
  buildGuestSessionCookieHeader,
  createRequireEligibilityMiddleware,
  EligibilityConfigurationError,
  extractGuestSessionIdFromRequest,
  generateGuestSessionId,
  GUEST_TOKEN_TTL_MS,
  hashGuestSessionId,
  isValidGuestSessionId,
  MEMORY_FALLBACK_TOKEN_TTL_MS,
  resolveRequestEligibility,
  signEligibilityToken,
  USER_TOKEN_TTL_MS,
  usesMemoryFallbackTransport,
} from './eligibility';
import { redactSensitiveUserContent } from './sensitiveRedaction';
import { reconcileEvaluationFeedback } from './challengeConsistencyValidator';
import {
  type ChallengeDifficulty,
  getQuotaResetWindows,
  resolveEffectiveEntitlement,
} from './entitlements';
import {
  canAccessAcademyChallenge,
  canAccessCampaignRoom,
  canGenerateDynamicChallenge,
  isGuestSampleDynamicChallengeId,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import { createGuestSampleDynamicSession } from './guestSampleChallenge';
import {
  classifyGeminiError,
  createGeminiGateway,
  CUSTOMER_DEADLINE_EXCEEDED_MESSAGE,
  CUSTOMER_DEADLINE_WITH_POOL_MESSAGE,
  CUSTOMER_EVALUATION_UNAVAILABLE_MESSAGE,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  DuplicateScenarioGeneratedError,
  GenerationDeadlineExceededError,
  type GeminiGateway,
  type GeminiResultStatus,
  type GeneratedScenarioData,
  type GenerationProgressEvent,
  GeminiValidationError,
  getUpstreamErrorDetails,
  type GlobalBudgetGuard,
  GlobalBudgetExceededError,
  ScenarioQualityGateError,
  sanitizeText,
  scrubPrivateCriteriaLeak,
  TutorAbortedError,
  type TutorConversationMode,
  type TutorEvidenceArtifactContext,
  type TutorHistoryTurn,
  type TutorSelectedEvidenceContext,
  validateRequestedDomain,
} from './gemini';
import {
  buildPoolScenarioFromGenerated,
  normalizeScenarioKey,
  poolScenarioToGeneratedData,
  selectBestFallbackScenario,
  summarizePoolByDifficultyAndDomain,
  ValidatedPoolManager,
} from './fallbackPool';
import {
  MAX_ENCOUNTER_HISTORY_ENTRIES,
  sanitizeEncounterSignature,
  type EncounterScenarioSignature,
} from '../shared/scenarioFingerprint';
import { FEEDBACK_DAILY_LIMIT_MESSAGE } from '../shared/feedback';
import {
  createFeedbackMailer,
  FEEDBACK_RECIPIENT_EMAIL,
  FeedbackDuplicateGuard,
  type FeedbackMailer,
  FeedbackValidationError,
  isDefinitiveFeedbackDeliveryFailure,
  redactSensitiveTokens,
  validateAndSanitizeFeedbackPayload,
} from './feedback';
import { extractIdempotencyKey, IdempotencyStore } from './idempotency';
import { attachRequestContext, MetricsRegistry, StructuredLogger } from './logger';
import { computeAuthoritativeRubricEvaluation } from './scenarioQuality';
import {
  buildSessionSolutionBreakdown,
  buildTutorQuotaKey,
  ChallengeDeletedError,
  type DynamicChallengeSession,
  type DynamicChallengeStats,
  type DynamicEvaluationPayload,
  type EvaluationResultStatus,
  isValidCallsign,
  LocalAtomicStore,
  type PersistenceStore,
  type SavedChallengeStatus,
  type SavedInvestigationDraft,
  type SavedLibraryQuery,
  type SavedScenarioRecord,
  resolveEffectiveDynamicDraft,
  summarizeSavedChallengeEntry,
} from './store';
import {
  InvalidSealedScenarioError,
  isSealedWithPrimaryKey,
  sanitizeRehydrationSnapshot,
  sealScenarioRecord,
  signCompletionProof,
  unsealScenarioRecord,
  verifyCompletionProof,
} from './sealedScenario';
import {
  DYNAMIC_PASSING_SCORE_PERCENT,
  formatDynamicSelectionSummary,
  gradeDynamicSelectionSubmission,
  hasSelectionGradingTasks,
  sanitizeDynamicAnswersMap,
  stripPrivateDynamicFieldData,
  type DynamicInvestigationField,
} from './dynamicGrader';

const VALID_DIFFICULTIES: readonly ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];
const DIFFICULTY_MAX_SCORE: Record<ChallengeDifficulty, number> = {
  Easy: 1000,
  Medium: 1350,
  Hard: 1750,
  Expert: 2200,
};
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HINT_PENALTY_POINTS = 75;

function sanitizeDraftPayload(
  raw: unknown,
  maxAnswerChars: number
): SavedInvestigationDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const answer = sanitizeText(obj.answer ?? '', maxAnswerChars);
  const answerFormat: SavedInvestigationDraft['answerFormat'] = 'selection';
  const notes = sanitizeText(obj.notes ?? '', 6000);
  let selectedAnswers: Record<string, string | string[]> | undefined;
  if (
    obj.selectedAnswers &&
    typeof obj.selectedAnswers === 'object' &&
    !Array.isArray(obj.selectedAnswers)
  ) {
    const cleanSelected: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(obj.selectedAnswers as Record<string, unknown>).slice(0, 20)) {
      const safeKey = sanitizeText(k, 64);
      if (!safeKey) continue;
      if (typeof v === 'string') {
        cleanSelected[safeKey] = sanitizeText(v, 128);
      } else if (Array.isArray(v)) {
        cleanSelected[safeKey] = Array.from(
          new Set(
            v
              .filter((item): item is string => typeof item === 'string')
              .map((item) => sanitizeText(item, 128))
              .filter(Boolean)
          )
        ).slice(0, 16);
      }
    }
    if (Object.keys(cleanSelected).length > 0) {
      selectedAnswers = cleanSelected;
    }
  }
  let optionOrderByField: Record<string, string[]> | undefined;
  if (
    obj.optionOrderByField &&
    typeof obj.optionOrderByField === 'object' &&
    !Array.isArray(obj.optionOrderByField)
  ) {
    const cleanOrder: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(obj.optionOrderByField as Record<string, unknown>).slice(0, 20)) {
      const safeKey = sanitizeText(k, 64);
      if (!safeKey || !Array.isArray(v)) continue;
      const ids = Array.from(
        new Set(
          v
            .filter((item): item is string => typeof item === 'string')
            .map((item) => sanitizeText(item, 128))
            .filter(Boolean)
        )
      ).slice(0, 16);
      if (ids.length > 0) {
        cleanOrder[safeKey] = ids;
      }
    }
    if (Object.keys(cleanOrder).length > 0) {
      optionOrderByField = cleanOrder;
    }
  }
  // Preserve backward compatibility with legacy clients/drafts that send optional playMode/elapsedSeconds
  const playMode = obj.playMode === 'timed' || obj.playMode === 'learning' ? obj.playMode : undefined;
  const rawElapsed = obj.elapsedSeconds !== undefined ? Number(obj.elapsedSeconds) : undefined;
  const elapsedSeconds =
    rawElapsed !== undefined && Number.isFinite(rawElapsed)
      ? Math.min(86_400, Math.max(0, Math.round(rawElapsed)))
      : undefined;

  const bookmarkedEvidenceIds = Array.isArray(obj.bookmarkedEvidenceIds)
    ? Array.from(
        new Set(
          obj.bookmarkedEvidenceIds
            .filter((item): item is string => typeof item === 'string')
            .map((item) => sanitizeText(item, 64))
            .filter(Boolean)
        )
      ).slice(0, 50)
    : [];

  const markedLines: Record<string, number[]> = {};
  if (obj.markedLines && typeof obj.markedLines === 'object' && !Array.isArray(obj.markedLines)) {
    for (const [key, value] of Object.entries(obj.markedLines as Record<string, unknown>).slice(0, 50)) {
      const safeKey = sanitizeText(key, 64);
      if (!safeKey || !Array.isArray(value)) continue;
      const lines = Array.from(
        new Set(
          value
            .map((n) => Number(n))
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 100_000)
        )
      )
        .sort((a, b) => a - b)
        .slice(0, 200);
      if (lines.length > 0) {
        markedLines[safeKey] = lines;
      }
    }
  }

  const nowMs = Date.now();
  const parsedClientUpdatedAt =
    typeof obj.updatedAt === 'string' && obj.updatedAt.trim()
      ? Date.parse(obj.updatedAt)
      : NaN;
  const updatedAt =
    Number.isFinite(parsedClientUpdatedAt) &&
    parsedClientUpdatedAt > 0 &&
    parsedClientUpdatedAt <= nowMs + 60_000
      ? new Date(parsedClientUpdatedAt).toISOString()
      : new Date(nowMs).toISOString();

  return {
    answer,
    answerFormat,
    ...(selectedAnswers ? { selectedAnswers } : {}),
    ...(optionOrderByField ? { optionOrderByField } : {}),
    notes,
    bookmarkedEvidenceIds,
    markedLines,
    ...(elapsedSeconds !== undefined ? { elapsedSeconds } : {}),
    ...(playMode !== undefined ? { playMode } : {}),
    ...(typeof obj.completed === 'boolean' ? { completed: obj.completed } : {}),
    ...(typeof obj.revision === 'number' && Number.isInteger(obj.revision) && obj.revision >= 0
      ? { revision: obj.revision }
      : {}),
    updatedAt,
  };
}

function buildPublicChallengePayload(
  session: DynamicChallengeSession,
  extra: {
    quotaRemainingDaily?: number | null;
    quotaRemainingMonthly?: number | null;
    unlimitedQuota?: boolean;
    savedToLibrary?: boolean;
    libraryFull?: boolean;
    saveError?: boolean;
    libraryCount?: number;
    libraryLimit?: number;
    sealedScenario?: string | null;
  } = {}
) {
  const attemptsUsed = 0;
  const maxAttempts = session.maxAttempts ?? 3;
  const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
  const safeEvidence = Array.isArray(session.evidence) ? session.evidence : [];
  const safeHints = Array.isArray(session.hints) ? session.hints : [];
  const safeHintsRevealed = Math.min(safeHints.length, Math.max(0, session.hintsRevealed ?? 0));
  const publicFields = stripPrivateDynamicFieldData(session.investigationFields);
  return {
    sessionId: session.sessionId,
    challengeId: session.challengeId ?? null,
    incidentId: session.incidentId,
    environment: session.environment,
    severity: session.severity,
    title: session.title,
    domain: session.domain,
    difficulty: session.difficulty,
    briefing: session.briefing,
    objective: session.objective,
    evidence: safeEvidence,
    topology: session.topology ?? null,
    investigationFields: publicFields,
    passingScorePercent: DYNAMIC_PASSING_SCORE_PERCENT,
    recommendedReportSections: Array.isArray(session.recommendedReportSections)
      ? session.recommendedReportSections
      : [],
    hintsTotal: safeHints.length > 0 ? safeHints.length : 3,
    hintsRevealed: safeHintsRevealed,
    revealedHints: safeHints.slice(0, safeHintsRevealed),
    hintPenaltyPerHint: HINT_PENALTY_POINTS,
    expiresAt: new Date(session.expiresAt).toISOString(),
    maxScore: session.maxScore,
    attemptsUsed,
    maxAttempts,
    attemptsRemaining: 0,
    servedFromFallbackPool: Boolean(session.servedFromFallbackPool),
    servedFromValidatedPool: Boolean(session.servedFromValidatedPool),
    isOfflinePractice: Boolean(session.servedFromFallbackPool),
    isReplay,
    unrankedPractice: isReplay,
    generatedAt: session.generatedAt ?? new Date(session.createdAt).toISOString(),
    version: session.version ?? 1,
    ...(extra.quotaRemainingDaily !== undefined
      ? { quotaRemainingDaily: extra.quotaRemainingDaily }
      : {}),
    ...(extra.quotaRemainingMonthly !== undefined
      ? { quotaRemainingMonthly: extra.quotaRemainingMonthly }
      : {}),
    ...(extra.unlimitedQuota !== undefined ? { unlimitedQuota: extra.unlimitedQuota } : {}),
    ...(extra.savedToLibrary !== undefined ? { savedToLibrary: extra.savedToLibrary } : {}),
    ...(extra.libraryFull !== undefined ? { libraryFull: extra.libraryFull } : {}),
    ...(extra.saveError !== undefined ? { saveError: extra.saveError } : {}),
    ...(extra.libraryCount !== undefined ? { libraryCount: extra.libraryCount } : {}),
    ...(extra.libraryLimit !== undefined ? { libraryLimit: extra.libraryLimit } : {}),
    ...(extra.sealedScenario ? { sealedScenario: extra.sealedScenario } : {}),
  };
}

function sanitizeScrubbedBullets(
  items: string[],
  expectedAnswer: string,
  evaluationCriteria: string[],
  fallbackText: string
): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const item of items) {
    const scrubbed = scrubPrivateCriteriaLeak(item, expectedAnswer, evaluationCriteria).trim();
    const normalized =
      scrubbed === '[protected evaluation criterion]' ||
      /^\[protected evaluation criterion\]\.?$/i.test(scrubbed)
        ? fallbackText
        : scrubbed;
    if (normalized && !seen.has(normalized.toLowerCase())) {
      seen.add(normalized.toLowerCase());
      output.push(normalized);
    }
  }
  return output;
}

function hashClientIp(req: Request): string {
  const rawIp = req.ip || req.socket.remoteAddress || 'unknown';
  return crypto.createHash('sha256').update(rawIp).digest('hex').slice(0, 24);
}

function resolveActor(req: Request): {
  ownerType: 'user' | 'guest';
  ownerId: string;
  subjectKey: string;
  uid: string | null;
} {
  if (req.authUser?.uid) {
    return {
      ownerType: 'user',
      ownerId: req.authUser.uid,
      subjectKey: `user:${req.authUser.uid}`,
      uid: req.authUser.uid,
    };
  }
  const ipHash = hashClientIp(req);
  return {
    ownerType: 'guest',
    ownerId: ipHash,
    subjectKey: `guest:${ipHash}`,
    uid: null,
  };
}

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void) =>
  (req: Request, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAllowedOrigin(req: Request, originHeader: string, allowedOrigins: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const normalizedOrigin = parsed.origin;
  const host = req.get('host');
  if (host) {
    const sameProtoOrigin = `${req.protocol}://${host}`;
    if (normalizedOrigin === sameProtoOrigin) {
      return true;
    }
  }
  const forwardedHost = req.header('x-forwarded-host');
  if (forwardedHost) {
    const firstForwardedHost = forwardedHost.split(',')[0].trim();
    if (firstForwardedHost && normalizedOrigin === `${req.protocol}://${firstForwardedHost}`) {
      return true;
    }
  }

  return allowedOrigins.includes(normalizedOrigin);
}

export interface AppDependencies {
  config?: ServerConfig;
  store?: PersistenceStore;
  gemini?: GeminiGateway;
  tokenVerifier?: TokenVerifier;
  logger?: StructuredLogger;
  metrics?: MetricsRegistry;
  feedbackMailer?: FeedbackMailer;
  enableFrontendMiddleware?: boolean;
}

export async function createApp(deps: AppDependencies = {}) {
  const config = deps.config ?? loadServerConfig();
  const logger = deps.logger ?? new StructuredLogger();
  const metrics = deps.metrics ?? new MetricsRegistry();
  const store = deps.store ?? new LocalAtomicStore(config);
  const feedbackMailer = deps.feedbackMailer ?? createFeedbackMailer(config);
  const feedbackDuplicateGuard = new FeedbackDuplicateGuard();
  const budgetGuard: GlobalBudgetGuard = {
    reserveAttempt: (reserveTokens, stage) => {
      const tutorHeadroom =
        stage === 'tutor'
          ? {
              reserveRequestHeadroom:
                config.globalGeminiDailyRequests >= 5
                  ? Math.min(10, Math.max(1, Math.floor(config.globalGeminiDailyRequests * 0.05)))
                  : 0,
              reserveTokenHeadroom:
                config.globalGeminiDailyTokens >= config.geminiReserveTokensReview * 4
                  ? config.geminiReserveTokensReview
                  : 0,
            }
          : undefined;
      return store.reserveGlobalGeminiAttemptBudget(
        {
          dailyRequestLimit: config.globalGeminiDailyRequests,
          monthlyRequestLimit: config.globalGeminiMonthlyRequests,
          dailyTokenLimit: config.globalGeminiDailyTokens,
          monthlyTokenLimit: config.globalGeminiMonthlyTokens,
        },
        reserveTokens,
        tutorHeadroom
      );
    },
    reconcileAttempt: (params) => store.reconcileGlobalGeminiAttemptBudget(params),
  };
  const usingBuiltinGemini = !deps.gemini || Boolean(deps.gemini.managesGlobalBudget);
  const gemini = deps.gemini ?? createGeminiGateway(config, logger, metrics, undefined, budgetGuard);
  const tokenVerifier = deps.tokenVerifier ?? createFirebaseTokenVerifier(config);
  const authMw = createAuthMiddleware(tokenVerifier, logger);
  const optionalAuthPublic = asyncHandler(authMw.optionalAuth);
  const requireAuthOnly = asyncHandler(authMw.requireAuth);
  const requireEligibility = asyncHandler(createRequireEligibilityMiddleware(config, store));
  const optionalAuth = [optionalAuthPublic, requireEligibility];
  const requireAuth = [requireAuthOnly, requireEligibility];
  const inFlightGenerations = new Map<string, { requestId: string; aborted: boolean }>();
  const inFlightPoolClaimsByActor = new Map<string, Set<string>>();
  const idempotency = new IdempotencyStore({ ttlMs: 15 * 60_000, maxEntries: 2000 });
  const guestCampaignStates = new Map<
    string,
    {
      attemptsUsed: number;
      hintsRevealed: number;
      finalizedOutcome: CampaignRoomOutcome | null;
      roomScore: number;
      updatedAtMs: number;
    }
  >();

  const resolveGuestCampaignSessionKey = (req: Request, roomId: number): string => {
    const actor = resolveActor(req);
    const headerGuestId = req.header('x-guest-session');
    const bodyGuestId =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>).guestClientId
        : undefined;
    const rawGuestId =
      typeof headerGuestId === 'string' && headerGuestId.trim()
        ? headerGuestId.trim()
        : typeof bodyGuestId === 'string' && bodyGuestId.trim()
          ? bodyGuestId.trim()
          : 'default';
    const safeGuestId = /^[a-zA-Z0-9_-]{4,64}$/.test(rawGuestId) ? rawGuestId : 'default';
    return `${actor.subjectKey}:${safeGuestId}:${roomId}`;
  };

  const getOrCreateGuestCampaignState = (key: string) => {
    const now = Date.now();
    if (guestCampaignStates.size > 5000) {
      for (const [entryKey, entryVal] of guestCampaignStates.entries()) {
        if (now - entryVal.updatedAtMs > 24 * 60 * 60_000) {
          guestCampaignStates.delete(entryKey);
        }
      }
    }
    const existing = guestCampaignStates.get(key);
    if (existing) {
      existing.updatedAtMs = now;
      return existing;
    }
    const created = {
      attemptsUsed: 0,
      hintsRevealed: 0,
      finalizedOutcome: null as CampaignRoomOutcome | null,
      roomScore: 0,
      updatedAtMs: now,
    };
    guestCampaignStates.set(key, created);
    return created;
  };

  const beginJsonIdempotency = async (
    scope: string,
    req: Request,
    res: Response
  ): Promise<{ handled: boolean; compositeKey: string | null }> => {
    const key = extractIdempotencyKey(req);
    if (!key) return { handled: false, compositeKey: null };

    const begun = idempotency.begin(scope, key);
    if (begun.status === 'completed') {
      res.setHeader('X-Idempotent-Replay', 'true');
      res.status(begun.response.statusCode).json(begun.response.body);
      return { handled: true, compositeKey: null };
    }
    if (begun.status === 'in_flight') {
      const settled = await Promise.race([
        begun.promise,
        new Promise<'wait_timeout'>((resolve) => setTimeout(() => resolve('wait_timeout'), 25_000)),
      ]);
      if (settled && settled !== 'wait_timeout') {
        res.setHeader('X-Idempotent-Replay', 'true');
        res.status(settled.statusCode).json(settled.body);
        return { handled: true, compositeKey: null };
      }
      res.status(409).json({
        error: 'An identical request is currently being processed. Please wait a moment.',
        errorCode: 'idempotent_in_flight',
        retryable: true,
      });
      return { handled: true, compositeKey: null };
    }
    return { handled: false, compositeKey: begun.compositeKey };
  };
  const poolManager = new ValidatedPoolManager({
    config,
    store,
    gemini,
    logger,
    budgetGuard: usingBuiltinGemini ? undefined : budgetGuard,
  });
  if (config.poolAutoReplenishEnabled) {
    poolManager.startBackgroundTimer();
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(attachRequestContext(logger, metrics));

  // Enforce configured allowed browser origins on /api/* without using wildcard CORS.
  // Never treats CORS as authentication; auth tokens & ownership are still enforced per route.
  app.use('/api', (req, res, next) => {
    const origin = req.header('origin');
    if (!origin) {
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    if (!isAllowedOrigin(req, origin, config.allowedOrigins)) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return;
    }

    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      `Content-Type, Authorization, X-Request-Id, ${ELIGIBILITY_TOKEN_HEADER}, ${ELIGIBILITY_GUEST_SESSION_HEADER}, ${ELIGIBILITY_TRANSPORT_HEADER}, X-Guest-Session, X-Idempotency-Key`
    );
    res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const dynamicGenerateJsonParser = express.json({ limit: config.dynamicGenerateMaxBodySize });
  const rehydrationJsonParser = express.json({ limit: '256kb' });
  app.use('/api/dynamic-challenges/generate', dynamicGenerateJsonParser);
  app.use('/api/dynamic-challenges/generate-stream', dynamicGenerateJsonParser);
  app.use('/api/dynamic-challenges/library', rehydrationJsonParser);
  app.use('/api/tutor/chat', rehydrationJsonParser);
  app.use(express.json({ limit: config.maxJsonBodySize }));
  app.use(
    '/api/academy',
    optionalAuthPublic,
    requireEligibility,
    createAcademyRouter({
      asyncHandler,
      optionalAuth: (_req, _res, next) => next(),
      resolveActor,
      store,
      config,
      metrics,
    })
  );

  // Minimal public readiness check (no internal metrics or topology details)
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      try {
        const dbHealth = await store.healthCheck();
        if (!dbHealth.ok) {
          res.status(503).json({ ok: false, status: 'unavailable' });
          return;
        }
        res.json({ ok: true, status: 'ready' });
      } catch (err) {
        logger.error('health_check_failed', {
          error: err instanceof Error ? err.message : 'Unknown error',
        });
        res.status(503).json({ ok: false, status: 'unavailable' });
      }
    })
  );

  // Public 18+ age eligibility status, confirmation & logout endpoints (always accessible prior to entering gameplay)
  app.get(
    '/api/eligibility/status',
    optionalAuthPublic,
    asyncHandler(async (req, res) => {
      try {
        const status = await resolveRequestEligibility(req, config, store);
        res.setHeader('Cache-Control', 'no-store');
        const wantsMemoryFallback = usesMemoryFallbackTransport(req);
        let fallbackToken: string | undefined;
        let fallbackGuestSid: string | undefined;

        if (status.eligible && wantsMemoryFallback) {
          if (req.authUser?.uid && status.scope === 'user') {
            const stored = await store.getUserEligibility(req.authUser.uid);
            fallbackToken = signEligibilityToken(config, {
              subType: 'user',
              uid: req.authUser.uid,
              tokenVersion: stored?.tokenVersion ?? 1,
              confirmedAt: status.confirmedAt!,
              policyVersion: status.policyVersion!,
              ttlMs: MEMORY_FALLBACK_TOKEN_TTL_MS,
            });
          } else if (status.scope === 'guest') {
            const existingGuestSid = extractGuestSessionIdFromRequest(req);
            if (isValidGuestSessionId(existingGuestSid)) {
              fallbackGuestSid = existingGuestSid;
              fallbackToken = signEligibilityToken(config, {
                subType: 'guest',
                guestSessionId: existingGuestSid,
                confirmedAt: status.confirmedAt!,
                policyVersion: status.policyVersion!,
                ttlMs: MEMORY_FALLBACK_TOKEN_TTL_MS,
              });
            }
          }
        }

        res.json({
          eligible: status.eligible,
          confirmedAt: status.confirmedAt,
          policyVersion: status.policyVersion,
          requiredPolicyVersion: ELIGIBILITY_POLICY_VERSION,
          scope: status.scope,
          ...(fallbackToken ? { token: fallbackToken } : {}),
          ...(fallbackGuestSid ? { guestSessionId: fallbackGuestSid } : {}),
        });
      } catch (err) {
        if (err instanceof EligibilityConfigurationError) {
          res.status(503).json({
            error: 'Age eligibility verification service is temporarily unavailable.',
            errorCode: err.errorCode,
          });
          return;
        }
        throw err;
      }
    })
  );

  app.post(
    '/api/eligibility/confirm',
    optionalAuthPublic,
    asyncHandler(async (req, res) => {
      try {
        assertEligibilitySigningConfigured(config);
      } catch (err) {
        if (err instanceof EligibilityConfigurationError) {
          res.status(503).json({
            error: 'Age eligibility verification service is temporarily unavailable.',
            errorCode: err.errorCode,
          });
          return;
        }
        throw err;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      if (body.confirmed !== true) {
        res.status(400).json({
          error: 'Explicit age confirmation (18+) is required.',
          errorCode: 'eligibility_confirmation_invalid',
        });
        return;
      }

      const wantsMemoryFallback = usesMemoryFallbackTransport(req);
      const confirmedAt = new Date().toISOString();

      if (req.authUser?.uid) {
        const stored = await store.setUserEligibility(req.authUser.uid, {
          confirmed: true,
          confirmedAt,
          policyVersion: ELIGIBILITY_POLICY_VERSION,
        });
        const cookieToken = signEligibilityToken(config, {
          subType: 'user',
          uid: req.authUser.uid,
          tokenVersion: stored.tokenVersion ?? 1,
          confirmedAt: stored.confirmedAt,
          policyVersion: stored.policyVersion,
          ttlMs: USER_TOKEN_TTL_MS,
        });
        res.setHeader(
          'Set-Cookie',
          buildEligibilityCookieHeader(cookieToken, req, Math.floor(USER_TOKEN_TTL_MS / 1000))
        );
        res.setHeader('Cache-Control', 'no-store');
        const fallbackToken = wantsMemoryFallback
          ? signEligibilityToken(config, {
              subType: 'user',
              uid: req.authUser.uid,
              tokenVersion: stored.tokenVersion ?? 1,
              confirmedAt: stored.confirmedAt,
              policyVersion: stored.policyVersion,
              ttlMs: MEMORY_FALLBACK_TOKEN_TTL_MS,
            })
          : undefined;
        res.json({
          eligible: true,
          confirmedAt: stored.confirmedAt,
          policyVersion: stored.policyVersion,
          scope: 'user',
          ...(fallbackToken ? { token: fallbackToken } : {}),
        });
        return;
      }

      let guestSessionId = extractGuestSessionIdFromRequest(req);
      if (
        !isValidGuestSessionId(guestSessionId) ||
        (await store.isGuestEligibilitySessionRevoked(hashGuestSessionId(guestSessionId)))
      ) {
        guestSessionId = generateGuestSessionId();
      }
      const cookieToken = signEligibilityToken(config, {
        subType: 'guest',
        guestSessionId,
        confirmedAt,
        policyVersion: ELIGIBILITY_POLICY_VERSION,
        ttlMs: GUEST_TOKEN_TTL_MS,
      });
      res.setHeader('Set-Cookie', [
        buildEligibilityCookieHeader(cookieToken, req, Math.floor(GUEST_TOKEN_TTL_MS / 1000)),
        buildGuestSessionCookieHeader(guestSessionId, req, Math.floor(GUEST_TOKEN_TTL_MS / 1000)),
      ]);
      res.setHeader('Cache-Control', 'no-store');

      const fallbackToken = wantsMemoryFallback
        ? signEligibilityToken(config, {
            subType: 'guest',
            guestSessionId,
            confirmedAt,
            policyVersion: ELIGIBILITY_POLICY_VERSION,
            ttlMs: MEMORY_FALLBACK_TOKEN_TTL_MS,
          })
        : undefined;
      res.json({
        eligible: true,
        confirmedAt,
        policyVersion: ELIGIBILITY_POLICY_VERSION,
        scope: 'guest',
        ...(fallbackToken ? { token: fallbackToken, guestSessionId } : {}),
      });
    })
  );

  app.post(
    '/api/eligibility/logout',
    optionalAuthPublic,
    asyncHandler(async (req, res) => {
      const rawGuestSid = extractGuestSessionIdFromRequest(req);
      if (isValidGuestSessionId(rawGuestSid)) {
        await store.revokeGuestEligibilitySession(
          hashGuestSessionId(rawGuestSid),
          GUEST_TOKEN_TTL_MS,
          'guest_logout'
        );
      }
      res.setHeader('Set-Cookie', [
        buildClearCookieHeader(ELIGIBILITY_COOKIE_NAME, req),
        buildClearCookieHeader(GUEST_SESSION_COOKIE_NAME, req),
      ]);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true });
    })
  );

  // Public feedback capability status (exposes zero credentials or provider internals)
  app.get(
    '/api/feedback/status',
    asyncHandler(async (_req, res) => {
      const feedbackUsage = await store.getGlobalFeedbackUsage(config.feedbackGlobalDailyLimit);
      res.json({
        directDeliveryEnabled: feedbackMailer.isConfigured(),
        dailyLimitReached: feedbackUsage.exhausted,
        contactEmail: FEEDBACK_RECIPIENT_EMAIL,
      });
    })
  );

  // Global Bug Report & Feature Request delivery endpoint (available to guests & signed-in users without eligibility confirmation so users can contact support)
  app.post(
    '/api/feedback',
    optionalAuthPublic,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const idem = await beginJsonIdempotency(`feedback:${actor.subjectKey}`, req, res);
      if (idem.handled) return;

      let committedIdem = false;
      try {
        // Preserves per-user rate limit (5/min) for all actors including admins and developers
        const rl = await store.consumeRateLimit(
          `feedback:${actor.subjectKey}`,
          config.rateLimitFeedbackPerMin,
          60_000
        );
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({
            delivered: false,
            error: 'Too many feedback submissions. Please wait a minute before trying again.',
            retryAfterSeconds: rl.retryAfterSeconds,
          });
          return;
        }

        let validated: ReturnType<typeof validateAndSanitizeFeedbackPayload>;
        try {
          validated = validateAndSanitizeFeedbackPayload(req.body, {
            minDwellMs: config.feedbackMinDwellMs,
          });
        } catch (err) {
          if (err instanceof FeedbackValidationError) {
            logger.warn('feedback_validation_rejected', {
              actorType: actor.ownerType,
              reason: err.message,
            });
            res.status(err.status).json({
              delivered: false,
              error: err.message,
            });
            return;
          }
          throw err;
        }

        if (!feedbackDuplicateGuard.tryAcquire(actor.subjectKey, validated.fingerprint)) {
          res.status(429).json({
            delivered: false,
            error: 'An identical feedback submission was already received recently.',
            retryAfterSeconds: 60,
          });
          return;
        }

        let delivered = false;
        let reservation: Awaited<ReturnType<typeof store.reserveGlobalFeedbackQuota>> | null = null;
        try {
          if (!feedbackMailer.isConfigured()) {
            res.status(503).json({
              delivered: false,
              fallbackMode: 'mailto',
              error:
                'Direct email delivery is not configured on this server. Use the pre-filled email option below to send your feedback.',
            });
            return;
          }

          // Global daily quota (no admin/developer bypass) reserved atomically BEFORE provider call
          reservation = await store.reserveGlobalFeedbackQuota(config.feedbackGlobalDailyLimit);
          if (!reservation.allowed) {
            metrics.rateLimitBlocked += 1;
            res.setHeader('Retry-After', String(reservation.retryAfterSeconds));
            res.status(429).json({
              delivered: false,
              dailyLimitReached: true,
              fallbackMode: 'mailto',
              retryAfterSeconds: reservation.retryAfterSeconds,
              error: FEEDBACK_DAILY_LIMIT_MESSAGE,
            });
            return;
          }

          const delivery = await feedbackMailer.send({
            to: FEEDBACK_RECIPIENT_EMAIL,
            subject: validated.subject,
            text: validated.text,
            ...(validated.replyTo ? { replyTo: validated.replyTo } : {}),
          });
          delivered = true;
          feedbackDuplicateGuard.markDelivered(actor.subjectKey, validated.fingerprint);
          logger.info('feedback_delivered', {
            kind: validated.payload.kind,
            actorType: actor.ownerType,
            provider: delivery.provider,
            messageId: delivery.messageId,
            dailyDate: reservation.dailyDate,
            dailyUsed: reservation.used,
            dailyLimit: reservation.limit,
          });
          const successBody = {
            ok: true,
            delivered: true,
            messageId: delivery.messageId,
            subject: validated.subject,
          };
          if (idem.compositeKey) {
            idempotency.commit(idem.compositeKey, 200, successBody);
            committedIdem = true;
          }
          res.json(successBody);
        } catch (err) {
          let quotaRefunded = false;
          if (reservation?.allowed && isDefinitiveFeedbackDeliveryFailure(err)) {
            const refund = await store
              .refundGlobalFeedbackQuota(reservation.dailyDate)
              .catch(() => ({ refunded: false }));
            quotaRefunded = refund.refunded;
          }
          const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
          const statusCode = typeof errObj.statusCode === 'number' ? errObj.statusCode : 502;
          const isAuthError = statusCode === 401 || statusCode === 403 || errObj.code === 'EAUTH';

          if (isAuthError) {
            logger.info('feedback_provider_unauthorized', {
              kind: validated.payload.kind,
              actorType: actor.ownerType,
              statusCode,
              quotaRefunded,
              error:
                err instanceof Error
                  ? redactSensitiveTokens(err.message)
                  : 'Email provider unauthorized',
            });
            res.status(502).json({
              delivered: false,
              fallbackMode: 'mailto',
              error:
                'Unable to deliver your feedback directly right now. You can retry or send it with your email app below.',
            });
            return;
          }

          logger.error('feedback_delivery_failed', {
            kind: validated.payload.kind,
            actorType: actor.ownerType,
            quotaRefunded,
            error:
              err instanceof Error
                ? redactSensitiveTokens(err.message)
                : 'Email provider rejected request',
          });
          res.status(502).json({
            delivered: false,
            fallbackMode: 'mailto',
            error:
              'Unable to deliver your feedback directly right now. You can retry or send it with your email app below.',
          });
        } finally {
          if (!delivered) {
            feedbackDuplicateGuard.releaseInFlight(actor.subjectKey, validated.fingerprint);
          }
        }
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  const authorizeOperator = async (req: Request, res: Response): Promise<boolean> => {
    const bearerHeader = req.header('authorization');
    const bearerToken = bearerHeader?.match(/^Bearer\s+(\S+)$/i)?.[1]?.trim() || '';
    const headerToken = req.header('x-metrics-token')?.trim() || '';

    if (config.metricsToken) {
      if (
        timingSafeTokenMatch(headerToken, config.metricsToken) ||
        timingSafeTokenMatch(bearerToken, config.metricsToken)
      ) {
        return true;
      }
    }

    if (!bearerToken) {
      res.status(401).json({ error: 'Authentication required to access operator controls.' });
      return false;
    }
    let user;
    try {
      user = await tokenVerifier(bearerToken);
    } catch {
      res.status(401).json({ error: 'Authentication token is invalid or expired.' });
      return false;
    }
    const email = user.email?.toLowerCase() || '';
    if (!user.emailVerified || !email || !config.adminEmails.includes(email)) {
      res.status(403).json({ error: 'Forbidden: operator access denied.' });
      return false;
    }
    return true;
  };

  // Protected operational metrics endpoint (requires METRICS_TOKEN or verified admin email)
  app.get(
    '/api/metrics',
    asyncHandler(async (req, res) => {
      if (!(await authorizeOperator(req, res))) return;

      const [dbHealth, globalGeminiUsage, globalFeedbackUsage] = await Promise.all([
        store.healthCheck(),
        store.getGlobalGeminiUsage(),
        store.getGlobalFeedbackUsage(config.feedbackGlobalDailyLimit),
      ]);
      const dailyReqPct =
        config.globalGeminiDailyRequests > 0
          ? Number(((globalGeminiUsage.dailyRequests / config.globalGeminiDailyRequests) * 100).toFixed(2))
          : 0;
      const monthlyReqPct =
        config.globalGeminiMonthlyRequests > 0
          ? Number(((globalGeminiUsage.monthlyRequests / config.globalGeminiMonthlyRequests) * 100).toFixed(2))
          : 0;
      const dailyTokPct =
        config.globalGeminiDailyTokens > 0
          ? Number(((globalGeminiUsage.dailyTokens / config.globalGeminiDailyTokens) * 100).toFixed(2))
          : 0;
      const monthlyTokPct =
        config.globalGeminiMonthlyTokens > 0
          ? Number(((globalGeminiUsage.monthlyTokens / config.globalGeminiMonthlyTokens) * 100).toFixed(2))
          : 0;

      res.json({
        ok: dbHealth.ok,
        databaseMode: dbHealth.mode,
        uptimeSeconds: Math.round(process.uptime()),
        metrics: metrics.snapshot(),
        modelHealth: gemini.getModelHealthSnapshot?.() ?? {},
        poolManager: poolManager.getStatus(),
        feedbackDelivery: {
          configured: feedbackMailer.isConfigured(),
          provider:
            feedbackMailer.providerName ?? (feedbackMailer.isConfigured() ? 'custom' : 'none'),
          dailyDate: globalFeedbackUsage.dailyDate,
          dailyUsed: globalFeedbackUsage.used,
          dailyLimit: globalFeedbackUsage.limit,
          dailyRemaining: globalFeedbackUsage.remaining,
          dailyExhausted: globalFeedbackUsage.exhausted,
          resetsAtUtc: globalFeedbackUsage.resetAtUtc,
        },
        globalGeminiUsage,
        aiCostSummary: {
          dailyRequestsUsed: globalGeminiUsage.dailyRequests,
          dailyRequestsLimit: config.globalGeminiDailyRequests,
          dailyRequestsUtilizationPct: dailyReqPct,
          monthlyRequestsUsed: globalGeminiUsage.monthlyRequests,
          monthlyRequestsLimit: config.globalGeminiMonthlyRequests,
          monthlyRequestsUtilizationPct: monthlyReqPct,
          dailyTokensUsed: globalGeminiUsage.dailyTokens,
          dailyTokensLimit: config.globalGeminiDailyTokens,
          dailyTokensUtilizationPct: dailyTokPct,
          monthlyTokensUsed: globalGeminiUsage.monthlyTokens,
          monthlyTokensLimit: config.globalGeminiMonthlyTokens,
          monthlyTokensUtilizationPct: monthlyTokPct,
          maxConcurrentGemini: config.maxConcurrentGemini,
          configuredModels: {
            generate: config.geminiModelGenerate,
            generateFallbacks: config.geminiFallbackModelsGenerate,
            review: config.geminiModelReview,
            reviewFallbacks: config.geminiFallbackModelsReview,
            tutor: config.geminiModelTutor,
            tutorFallbacks: config.geminiFallbackModelsTutor,
          },
        },
      });
    })
  );

  // Admin-only validated pool inventory inspection (92 difficulty × domain buckets)
  app.get(
    '/api/admin/pool/inventory',
    asyncHandler(async (req, res) => {
      if (!(await authorizeOperator(req, res))) return;
      const inventory = await poolManager.getInventorySummary();
      res.json({
        ok: true,
        inventory,
        status: poolManager.getStatus(),
      });
    })
  );

  // Admin-only controlled pool replenishment (never runs automatically unless explicitly enabled)
  app.post(
    '/api/admin/pool/replenish',
    asyncHandler(async (req, res) => {
      if (!(await authorizeOperator(req, res))) return;
      const body = (req.body ?? {}) as Record<string, unknown>;
      let difficulty: ChallengeDifficulty | undefined;
      if (body.difficulty !== undefined && body.difficulty !== '') {
        if (
          typeof body.difficulty !== 'string' ||
          !VALID_DIFFICULTIES.includes(body.difficulty as ChallengeDifficulty)
        ) {
          res
            .status(400)
            .json({ error: 'Invalid difficulty. Must be Easy, Medium, Hard, or Expert.' });
          return;
        }
        difficulty = body.difficulty as ChallengeDifficulty;
      }
      let domain: string | undefined;
      if (body.domain !== undefined && body.domain !== '') {
        try {
          domain = validateRequestedDomain(body.domain);
        } catch (err) {
          const upstream = getUpstreamErrorDetails(err);
          res.status(upstream.status).json({ error: upstream.message });
          return;
        }
      }
      let maxToGenerate: number | undefined;
      if (body.maxToGenerate !== undefined) {
        const parsed = Number(body.maxToGenerate);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
          res.status(400).json({ error: 'maxToGenerate must be an integer between 1 and 5.' });
          return;
        }
        maxToGenerate = parsed;
      }

      const result = await poolManager.replenishOnce({
        difficulty,
        domain,
        maxToGenerate,
        trigger: 'manual',
      });
      res.json({
        ok: true,
        result,
        status: poolManager.getStatus(),
      });
    })
  );

  // Operator-only campaign account isolation audit (non-destructive)
  app.get(
    '/api/admin/isolation/audit',
    asyncHandler(async (req, res) => {
      if (!(await authorizeOperator(req, res))) return;
      const report = await store.auditCampaignIsolation();
      res.json(report);
    })
  );

  // Operator-only remediation of contaminated unverified guest migrations (preserves all verified rooms and leaderboard entries)
  app.post(
    '/api/admin/isolation/remediate',
    asyncHandler(async (req, res) => {
      if (!(await authorizeOperator(req, res))) return;
      const body = (req.body ?? {}) as Record<string, unknown>;

      if (body.dryRun !== undefined && typeof body.dryRun !== 'boolean') {
        res.status(400).json({ error: 'dryRun must be a boolean.' });
        return;
      }
      if (
        body.stripUnverifiedMigrations !== undefined &&
        typeof body.stripUnverifiedMigrations !== 'boolean'
      ) {
        res.status(400).json({ error: 'stripUnverifiedMigrations must be a boolean.' });
        return;
      }
      let targetUids: string[] | undefined;
      if (body.targetUids !== undefined) {
        if (!Array.isArray(body.targetUids) || body.targetUids.length > 500) {
          res.status(400).json({ error: 'targetUids must be an array of at most 500 user IDs.' });
          return;
        }
        targetUids = [];
        for (const item of body.targetUids) {
          if (typeof item !== 'string' || !/^[a-zA-Z0-9_-]{4,128}$/.test(item.trim())) {
            res.status(400).json({ error: 'targetUids contains an invalid Firebase UID.' });
            return;
          }
          targetUids.push(item.trim());
        }
      }

      const result = await store.remediateCampaignIsolation({
        dryRun: body.dryRun !== undefined ? body.dryRun : true,
        targetUids,
        stripUnverifiedMigrations:
          body.stripUnverifiedMigrations !== undefined ? body.stripUnverifiedMigrations : true,
      });
      res.json(result);
    })
  );

  // Account entitlements & quota summary (server-derived)
  app.get(
    '/api/account/entitlements',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const entRecord = actor.uid ? await store.getEntitlement(actor.uid) : null;
      const effective = resolveEffectiveEntitlement(
        actor.uid,
        entRecord,
        config,
        req.authUser ?? null
      );
      const [quota, tutorUsage] = await Promise.all([
        store.getUsageQuota(actor.subjectKey),
        store.getTutorUsageQuota(actor.subjectKey),
      ]);

      const resetWindows = getQuotaResetWindows();
      res.json({
        authenticated: Boolean(actor.uid),
        tier: effective.tier,
        status: effective.status,
        unlimitedQuota: effective.unlimitedQuota,
        isDeveloper: effective.isDeveloper,
        dailyUsed: quota.dailyCount,
        dailyLimit: effective.dailyLimit,
        monthlyUsed: quota.monthlyCount,
        monthlyLimit: effective.monthlyLimit,
        dailyResetAt: resetWindows.dailyResetAt,
        monthlyResetAt: resetWindows.monthlyResetAt,
        tutorQuota: {
          unlimited: effective.unlimitedQuota,
          dailyUsed: tutorUsage.dailyCount,
          dailyLimit: effective.tutorDailyLimit,
          monthlyUsed: tutorUsage.monthlyCount,
          monthlyLimit: effective.tutorMonthlyLimit,
          dailyResetAt: resetWindows.dailyResetAt,
          monthlyResetAt: resetWindows.monthlyResetAt,
        },
        allowedDifficulties: effective.allowedDifficulties,
        currentPeriodEnd: effective.currentPeriodEnd,
        canGenerateDynamic: effective.canGenerateDynamic,
        modeAccess: effective.modeAccess,
      });
    })
  );

  // Dynamic Challenge Mode persistent player statistics
  app.get(
    '/api/dynamic-challenges/stats',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const stats: DynamicChallengeStats = await store.getDynamicStats(actor.subjectKey);
      res.json(stats);
    })
  );

  // Authenticated player progress retrieval
  app.get(
    '/api/account/progress',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const [progress, entRecord, rankInfo] = await Promise.all([
        store.getUserProgress(uid),
        store.getEntitlement(uid),
        store.getLeaderboardRank(uid),
      ]);
      const entitlement = resolveEffectiveEntitlement(uid, entRecord, config, req.authUser ?? null);

      res.json({
        progress: progress ?? {
          uid,
          callsign: '',
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          migratedLocalAt: null,
          leaderboardHidden: false,
          updatedAt: new Date().toISOString(),
        },
        entitlement,
        leaderboardRank: rankInfo.rank,
        totalRankedPlayers: rankInfo.totalRankedPlayers,
      });
    })
  );

  // Backward-compatible localStorage -> server progress migration (validated, non-destructive)
  app.post(
    '/api/account/migrate-progress',
    requireAuth,
    asyncHandler(async (req, res) => {
    const uid = req.authUser!.uid;
    const rl = await store.consumeRateLimit(`migrate:${uid}`, 10, 60_000);
    if (!rl.allowed) {
      metrics.rateLimitBlocked += 1;
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many migration requests. Please wait a moment.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawRooms = body.completedRooms;
    if (!rawRooms || typeof rawRooms !== 'object' || Array.isArray(rawRooms)) {
      res.status(400).json({ error: 'completedRooms must be an object keyed by room ID.' });
      return;
    }

    const sanitizedRooms: Record<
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
    > = {};
    for (const [k, v] of Object.entries(rawRooms as Record<string, unknown>)) {
      if (!/^(10|[1-9])$/.test(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Record<string, unknown>;
      const rawElapsed = rec.bestTimeSeconds ?? rec.elapsedSeconds;
      const parsedElapsed = rawElapsed !== undefined ? Number(rawElapsed) : 1;
      const elapsedSeconds =
        Number.isFinite(parsedElapsed) && parsedElapsed >= 0 && parsedElapsed <= 86_400
          ? Math.round(parsedElapsed)
          : 1;
      const hintsUsed = Number(rec.hintsUsed ?? 0);
      const mistakes = Number(rec.mistakes ?? 0);
      const bestScore =
        rec.bestScore !== undefined && Number.isFinite(Number(rec.bestScore))
          ? Number(rec.bestScore)
          : undefined;
      const outcome: CampaignRoomOutcome | undefined =
        rec.outcome === 'unsuccessful'
          ? 'unsuccessful'
          : rec.outcome === 'solved'
          ? 'solved'
          : undefined;
      const evaluatedAttempts =
        rec.evaluatedAttempts !== undefined && Number.isFinite(Number(rec.evaluatedAttempts))
          ? Number(rec.evaluatedAttempts)
          : undefined;
      const completedAt =
        typeof rec.completedAt === 'string' ? sanitizeText(rec.completedAt, 64) : undefined;
      sanitizedRooms[k] = {
        elapsedSeconds,
        hintsUsed,
        mistakes,
        bestScore,
        outcome,
        forfeited: rec.forfeited === true,
        evaluatedAttempts,
        firstAttemptSuccess:
          typeof rec.firstAttemptSuccess === 'boolean' ? rec.firstAttemptSuccess : undefined,
        completedAt,
      };
    }

    const rawIntel = Array.isArray(body.readIntelIds) ? body.readIntelIds : [];
    const readIntelIds = rawIntel
      .filter((id): id is string => typeof id === 'string' && VALID_INTEL_IDS.has(id))
      .slice(0, 20);

    let guestSnapshotId: string | undefined;
    if (body.guestSnapshotId !== undefined && body.guestSnapshotId !== null && body.guestSnapshotId !== '') {
      if (typeof body.guestSnapshotId !== 'string' || !/^[a-zA-Z0-9_-]{4,64}$/.test(body.guestSnapshotId.trim())) {
        res.status(400).json({ error: 'Invalid guestSnapshotId format.' });
        return;
      }
      guestSnapshotId = body.guestSnapshotId.trim();
    }

    const callsign = typeof body.callsign === 'string' && isValidCallsign(body.callsign)
      ? body.callsign.trim()
      : undefined;

    const result = await store.migrateLocalProgress({
      uid,
      callsign,
      guestSnapshotId,
      completedRooms: sanitizedRooms,
      readIntelIds,
    });

    if (result.alreadyClaimedByOtherAccount) {
      res.status(409).json({
        error: 'This guest progress snapshot has already been imported into another account.',
        errorCode: 'guest_snapshot_already_claimed',
      });
      return;
    }

    res.json(result);
    })
  );

  // Authoritative Campaign Sessions: start, hint reveal, mistake recording, and solution verification
  app.post(
    '/api/campaign/rooms/:roomId/session',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign-session:${uid}`, 30, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many room session starts. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }

      const started = await store.startCampaignSession({
        uid,
        roomId,
        sessionTtlMs: config.campaignSessionTtlMs,
      });
      if (started.status === 'locked' || !started.session) {
        res.status(403).json({
          error: 'Clear the preceding campaign room before starting a ranked session for this room.',
        });
        return;
      }

      res.json({
        sessionId: started.session.sessionId,
        roomId: started.session.roomId,
        startedAt: new Date(started.session.startedAt).toISOString(),
        expiresAt: new Date(started.session.expiresAt).toISOString(),
        hintsRevealed: started.session.hintsRevealed,
        revealedHints: getCampaignRoomHints(roomId, started.session.hintsRevealed),
        mistakes: started.session.mistakes,
        attemptsUsed: started.session.mistakes,
        attemptsRemaining: started.isReplay
          ? null
          : Math.max(0, MAX_CAMPAIGN_ROOM_ATTEMPTS - started.session.mistakes),
        maxAttempts: started.maxAttempts ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
        isReplay: Boolean(started.isReplay),
        finalizedRecord: started.finalizedRecord ?? null,
        roomDrafts: started.roomDrafts ?? null,
      });
    })
  );

  app.put(
    '/api/campaign/rooms/:roomId/draft',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign-draft:${uid}`, 120, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many draft saves. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawState = body.puzzleState;
      if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
        res.status(400).json({ error: 'puzzleState must be a JSON object.' });
        return;
      }

      const isReplay = body.isReplay === true;
      const completed = typeof body.completed === 'boolean' ? body.completed : false;
      const notes = typeof body.notes === 'string' ? body.notes : undefined;
      const hintsRevealed =
        typeof body.hintsRevealed === 'number' && Number.isFinite(body.hintsRevealed)
          ? Math.max(0, Math.min(3, Math.floor(body.hintsRevealed)))
          : undefined;
      const attemptsUsed =
        typeof body.attemptsUsed === 'number' && Number.isFinite(body.attemptsUsed)
          ? Math.max(0, Math.min(3, Math.floor(body.attemptsUsed)))
          : undefined;
      const updatedAt =
        typeof body.updatedAt === 'string' && Number.isFinite(Date.parse(body.updatedAt))
          ? body.updatedAt
          : undefined;

      const saved = await store.saveCampaignRoomDraft({
        uid,
        roomId,
        puzzleState: rawState as Record<string, unknown>,
        notes,
        isReplay,
        completed,
        hintsRevealed,
        attemptsUsed,
        updatedAt,
      });

      if (saved.status === 'invalid_room') {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }
      if (saved.status === 'locked') {
        res.status(403).json({
          error: 'Clear the preceding campaign room before saving drafts for this room.',
        });
        return;
      }
      if (saved.status === 'payload_too_large') {
        res.status(413).json({ error: 'Draft payload exceeds maximum allowed size.' });
        return;
      }

      res.json({
        roomId,
        drafts: saved.drafts,
        stale: saved.status === 'stale',
        officialLocked: saved.status === 'official_locked',
      });
    })
  );

  app.post(
    '/api/campaign/sessions/:sessionId/hints',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid campaign session ID format.' });
        return;
      }

      const idem = await beginJsonIdempotency(`campaign-hint:${uid}:${sessionId}`, req, res);
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(`campaign-hint:${uid}`, 30, 60_000);
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({ error: 'Too many hint requests. Please wait a moment.' });
          return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const rawTarget = Number(body.targetHintsRevealed);
        const targetHintsRevealed =
          Number.isInteger(rawTarget) && rawTarget >= 1 && rawTarget <= 3 ? rawTarget : undefined;

        const result = await store.revealCampaignHint(
          sessionId,
          uid,
          Date.now(),
          targetHintsRevealed
        );
        if (result.status === 'not_found' || result.status === 'expired') {
          res.status(result.status === 'expired' ? 410 : 404).json({
            error: 'Campaign room session expired or not found.',
            errorCode: result.status === 'expired' ? 'session_expired' : undefined,
          });
          return;
        }
        if (result.status === 'forbidden') {
          res.status(403).json({ error: 'You do not have access to this campaign session.' });
          return;
        }

        const hintsRevealed = result.hintsRevealed ?? 0;
        const payload = {
          sessionId,
          hintsRevealed,
          revealedHints: result.roomId ? getCampaignRoomHints(result.roomId, hintsRevealed) : [],
          locked: result.status === 'locked',
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  app.post(
    '/api/campaign/sessions/:sessionId/mistake',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid campaign session ID format.' });
        return;
      }

      const idem = await beginJsonIdempotency(`campaign-mistake:${uid}:${sessionId}`, req, res);
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(`campaign-mistake:${uid}`, 60, 60_000);
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({ error: 'Too many mistake updates. Please wait a moment.' });
          return;
        }

        const result = await store.recordCampaignMistake(sessionId, uid);
        if (result.status === 'not_found' || result.status === 'expired') {
          res.status(result.status === 'expired' ? 410 : 404).json({
            error: 'Campaign room session expired or not found.',
            errorCode: result.status === 'expired' ? 'session_expired' : undefined,
          });
          return;
        }
        if (result.status === 'forbidden') {
          res.status(403).json({ error: 'You do not have access to this campaign session.' });
          return;
        }

        const finalized = result.status === 'finalized_unsuccessful';
        const payload = {
          sessionId,
          mistakes: result.mistakes ?? 0,
          attemptsUsed: result.attemptsUsed ?? result.mistakes ?? 0,
          attemptsRemaining: result.attemptsRemaining ?? null,
          maxAttempts: result.maxAttempts ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
          isReplay: Boolean(result.isReplay),
          locked: result.status === 'locked' || finalized,
          finalized,
          outcome: finalized ? 'unsuccessful' : undefined,
          roomScore: finalized ? 0 : undefined,
          ...(finalized && result.roomId
            ? { solutionAnalysis: getCampaignRoomSolutionAnalysis(result.roomId) }
            : {}),
          progress: result.progress,
          leaderboardRank: result.leaderboardRank ?? null,
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  app.post(
    '/api/campaign/rooms/:roomId/forfeit',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }

      const idem = await beginJsonIdempotency(`campaign-forfeit:${uid}:${roomId}`, req, res);
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(`campaign:${uid}`, 30, 60_000);
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({ error: 'Too many room actions. Please wait a moment.' });
          return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const rawSessionId = sanitizeText(body.sessionId, 64);
        const sessionId = rawSessionId && UUID_REGEX.test(rawSessionId) ? rawSessionId : undefined;
        const callsign =
          typeof body.callsign === 'string' && isValidCallsign(body.callsign)
            ? body.callsign.trim()
            : undefined;

        const result = await store.forfeitCampaignRoom({
          uid,
          roomId,
          sessionId,
          callsign,
        });

        if (result.status === 'invalid_room') {
          res.status(400).json({ error: 'Invalid campaign room ID.' });
          return;
        }
        if (result.status === 'locked') {
          res.status(403).json({
            error: 'Finalize the preceding campaign room before accessing this room.',
          });
          return;
        }

        const payload = {
          progress: result.progress,
          roomScore: result.roomScore ?? 0,
          pointsAwarded: 0,
          outcome: result.outcome ?? 'unsuccessful',
          forfeited: Boolean(result.forfeited),
          alreadyFinalized: result.status === 'already_finalized',
          hintsUsed: result.hintsUsed ?? 0,
          attemptsUsed: result.attemptsUsed ?? 0,
          leaderboardRank: result.leaderboardRank ?? null,
          solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  // Authoritative Campaign room completion (server-validated solution & server-tracked hints/attempts)
  app.post(
    '/api/campaign/rooms/:roomId/complete',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const sessionId = sanitizeText(body.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'A valid campaign sessionId is required.' });
        return;
      }

      const idem = await beginJsonIdempotency(
        `campaign-complete:${uid}:${roomId}:${sessionId}`,
        req,
        res
      );
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(`campaign:${uid}`, 30, 60_000);
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({
            error: 'Too many room completion submissions. Slow down and try again.',
          });
          return;
        }

        const verification = verifyCampaignRoomSolution(roomId, body.solution);
        const callsign =
          typeof body.callsign === 'string' && isValidCallsign(body.callsign)
            ? body.callsign.trim()
            : undefined;

        const result = await store.completeVerifiedCampaignSession({
          uid,
          roomId,
          sessionId,
          callsign,
          solutionValid: verification.valid,
        });

        if (result.status === 'not_found') {
          res.status(404).json({ error: 'Campaign room session does not exist.' });
          return;
        }
        if (result.status === 'expired') {
          res.status(410).json({
            error:
              'Your security session timed out. Refreshing session so you can continue without losing progress.',
            errorCode: 'session_expired',
          });
          return;
        }
        if (result.status === 'forbidden' || result.status === 'locked') {
          res.status(403).json({ error: 'You are not authorized to complete this campaign session.' });
          return;
        }
        if (result.status === 'room_mismatch') {
          res.status(400).json({ error: 'Campaign session does not match the requested room.' });
          return;
        }
        if (result.status === 'already_completed') {
          res.status(409).json({
            error: 'This campaign session has already been completed and rewarded.',
          });
          return;
        }
        if (result.status === 'finalized_unsuccessful') {
          const payload = {
            error:
              verification.reason ||
              'Maximum of 3 evaluated attempts reached. Room finalized as unsuccessful with 0 competitive points.',
            errorCode: 'attempts_exhausted',
            finalized: true,
            outcome: 'unsuccessful',
            roomScore: 0,
            pointsAwarded: 0,
            mistakes: result.mistakes ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsUsed: result.attemptsUsed ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsRemaining: 0,
            maxAttempts: result.maxAttempts ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
            hintsUsed: result.hintsUsed ?? 0,
            progress: result.progress,
            leaderboardRank: result.leaderboardRank ?? null,
            solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
            ...(verification.evaluationTrace
              ? { evaluationTrace: verification.evaluationTrace }
              : {}),
          };
          if (idem.compositeKey) {
            idempotency.commit(idem.compositeKey, 422, payload);
            committedIdem = true;
          }
          res.status(422).json(payload);
          return;
        }
        if (result.status === 'invalid_solution') {
          const payload = {
            error: verification.reason || 'Submitted puzzle solution did not pass verification.',
            mistakes: result.mistakes ?? 0,
            attemptsUsed: result.attemptsUsed ?? result.mistakes ?? 0,
            attemptsRemaining: result.attemptsRemaining ?? null,
            maxAttempts: result.maxAttempts ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
            isReplay: Boolean(result.isReplay),
            ...(verification.evaluationTrace
              ? { evaluationTrace: verification.evaluationTrace }
              : {}),
          };
          if (idem.compositeKey) {
            idempotency.commit(idem.compositeKey, 422, payload);
            committedIdem = true;
          }
          res.status(422).json(payload);
          return;
        }

        const payload = {
          progress: result.progress,
          roomScore: result.roomScore,
          pointsAwarded: result.pointsAwarded,
          isReplay: Boolean(result.isReplay),
          outcome: result.outcome ?? 'solved',
          firstAttemptSuccess: Boolean(result.firstAttemptSuccess),
          attemptsUsed: result.attemptsUsed ?? 1,
          attemptsRemaining: result.attemptsRemaining ?? 0,
          maxAttempts: result.maxAttempts ?? MAX_CAMPAIGN_ROOM_ATTEMPTS,
          elapsedSeconds: result.elapsedSeconds,
          hintsUsed: result.hintsUsed,
          mistakes: result.mistakes,
          newlyUnlocked: result.newlyUnlocked,
          leaderboardRank: result.leaderboardRank,
          solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
          ...(verification.evaluationTrace
            ? { evaluationTrace: verification.evaluationTrace }
            : {}),
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  // Authorized solution review endpoint for already-finalized rooms
  app.get(
    '/api/campaign/rooms/:roomId/solution',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign-sol:${uid}`, 60, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many solution requests. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }

      const progress = await store.getUserProgress(uid);
      if (progress?.completedRooms?.[roomId]?.verified !== true) {
        res.status(403).json({ error: 'Solution is locked until this room is finalized.' });
        return;
      }

      res.json({
        roomId,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
      });
    })
  );

  // Server-backed Room 02 MD5 hash lookup (keeps plaintext away from client bundle)
  app.post(
    '/api/campaign/rooms/2/lookup',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(`campaign-r2lookup:${actor.subjectKey}`, 60, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many lookup requests. Please wait a moment.' });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const digest = typeof body.digest === 'string' ? body.digest.trim().toLowerCase() : '';
      let plaintext: string | null = null;
      if (digest === '5f4dcc3b5aa765d61d8327deb882cf99') {
        plaintext = 'password';
      } else if (digest === 'e10adc3949ba59abbe56e057f20f883e') {
        plaintext = '123456';
      }
      res.json({ digest, plaintext });
    })
  );

  // Guest Campaign server verification, progressive hint delivery, forfeit, and proof-gated review (Rooms 1-2 only)
  app.post(
    '/api/campaign/guest/rooms/:roomId/hints',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(`guest-campaign-hint:${actor.subjectKey}`, 60, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many hint requests. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          roomId,
        });
        return;
      }

      const state = getOrCreateGuestCampaignState(resolveGuestCampaignSessionKey(req, roomId));
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawTarget = Number(body.targetHintsRevealed);
      const clampedTarget =
        Number.isInteger(rawTarget) && rawTarget >= 1 && rawTarget <= 3 ? rawTarget : null;
      const currentHints = Math.min(3, Math.max(0, state.hintsRevealed));
      const nextHints =
        clampedTarget !== null
          ? Math.min(3, Math.max(currentHints, clampedTarget))
          : Math.min(3, currentHints + 1);
      state.hintsRevealed = nextHints;

      res.json({
        roomId,
        hintsRevealed: nextHints,
        revealedHints: getCampaignRoomHints(roomId, nextHints),
        locked: false,
      });
    })
  );

  app.post(
    '/api/campaign/guest/rooms/:roomId/forfeit',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(`guest-campaign:${actor.subjectKey}`, 30, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many room actions. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          roomId,
        });
        return;
      }

      const state = getOrCreateGuestCampaignState(resolveGuestCampaignSessionKey(req, roomId));
      const body = (req.body ?? {}) as Record<string, unknown>;
      const isReplay = body.isReplay === true;
      if (!isReplay && !state.finalizedOutcome) {
        state.finalizedOutcome = 'unsuccessful';
        state.roomScore = 0;
      }

      res.json({
        roomId,
        outcome: 'unsuccessful' as CampaignRoomOutcome,
        forfeited: true,
        roomScore: isReplay ? state.roomScore : 0,
        hintsUsed: state.hintsRevealed,
        attemptsUsed: state.attemptsUsed,
        isReplay,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        solutionProof: signGuestCampaignProof(
          roomId,
          state.finalizedOutcome === 'solved' ? 'solved' : 'unsuccessful',
          config
        ),
      });
    })
  );

  app.post(
    '/api/campaign/guest/rooms/:roomId/verify',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(`guest-campaign:${actor.subjectKey}`, 45, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many room verification submissions. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          roomId,
        });
        return;
      }

      const state = getOrCreateGuestCampaignState(resolveGuestCampaignSessionKey(req, roomId));
      const body = (req.body ?? {}) as Record<string, unknown>;
      const isReplay = body.isReplay === true;
      const clientHintsRaw = Number(body.hintsUsed);
      const clientHints = Number.isFinite(clientHintsRaw)
        ? Math.min(3, Math.max(0, Math.floor(clientHintsRaw)))
        : 0;
      const verification = verifyCampaignRoomSolution(roomId, body.solution);

      if (isReplay) {
        if (!verification.valid) {
          res.status(422).json({
            ok: false,
            error: verification.reason || 'Submitted puzzle solution did not pass verification.',
            penaltyApplied: true,
            isReplay: true,
            ...(verification.evaluationTrace
              ? { evaluationTrace: verification.evaluationTrace }
              : {}),
          });
          return;
        }
        const effectiveHints = Math.max(state.hintsRevealed, clientHints);
        res.json({
          ok: true,
          isReplay: true,
          outcome: 'solved' as CampaignRoomOutcome,
          roomScore: state.roomScore || calculateCampaignRoomScore({
            roomId,
            hintsUsed: effectiveHints,
            mistakes: 0,
          }),
          hintsUsed: clientHints,
          mistakes: Math.max(0, Math.floor(Number(body.mistakes) || 0)),
          solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
          solutionProof: signGuestCampaignProof(
            roomId,
            state.finalizedOutcome ?? 'solved',
            config
          ),
          ...(verification.evaluationTrace
            ? { evaluationTrace: verification.evaluationTrace }
            : {}),
        });
        return;
      }

      if (state.finalizedOutcome === 'unsuccessful') {
        res.status(422).json({
          ok: false,
          error:
            verification.reason ||
            'Maximum of 3 evaluated attempts reached. Room finalized as unsuccessful with 0 points.',
          errorCode: 'attempts_exhausted',
          penaltyApplied: false,
          finalized: true,
          outcome: 'unsuccessful' as CampaignRoomOutcome,
          attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          attemptsRemaining: 0,
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          roomScore: 0,
          hintsUsed: state.hintsRevealed,
          solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
          solutionProof: signGuestCampaignProof(roomId, 'unsuccessful', config),
          ...(verification.evaluationTrace
            ? { evaluationTrace: verification.evaluationTrace }
            : {}),
        });
        return;
      }

      if (!verification.valid) {
        const nextAttempts = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS, state.attemptsUsed + 1);
        state.attemptsUsed = nextAttempts;
        if (nextAttempts >= MAX_CAMPAIGN_ROOM_ATTEMPTS) {
          state.finalizedOutcome = 'unsuccessful';
          state.roomScore = 0;
          res.status(422).json({
            ok: false,
            error:
              verification.reason ||
              'Maximum of 3 evaluated attempts reached. Room finalized as unsuccessful with 0 points.',
            errorCode: 'attempts_exhausted',
            penaltyApplied: true,
            finalized: true,
            outcome: 'unsuccessful' as CampaignRoomOutcome,
            attemptsUsed: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            attemptsRemaining: 0,
            maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
            roomScore: 0,
            hintsUsed: state.hintsRevealed,
            solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
            solutionProof: signGuestCampaignProof(roomId, 'unsuccessful', config),
            ...(verification.evaluationTrace
              ? { evaluationTrace: verification.evaluationTrace }
              : {}),
          });
          return;
        }
        res.status(422).json({
          ok: false,
          error: verification.reason || 'Submitted puzzle solution did not pass verification.',
          penaltyApplied: true,
          finalized: false,
          attemptsUsed: nextAttempts,
          attemptsRemaining: MAX_CAMPAIGN_ROOM_ATTEMPTS - nextAttempts,
          maxAttempts: MAX_CAMPAIGN_ROOM_ATTEMPTS,
          isReplay: false,
          ...(verification.evaluationTrace
            ? { evaluationTrace: verification.evaluationTrace }
            : {}),
        });
        return;
      }

      const priorMistakes = Math.min(MAX_CAMPAIGN_ROOM_ATTEMPTS - 1, Math.max(0, state.attemptsUsed));
      const hintsUsed = Math.max(state.hintsRevealed, clientHints);
      const roomScore = calculateCampaignRoomScore({
        roomId,
        hintsUsed,
        mistakes: priorMistakes,
      });
      state.hintsRevealed = hintsUsed;
      state.finalizedOutcome = 'solved';
      state.roomScore = roomScore;

      res.json({
        ok: true,
        isReplay: false,
        outcome: 'solved' as CampaignRoomOutcome,
        roomScore,
        hintsUsed,
        mistakes: priorMistakes,
        evaluatedAttempts: priorMistakes + 1,
        firstAttemptSuccess: priorMistakes === 0,
        finalized: true,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        solutionProof: signGuestCampaignProof(roomId, 'solved', config),
        ...(verification.evaluationTrace
          ? { evaluationTrace: verification.evaluationTrace }
          : {}),
      });
    })
  );

  app.post(
    '/api/campaign/guest/rooms/:roomId/solution',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(`guest-campaign-sol:${actor.subjectKey}`, 60, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many solution requests. Please wait a moment.' });
        return;
      }

      const roomId = Number(req.params.roomId);
      if (!Number.isInteger(roomId) || !CAMPAIGN_ROOM_SPECS[roomId]) {
        res.status(400).json({ error: 'Invalid campaign room ID.' });
        return;
      }
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          roomId,
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const state = guestCampaignStates.get(resolveGuestCampaignSessionKey(req, roomId));
      const proofCheck = verifyGuestCampaignProof(body.solutionProof, roomId, config);
      if (!proofCheck.valid && !state?.finalizedOutcome) {
        res.status(403).json({ error: 'Solution is locked until this room is finalized.' });
        return;
      }

      res.json({
        roomId,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
      });
    })
  );

  app.post(
    '/api/campaign/intel/:intelId/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const intelId = sanitizeText(req.params.intelId, 32);
      if (!VALID_INTEL_IDS.has(intelId)) {
        res.status(400).json({ error: 'Invalid threat intelligence ID.' });
        return;
      }
      const progress = await store.markIntelRead(uid, intelId);
      res.json({ progress });
    })
  );

  // Verified Global Leaderboard (read public, write/withdraw authenticated & server-computed only)
  app.get(
    '/api/leaderboard',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const entries = await store.getLeaderboard(100);
      if (req.authUser?.uid) {
        const [rankInfo, userProgress] = await Promise.all([
          store.getLeaderboardRank(req.authUser.uid),
          store.getUserProgress(req.authUser.uid),
        ]);
        res.json({
          entries,
          userRank: rankInfo.rank,
          totalRankedPlayers: rankInfo.totalRankedPlayers,
          userWithdrawn: Boolean(userProgress?.leaderboardHidden),
          hasCallsign: Boolean(userProgress?.callsign && isValidCallsign(userProgress.callsign)),
        });
        return;
      }
      res.json({ entries });
    })
  );

  app.post(
    '/api/leaderboard',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const requestedTargetUid =
        typeof body.uid === 'string'
          ? body.uid.trim()
          : typeof body.targetUid === 'string'
            ? body.targetUid.trim()
            : typeof body.userId === 'string'
              ? body.userId.trim()
              : '';
      if (requestedTargetUid && requestedTargetUid !== uid) {
        res.status(403).json({ error: 'You cannot modify another user’s leaderboard entry.' });
        return;
      }

      const rl = await store.consumeRateLimit(
        `leaderboard:${uid}`,
        config.rateLimitLeaderboardPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many leaderboard updates. Please wait a moment.' });
        return;
      }

      const hasCallsignField = body.callsign !== undefined && body.callsign !== null;
      const rawCallsign = typeof body.callsign === 'string' ? body.callsign.trim() : '';
      if (hasCallsignField && !isValidCallsign(rawCallsign)) {
        res.status(400).json({
          error: 'Callsign must be 2–24 characters using letters, numbers, spaces, "_", ".", or "-".',
        });
        return;
      }

      // Never trust score/rooms/achievements/playerId/uid from client payload.
      const result = await store.updateCallsignAndPublish(
        uid,
        hasCallsignField ? rawCallsign : undefined
      );
      if (result.invalidCallsign) {
        res.status(400).json({
          error: 'Callsign must be 2–24 characters using letters, numbers, spaces, "_", ".", or "-".',
        });
        return;
      }
      res.json({
        entries: result.entries,
        rank: result.rank,
        totalRankedPlayers: result.totalRankedPlayers,
        progress: result.progress,
      });
    })
  );

  const handleWithdrawLeaderboard = asyncHandler(async (req, res) => {
    const uid = req.authUser!.uid;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const paramTargetUid = typeof req.params.targetUid === 'string' ? req.params.targetUid.trim() : '';
    const queryTargetUid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const bodyTargetUid =
      typeof body.uid === 'string'
        ? body.uid.trim()
        : typeof body.targetUid === 'string'
          ? body.targetUid.trim()
          : typeof body.userId === 'string'
            ? body.userId.trim()
            : '';

    if (
      (paramTargetUid && paramTargetUid !== uid) ||
      (queryTargetUid && queryTargetUid !== uid) ||
      (bodyTargetUid && bodyTargetUid !== uid)
    ) {
      res.status(403).json({ error: 'You are not authorized to remove another user’s leaderboard score.' });
      return;
    }

    const rl = await store.consumeRateLimit(
      `leaderboard:${uid}`,
      config.rateLimitLeaderboardPerMin,
      60_000
    );
    if (!rl.allowed) {
      metrics.rateLimitBlocked += 1;
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many leaderboard updates. Please wait a moment.' });
      return;
    }

    const result = await store.withdrawFromLeaderboard(uid);
    res.json(result);
  });

  app.delete('/api/leaderboard', requireAuth, handleWithdrawLeaderboard);
  app.delete('/api/leaderboard/:targetUid', requireAuth, handleWithdrawLeaderboard);

  // Dynamic Challenge Mode: Query validated challenge pool availability for actor
  app.get(
    '/api/dynamic-challenges/pool-availability',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rawDifficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim() : '';
      let typedDifficulty: ChallengeDifficulty | undefined;
      if (rawDifficulty) {
        if (!VALID_DIFFICULTIES.includes(rawDifficulty as ChallengeDifficulty)) {
          res.status(400).json({ error: 'Invalid difficulty. Must be Easy, Medium, Hard, or Expert.' });
          return;
        }
        typedDifficulty = rawDifficulty as ChallengeDifficulty;
      }

      let validatedDomain: string | undefined;
      if (typeof req.query.domain === 'string' && req.query.domain.trim()) {
        try {
          validatedDomain = validateRequestedDomain(req.query.domain);
        } catch (err) {
          const upstream = getUpstreamErrorDetails(err);
          res.status(upstream.status).json({ error: upstream.message });
          return;
        }
      }

      const [pool, completedKeys, encounteredKeys, encounteredSignatures] = await Promise.all([
        store.getValidatedPoolScenarios(),
        store.getCompletedScenarioKeys(actor.subjectKey),
        store.getEncounteredScenarioKeys(actor.subjectKey),
        store.getEncounterScenarioSignatures(actor.subjectKey),
      ]);

      const summary = summarizePoolByDifficultyAndDomain({
        pool,
        difficulty: typedDifficulty,
        domain: validatedDomain,
        completedKeys,
        encounteredKeys,
        encounteredSignatures,
      });

      res.json({
        ...summary,
        instantServeEnabled: config.validatedPoolInstantServe,
      });
    })
  );

  const handleDynamicChallengeGenerate = async (
    req: Request,
    res: Response,
    options: { stream: boolean }
  ): Promise<void> => {
    const routeStartMs = Date.now();
    const actor = resolveActor(req);

    if (!actor.uid || !canGenerateDynamicChallenge({ isAuthenticated: Boolean(actor.uid) })) {
      res.status(401).json({
        error: SIGN_UP_TO_UNLOCK_LABEL,
        errorCode: 'auth_required',
        retryable: false,
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const difficulty = body.difficulty;
    if (
      typeof difficulty !== 'string' ||
      !VALID_DIFFICULTIES.includes(difficulty as ChallengeDifficulty)
    ) {
      res.status(400).json({ error: 'Invalid difficulty. Must be Easy, Medium, Hard, or Expert.' });
      return;
    }
    const typedDifficulty = difficulty as ChallengeDifficulty;
    const requestedFallbackPool = body.useFallbackPool === true;
    const preferValidatedPool = body.preferValidatedPool === true;
    const forceFresh = body.forceFresh === true;

    let validatedDomain: string | undefined;
    try {
      validatedDomain = validateRequestedDomain(body.domain);
    } catch (err) {
      const upstream = getUpstreamErrorDetails(err);
      res.status(upstream.status).json({ error: upstream.message });
      return;
    }

    const rawClientSignatures = Array.isArray(body.encounteredSignatures)
      ? body.encounteredSignatures.slice(0, MAX_ENCOUNTER_HISTORY_ENTRIES)
      : [];
    const clientEncounteredSignatures: EncounterScenarioSignature[] = rawClientSignatures
      .map((item) => sanitizeEncounterSignature(item))
      .filter((item): item is EncounterScenarioSignature => Boolean(item));

    const sendReplayPayload = (payload: unknown) => {
      res.setHeader('X-Idempotent-Replay', 'true');
      if (options.stream) {
        res.status(200);
        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        res.write(`event: complete\ndata: ${JSON.stringify(payload)}\n\n`);
        if (!res.writableEnded) res.end();
      } else {
        res.json(payload);
      }
    };

    const rawIdemKey = extractIdempotencyKey(req);
    let genIdemCompositeKey: string | null = null;
    let genIdemCommitted = false;
    if (rawIdemKey) {
      const begun = idempotency.begin(`dynamic-gen:${actor.subjectKey}`, rawIdemKey);
      if (begun.status === 'completed') {
        sendReplayPayload(begun.response.body);
        return;
      }
      if (begun.status === 'in_flight') {
        const settled = await Promise.race([
          begun.promise,
          new Promise<'wait_timeout'>((resolve) =>
            setTimeout(() => resolve('wait_timeout'), 30_000)
          ),
        ]);
        if (settled && settled !== 'wait_timeout') {
          sendReplayPayload(settled.body);
          return;
        }
        res.status(409).json({
          error: 'A challenge is already being generated. Please wait.',
          errorCode: 'generation_in_progress',
          retryable: true,
        });
        return;
      }
      genIdemCompositeKey = begun.compositeKey;
    }

    // Prevent duplicate concurrent generation requests per actor (e.g., repeated rapid button clicks),
    // while allowing an immediate replacement request if a prior stream was cancelled/closed.
    const existingInFlight = inFlightGenerations.get(actor.subjectKey);
    if (existingInFlight && !existingInFlight.aborted) {
      if (genIdemCompositeKey) {
        idempotency.release(genIdemCompositeKey);
      }
      res.status(409).json({
        error: 'A challenge is already being generated. Please wait.',
        errorCode: 'generation_in_progress',
        retryable: false,
      });
      return;
    }
    const genLockEntry = { requestId: req.requestId || crypto.randomUUID(), aborted: false };
    inFlightGenerations.set(actor.subjectKey, genLockEntry);

    let sseOpened = false;
    let sseHeartbeatTimer: ReturnType<typeof setInterval> | null = null;
    const clearSseHeartbeat = () => {
      if (sseHeartbeatTimer) {
        clearInterval(sseHeartbeatTimer);
        sseHeartbeatTimer = null;
      }
    };

    const clientAbort = new AbortController();
    const onResponseClose = () => {
      if (!res.writableEnded) {
        clearSseHeartbeat();
        genLockEntry.aborted = true;
        if (inFlightGenerations.get(actor.subjectKey)?.requestId === genLockEntry.requestId) {
          inFlightGenerations.delete(actor.subjectKey);
        }
        clientAbort.abort();
      }
    };
    if (options.stream) {
      res.on('close', onResponseClose);
    }

    const openSseStream = () => {
      if (!options.stream || sseOpened || res.writableEnded) return;
      sseOpened = true;
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      sseHeartbeatTimer = setInterval(() => {
        if (!sseOpened || res.writableEnded || clientAbort.signal.aborted) {
          clearSseHeartbeat();
          return;
        }
        try {
          res.write(': keepalive\n\n');
        } catch {
          clearSseHeartbeat();
        }
      }, 10_000);
      sseHeartbeatTimer.unref?.();
    };

    const sendSseEvent = (event: string, payload: unknown) => {
      if (!options.stream || res.writableEnded) return;
      if (!sseOpened) openSseStream();
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const emitProgress = (event: GenerationProgressEvent) => {
      if (!options.stream || clientAbort.signal.aborted) return;
      sendSseEvent('progress', event);
    };

    const sendJsonOrSseComplete = (payload: unknown) => {
      clearSseHeartbeat();
      if (genIdemCompositeKey && !genIdemCommitted) {
        idempotency.commit(genIdemCompositeKey, 200, payload);
        genIdemCommitted = true;
      }
      if (options.stream) {
        sendSseEvent('complete', payload);
        if (!res.writableEnded) res.end();
      } else if (!res.writableEnded) {
        res.json(payload);
      }
    };

    const sendJsonOrSseError = (status: number, payload: Record<string, unknown>) => {
      clearSseHeartbeat();
      if (options.stream && sseOpened) {
        sendSseEvent('error', { status, ...payload });
        if (!res.writableEnded) res.end();
      } else if (!res.writableEnded) {
        res.status(status).json(payload);
      }
    };

    let quota: {
      dailyUsed: number;
      dailyLimit: number;
      monthlyUsed: number;
      monthlyLimit: number;
    } | null = null;
    let quotaReservationId: string | null = null;
    let quotaCommitted = false;
    let countQuotaReleaseAsFailure = false;
    let currentLifecycleStage = 'preflight';

    const claimedPoolKeys = new Set<string>();
    const claimPoolScenarioForActor = (scenario: {
      id: string;
      difficulty: ChallengeDifficulty;
      title: string;
    }) => {
      let actorClaims = inFlightPoolClaimsByActor.get(actor.subjectKey);
      if (!actorClaims) {
        actorClaims = new Set<string>();
        inFlightPoolClaimsByActor.set(actor.subjectKey, actorClaims);
      }
      const idKey = scenario.id.trim().toLowerCase();
      const titleKey = normalizeScenarioKey(scenario.difficulty, scenario.title);
      if (idKey) {
        actorClaims.add(idKey);
        claimedPoolKeys.add(idKey);
      }
      if (titleKey) {
        actorClaims.add(titleKey);
        claimedPoolKeys.add(titleKey);
      }
    };
    const releaseClaimedPoolScenarios = () => {
      if (claimedPoolKeys.size === 0) return;
      const actorClaims = inFlightPoolClaimsByActor.get(actor.subjectKey);
      if (actorClaims) {
        for (const key of claimedPoolKeys) {
          actorClaims.delete(key);
        }
        if (actorClaims.size === 0) {
          inFlightPoolClaimsByActor.delete(actor.subjectKey);
        }
      }
      claimedPoolKeys.clear();
    };

    try {
      // Rate limit per account (or hashed IP for guest)
      const rl = await store.consumeRateLimit(
        `gen:${actor.subjectKey}`,
        config.rateLimitGenPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({
          error: `Rate limit exceeded. Wait ${rl.retryAfterSeconds}s before generating another challenge.`,
          errorCode: 'app_quota',
          retryable: true,
        });
        return;
      }

      // Check tier entitlement & reserve daily/monthly usage quota before invoking Gemini.
      // Quota is ONLY committed once a validated, playable challenge session is persisted.
      const entRecord = actor.uid ? await store.getEntitlement(actor.uid) : null;
      const entitlement = resolveEffectiveEntitlement(
        actor.uid,
        entRecord,
        config,
        req.authUser ?? null
      );
      if (!entitlement.canGenerateDynamic) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          retryable: false,
        });
        return;
      }
      if (!entitlement.allowedDifficulties.includes(typedDifficulty)) {
        res.status(403).json({
          error: `${typedDifficulty} dynamic challenges require signing in. Guests can play Easy and Medium challenges.`,
          errorCode: 'auth_error',
          retryable: false,
        });
        return;
      }

      if (!entitlement.unlimitedQuota) {
        const dailyLimit = entitlement.dailyLimit ?? config.quotaFreeDaily;
        const monthlyLimit = entitlement.monthlyLimit ?? config.quotaFreeMonthly;
        const quotaResult = await store.reserveGenerationQuota(
          actor.subjectKey,
          dailyLimit,
          monthlyLimit,
          {
            maxDailyFailed: config.maxDailyFailedGenerations,
            leaseTtlMs: Math.max(90_000, config.generationDeadlineMs + 45_000),
          }
        );
        if (!quotaResult.allowed) {
          const resetWindows = getQuotaResetWindows();
          const scope = quotaResult.quotaScope ?? 'daily';
          const baseReason =
            scope === 'monthly'
              ? `Monthly challenge limit reached (${quotaResult.monthlyLimit}/month).`
              : scope === 'failed_cap'
                ? quotaResult.reason ?? 'Too many failed challenge generations today. Please try again tomorrow.'
                : `Daily challenge limit reached (${quotaResult.dailyLimit}/day).`;
          res.status(429).json({
            error: actor.uid
              ? baseReason
              : `${baseReason} Sign in for a higher daily and monthly quota.`,
            errorCode: 'app_quota',
            quotaScope: scope,
            dailyResetAt: resetWindows.dailyResetAt,
            monthlyResetAt: resetWindows.monthlyResetAt,
            retryable: false,
          });
          return;
        }
        quota = {
          dailyUsed: quotaResult.dailyUsed,
          dailyLimit: quotaResult.dailyLimit,
          monthlyUsed: quotaResult.monthlyUsed,
          monthlyLimit: quotaResult.monthlyLimit,
        };
        quotaReservationId = quotaResult.reservationId ?? null;
      }

      if (options.stream) {
        openSseStream();
      }

      const buildAndSendSession = async (
        scenarioData: GeneratedScenarioData,
        opts: { servedFromFallbackPool: boolean; servedFromValidatedPool: boolean }
      ) => {
        currentLifecycleStage = 'saving_challenge';
        emitProgress({
          stage: 'saving_challenge',
          label: 'Saving validated challenge',
          detail: 'Persisting your validated investigation session and library entry.',
          elapsedMs: Math.max(0, Date.now() - routeStartMs),
        });

        const storageStartMs = Date.now();
        const sessionId = crypto.randomUUID();
        const challengeId = actor.uid ? crypto.randomUUID() : undefined;
        const now = Date.now();
        const generatedAtIso = new Date(now).toISOString();
        const expiresAt = now + config.dynamicSessionTtlMs;
        const maxScore = DIFFICULTY_MAX_SCORE[typedDifficulty];

        const session: DynamicChallengeSession = {
          sessionId,
          ...(challengeId ? { challengeId } : {}),
          runMode: 'primary',
          isReplay: false,
          generatedAt: generatedAtIso,
          version: 1,
          ...(scenarioData.incidentId ? { incidentId: scenarioData.incidentId } : {}),
          ...(scenarioData.environment ? { environment: scenarioData.environment } : {}),
          ...(scenarioData.severity ? { severity: scenarioData.severity } : {}),
          ownerType: actor.ownerType,
          ownerId: actor.ownerId,
          createdAt: now,
          expiresAt,
          difficulty: typedDifficulty,
          domain: scenarioData.domain,
          title: scenarioData.title,
          briefing: scenarioData.briefing,
          objective: scenarioData.objective,
          evidence: scenarioData.evidence,
          topology: scenarioData.topology ?? null,
          ...(scenarioData.investigationFields?.length
            ? { investigationFields: scenarioData.investigationFields }
            : {}),
          ...(scenarioData.gradingRules?.length
            ? { gradingRules: scenarioData.gradingRules }
            : {}),
          ...(Array.isArray(scenarioData.recommendedReportSections)
            ? { recommendedReportSections: scenarioData.recommendedReportSections }
            : {}),
          hints: scenarioData.hints,
          hintsRevealed: 0,
          expectedAnswer: scenarioData.expectedAnswer,
          ...(scenarioData.acceptableAlternativeAnswers?.length
            ? { acceptableAlternativeAnswers: scenarioData.acceptableAlternativeAnswers }
            : {}),
          evaluationCriteria: scenarioData.evaluationCriteria,
          ...(scenarioData.rubric ? { rubric: scenarioData.rubric } : {}),
          explanation: scenarioData.explanation,
          ...(scenarioData.incidentSummary ? { incidentSummary: scenarioData.incidentSummary } : {}),
          ...(scenarioData.rootCause ? { rootCause: scenarioData.rootCause } : {}),
          ...(scenarioData.supportingEvidence?.length
            ? { supportingEvidence: scenarioData.supportingEvidence }
            : {}),
          stepByStepExplanation: scenarioData.stepByStepExplanation,
          ...(scenarioData.containmentSteps?.length
            ? { containmentSteps: scenarioData.containmentSteps }
            : {}),
          ...(scenarioData.remediationSteps?.length
            ? { remediationSteps: scenarioData.remediationSteps }
            : {}),
          ...(scenarioData.recoverySteps !== undefined
            ? { recoverySteps: scenarioData.recoverySteps }
            : {}),
          ...(scenarioData.verificationSteps?.length
            ? { verificationSteps: scenarioData.verificationSteps }
            : {}),
          ...(scenarioData.keyTakeaways?.length
            ? { keyTakeaways: scenarioData.keyTakeaways }
            : {}),
          keyEvidenceSupportingSolution: scenarioData.keyEvidenceSupportingSolution,
          cybersecurityConcepts: scenarioData.cybersecurityConcepts,
          defensiveRecommendations: scenarioData.defensiveRecommendations,
          ...(scenarioData.canonicalScenario
            ? { canonicalScenario: scenarioData.canonicalScenario }
            : {}),
          ...(scenarioData.qualityAssurance
            ? { qualityAssurance: scenarioData.qualityAssurance }
            : {}),
          maxScore,
          attemptsUsed: 0,
          maxAttempts: config.maxDynamicAttempts,
          bestPointsAwarded: 0,
          gaveUp: false,
          servedFromFallbackPool: opts.servedFromFallbackPool,
          servedFromValidatedPool: opts.servedFromValidatedPool,
          status: 'active',
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          retryCount: 0,
          cachedEvaluation: null,
        };

        let savedToLibrary = false;
        let libraryFull = false;
        let saveError = false;
        let libraryCount: number | undefined;
        let libraryLimit: number | undefined;
        let sealedScenarioToken: string | null = null;

        const saveLibraryTask = async () => {
          if (!actor.uid || !challengeId) return;
          const savedScenario: SavedScenarioRecord = {
            challengeId,
            incidentId: scenarioData.incidentId ?? `INC-${challengeId.slice(0, 8).toUpperCase()}`,
            ownerUid: actor.uid,
            version: 1,
            generatedAt: generatedAtIso,
            source: opts.servedFromFallbackPool ? 'offline_practice' : 'live_generated',
            title: scenarioData.title,
            domain: scenarioData.domain,
            difficulty: typedDifficulty,
            severity: scenarioData.severity ?? 'High',
            environment: scenarioData.environment ?? 'Enterprise Production Network',
            briefing: scenarioData.briefing,
            objective: scenarioData.objective,
            evidence: scenarioData.evidence,
            topology: scenarioData.topology ?? null,
            ...(scenarioData.investigationFields?.length
              ? { investigationFields: scenarioData.investigationFields }
              : {}),
            ...(scenarioData.gradingRules?.length
              ? { gradingRules: scenarioData.gradingRules }
              : {}),
            ...(Array.isArray(scenarioData.recommendedReportSections)
              ? { recommendedReportSections: scenarioData.recommendedReportSections }
              : {}),
            maxScore,
            hints: scenarioData.hints,
            expectedAnswer: scenarioData.expectedAnswer,
            ...(scenarioData.acceptableAlternativeAnswers?.length
              ? { acceptableAlternativeAnswers: scenarioData.acceptableAlternativeAnswers }
              : {}),
            evaluationCriteria: scenarioData.evaluationCriteria,
            ...(scenarioData.rubric ? { rubric: scenarioData.rubric } : {}),
            explanation: scenarioData.explanation,
            ...(scenarioData.incidentSummary ? { incidentSummary: scenarioData.incidentSummary } : {}),
            ...(scenarioData.rootCause ? { rootCause: scenarioData.rootCause } : {}),
            ...(scenarioData.supportingEvidence?.length
              ? { supportingEvidence: scenarioData.supportingEvidence }
              : {}),
            stepByStepExplanation: scenarioData.stepByStepExplanation,
            ...(scenarioData.containmentSteps?.length
              ? { containmentSteps: scenarioData.containmentSteps }
              : {}),
            ...(scenarioData.remediationSteps?.length
              ? { remediationSteps: scenarioData.remediationSteps }
              : {}),
            ...(scenarioData.recoverySteps !== undefined
              ? { recoverySteps: scenarioData.recoverySteps }
              : {}),
            ...(scenarioData.verificationSteps?.length
              ? { verificationSteps: scenarioData.verificationSteps }
              : {}),
            ...(scenarioData.keyTakeaways?.length
              ? { keyTakeaways: scenarioData.keyTakeaways }
              : {}),
            keyEvidenceSupportingSolution: scenarioData.keyEvidenceSupportingSolution,
            cybersecurityConcepts: scenarioData.cybersecurityConcepts,
            defensiveRecommendations: scenarioData.defensiveRecommendations,
            ...(scenarioData.canonicalScenario
              ? { canonicalScenario: scenarioData.canonicalScenario }
              : {}),
            ...(scenarioData.qualityAssurance
              ? { qualityAssurance: scenarioData.qualityAssurance }
              : {}),
          };

          try {
            sealedScenarioToken = sealScenarioRecord(savedScenario, config);
          } catch (sealErr) {
            logger.warn('dynamic_scenario_seal_failed', {
              requestId: req.requestId,
              uid: actor.uid,
              challengeId,
              reason: sealErr instanceof Error ? sealErr.message : 'Unknown error',
            });
          }

          try {
            const saveResult = await store.saveGeneratedChallengeToLibrary({
              uid: actor.uid,
              scenario: savedScenario,
              maxAttempts: config.maxDynamicAttempts,
              maxSavedPerUser: config.maxSavedChallengesPerUser,
              initialSessionId: session.sessionId,
            });
            savedToLibrary = saveResult.saved;
            libraryFull = Boolean(saveResult.libraryFull);
            libraryCount = saveResult.count;
            libraryLimit = saveResult.limit;
          } catch (saveErr) {
            saveError = true;
            logger.warn('dynamic_library_save_failed', {
              requestId: req.requestId,
              uid: actor.uid,
              challengeId,
              reason: saveErr instanceof Error ? saveErr.message : 'Unknown persistence error',
            });
          }
        };

        // Parallelize independent persistence writes (session + encountered history + saved library)
        await Promise.all([
          store.createDynamicSession(session),
          store
            .markScenarioEncountered(actor.subjectKey, typedDifficulty, scenarioData.title)
            .catch(() => {}),
          saveLibraryTask(),
        ]);

        // Commit user quota reservation ONLY after createDynamicSession succeeded
        if (quotaReservationId && !quotaCommitted) {
          try {
            const committed = await store.commitGenerationQuota(
              actor.subjectKey,
              quotaReservationId
            );
            quotaCommitted = true;
            if (quota) {
              quota = {
                dailyUsed: committed.dailyUsed,
                dailyLimit: quota.dailyLimit,
                monthlyUsed: committed.monthlyUsed,
                monthlyLimit: quota.monthlyLimit,
              };
            }
          } catch (commitErr) {
            metrics.recordQuotaReconciliationFailure('personal');
            throw commitErr;
          }
        }

        const storagePersistMs = Math.max(0, Date.now() - storageStartMs);
        logger.info('dynamic_generate_storage_persisted', {
          requestId: req.requestId,
          sessionId,
          challengeId: challengeId ?? null,
          difficulty: typedDifficulty,
          domain: scenarioData.domain,
          storagePersistMs,
          totalRouteMs: Math.max(0, Date.now() - routeStartMs),
          servedFromFallbackPool: opts.servedFromFallbackPool,
          servedFromValidatedPool: opts.servedFromValidatedPool,
          quotaStatus: quotaReservationId ? 'committed' : 'unlimited',
          savedToLibrary,
          libraryFull,
          librarySaveStatus: savedToLibrary
            ? 'saved'
            : libraryFull
              ? 'library_full'
              : saveError
                ? 'degraded'
                : 'skipped',
          sealedTokenIssued: Boolean(sealedScenarioToken),
        });

        // NEVER return expectedAnswer, evaluationCriteria, rubric, explanation, solution breakdowns, or unrevealed hints.
        sendJsonOrSseComplete(
          buildPublicChallengePayload(session, {
            quotaRemainingDaily:
              entitlement.unlimitedQuota || !quota
                ? null
                : Math.max(0, quota.dailyLimit - quota.dailyUsed),
            quotaRemainingMonthly:
              entitlement.unlimitedQuota || !quota
                ? null
                : Math.max(0, quota.monthlyLimit - quota.monthlyUsed),
            unlimitedQuota: entitlement.unlimitedQuota,
            savedToLibrary,
            libraryFull,
            saveError,
            libraryCount,
            libraryLimit,
            sealedScenario: sealedScenarioToken,
          })
        );
      };

      // Sync client-persisted encounter signatures (cross-device / cross-deployment UID history or guest ledger)
      // before evaluating pool eligibility and AI uniqueness.
      currentLifecycleStage = 'loading_pool_and_history';
      if (clientEncounteredSignatures.length > 0) {
        await store
          .recordEncounterScenarioSignatures(actor.subjectKey, clientEncounteredSignatures)
          .catch(() => []);
      }

      // Parallelize independent pre-generation reads
      const [avoidTitles, poolScenarios, completedKeys, encounteredKeys, encounteredSignatures] =
        await Promise.all([
          store.getRecentSessionTitles(6),
          config.fallbackChallengePoolEnabled || config.validatedPoolInstantServe
            ? store.getValidatedPoolScenarios(typedDifficulty)
            : Promise.resolve([]),
          store.getCompletedScenarioKeys(actor.subjectKey),
          store.getEncounteredScenarioKeys(actor.subjectKey),
          store.getEncounterScenarioSignatures(actor.subjectKey),
        ]);

      // Combine recent session titles with this actor's previously encountered/completed titles
      // so live Gemini generation avoids repeating previously seen scenarios.
      const seenKeySet = new Set(
        [...completedKeys, ...encounteredKeys].map((k) => k.toLowerCase())
      );
      const encounteredTitleKeySet = new Set(
        encounteredSignatures
          .map((sig) => sig.titleKey.trim().toLowerCase())
          .filter(Boolean)
      );
      const requestedDomainLower = validatedDomain?.trim().toLowerCase() || '';
      const domainMatchedSignatures = [...encounteredSignatures]
        .filter(
          (sig) =>
            !requestedDomainLower || sig.domain.trim().toLowerCase() === requestedDomainLower
        )
        .sort((a, b) => (b.seenAt || '').localeCompare(a.seenAt || ''));

      const domainMatchedPoolTitles = poolScenarios
        .filter(
          (item) =>
            (!requestedDomainLower || item.domain.trim().toLowerCase() === requestedDomainLower) &&
            (seenKeySet.has(normalizeScenarioKey(item.difficulty, item.title)) ||
              encounteredTitleKeySet.has(
                item.title
                  .toLowerCase()
                  .replace(/[^a-z0-9]+/g, ' ')
                  .trim()
              ))
        )
        .map((item) => item.title);

      const otherSeenPoolTitles = poolScenarios
        .filter(
          (item) =>
            seenKeySet.has(normalizeScenarioKey(item.difficulty, item.title)) ||
            encounteredTitleKeySet.has(
              item.title
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, ' ')
                .trim()
            )
        )
        .map((item) => item.title);

      const effectiveAvoidTitles = Array.from(
        new Set([
          ...domainMatchedPoolTitles,
          ...domainMatchedSignatures
            .map((sig) => sig.titleKey)
            .filter((t) => t.length >= 4),
          ...avoidTitles,
          ...otherSeenPoolTitles,
        ])
      ).slice(0, 24);
      const relevantAvoidSummaries = [...encounteredSignatures]
        .filter((sig) => Boolean(sig.summary && sig.summary.trim()))
        .sort((a, b) => {
          const aDomainMatch =
            requestedDomainLower && a.domain.trim().toLowerCase() === requestedDomainLower ? 1 : 0;
          const bDomainMatch =
            requestedDomainLower && b.domain.trim().toLowerCase() === requestedDomainLower ? 1 : 0;
          if (aDomainMatch !== bDomainMatch) return bDomainMatch - aDomainMatch;
          const aDiffMatch = a.difficulty === typedDifficulty ? 1 : 0;
          const bDiffMatch = b.difficulty === typedDifficulty ? 1 : 0;
          if (aDiffMatch !== bDiffMatch) return bDiffMatch - aDiffMatch;
          return (b.seenAt || '').localeCompare(a.seenAt || '');
        })
        .slice(0, 12)
        .map((sig) => sig.summary);

      // Strictly enforce selected difficulty, selected topic/domain, and unseen-only eligibility.
      // Never silently switch difficulty/topic, and never return a previously encountered or completed scenario.
      const selectFallbackFromLoaded = () => {
        if (!config.fallbackChallengePoolEnabled) return null;
        return selectBestFallbackScenario({
          pool: poolScenarios,
          difficulty: typedDifficulty,
          domain: validatedDomain,
          completedKeys,
          encounteredKeys,
          encounteredSignatures,
          excludeTitles: avoidTitles,
          excludeScenarioIds: inFlightPoolClaimsByActor.get(actor.subjectKey),
          requireExactDomain: Boolean(validatedDomain),
          requireUnseen: true,
        });
      };

      const tryServeAutoFallback = async (meta: {
        category: string;
        reason: string;
        providerCode?: string | number | null;
        providerStatus?: string | null;
        quotaId?: string | null;
        quotaMetric?: string | null;
        quotaModel?: string | null;
        quotaLimit?: string | number | null;
        retryAfterSeconds?: number | null;
      }): Promise<boolean> => {
        if (forceFresh || !config.fallbackChallengePoolEnabled) {
          return false;
        }
        const fallbackScenario = selectFallbackFromLoaded();
        if (!fallbackScenario) {
          return false;
        }
        claimPoolScenarioForActor(fallbackScenario);
        logger.warn('dynamic_generate_fallback_served', {
          requestId: req.requestId,
          actorType: actor.ownerType,
          difficulty: typedDifficulty,
          requestedDomain: validatedDomain ?? 'Any Domain',
          trigger: 'auto_fallback',
          category: meta.category,
          providerCode: meta.providerCode ?? null,
          providerStatus: meta.providerStatus ?? null,
          quotaId: meta.quotaId ?? null,
          quotaMetric: meta.quotaMetric ?? null,
          quotaModel: meta.quotaModel ?? null,
          quotaLimit: meta.quotaLimit ?? null,
          retryAfterSeconds: meta.retryAfterSeconds ?? null,
          fallbackScenarioId: fallbackScenario.id,
          fallbackScenarioSource: fallbackScenario.source,
          reason: meta.reason,
        });
        await buildAndSendSession(poolScenarioToGeneratedData(fallbackScenario), {
          servedFromFallbackPool: true,
          servedFromValidatedPool: false,
        });
        return true;
      };

      // Explicit fallback challenge pool request (legacy API compatibility)
      if (requestedFallbackPool) {
        currentLifecycleStage = 'checking_pool';
        const fallbackScenario = selectFallbackFromLoaded();
        if (!fallbackScenario) {
          logger.warn('dynamic_generate_pool_exhausted', {
            requestId: req.requestId,
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            quotaStatus: quotaReservationId ? 'released' : 'unlimited',
          });
          sendJsonOrSseError(503, {
            error: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
            errorCode: 'no_new_challenges_available',
            detailCode: 'pool_exhausted',
            retryable: true,
            fallbackAvailable: false,
          });
          return;
        }
        claimPoolScenarioForActor(fallbackScenario);
        logger.info('dynamic_generate_fallback_served', {
          requestId: req.requestId,
          actorType: actor.ownerType,
          difficulty: typedDifficulty,
          requestedDomain: validatedDomain ?? 'Any Domain',
          trigger: 'explicit_request',
          fallbackScenarioId: fallbackScenario.id,
          fallbackScenarioSource: fallbackScenario.source,
        });
        await buildAndSendSession(poolScenarioToGeneratedData(fallbackScenario), {
          servedFromFallbackPool: true,
          servedFromValidatedPool: false,
        });
        return;
      }

      // Step 1 & 2: Search for an unseen, validated scenario matching selected topic & difficulty and launch immediately.
      // - When forceFresh === true, bypass pool lookup and invoke Gemini directly.
      // - When preferValidatedPool === true (unified UI default), search all validated Dynamic Mode pool sources.
      // - When preferValidatedPool is omitted (legacy API callers), only check pregenerated pool scenarios.
      if (!forceFresh && config.validatedPoolInstantServe && poolScenarios.length > 0) {
        currentLifecycleStage = 'checking_pool';
        emitProgress({
          stage: 'checking_pool',
          label: 'Finding a matching challenge',
          detail: 'Checking for an unseen challenge for your selection.',
          elapsedMs: Math.max(0, Date.now() - routeStartMs),
        });
        const instantMatch = selectBestFallbackScenario({
          pool: poolScenarios,
          difficulty: typedDifficulty,
          domain: validatedDomain,
          completedKeys,
          encounteredKeys,
          encounteredSignatures,
          excludeTitles: avoidTitles,
          excludeScenarioIds: inFlightPoolClaimsByActor.get(actor.subjectKey),
          requireExactDomain: Boolean(validatedDomain),
          requireUnseen: true,
          allowedSources: preferValidatedPool
            ? ['pregenerated', 'live_validated', 'seed']
            : ['pregenerated'],
        });

        if (instantMatch) {
          claimPoolScenarioForActor(instantMatch);
          const poolLatencyMs = Math.max(0, Date.now() - routeStartMs);
          metrics.recordGenerationProfile({
            difficulty: typedDifficulty,
            totalDurationMs: poolLatencyMs,
            apiCalls: 0,
            totalTokens: 0,
            correctionRoundsUsed: 0,
            redesignAttempts: 0,
            qualityGateRejected: false,
            deadlineExceeded: false,
            servedFromPool: true,
            passed: true,
            stageDurationsMs: {},
          });
          logger.info('dynamic_generate_validated_pool_served', {
            requestId: req.requestId,
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            scenarioId: instantMatch.id,
            scenarioSource: instantMatch.source,
            latencyMs: poolLatencyMs,
          });
          await buildAndSendSession(poolScenarioToGeneratedData(instantMatch), {
            servedFromFallbackPool: false,
            servedFromValidatedPool: true,
          });
          return;
        }
      }

      let manualReservation: { reservedDailyTokens: number; reservedMonthlyTokens: number } | null =
        null;
      if (!usingBuiltinGemini) {
        const globalQuota = await budgetGuard.reserveAttempt(config.geminiReserveTokensGenerate);
        if (!globalQuota.allowed) {
          if (
            preferValidatedPool &&
            (await tryServeAutoFallback({
              category: 'app_quota',
              reason: globalQuota.reason ?? 'Application AI budget exceeded',
            }))
          ) {
            return;
          }
          logger.warn('dynamic_generate_route_error', {
            requestId: req.requestId,
            status: 429,
            category: 'app_quota',
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            quotaStatus: quotaReservationId ? 'released' : 'unlimited',
            reason: globalQuota.reason ?? 'Application AI budget exceeded',
          });
          sendJsonOrSseError(429, {
            error: globalQuota.reason ?? CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
            errorCode: 'app_quota',
            retryable: false,
            fallbackAvailable: Boolean(selectFallbackFromLoaded()),
          });
          return;
        }
        manualReservation = {
          reservedDailyTokens: globalQuota.reservedDailyTokens,
          reservedMonthlyTokens: globalQuota.reservedMonthlyTokens,
        };
      }

      // Step 3: Generate and validate a new scenario using Gemini
      currentLifecycleStage = 'live_generation';
      const hasFallbackCandidate =
        !forceFresh &&
        config.fallbackChallengePoolEnabled &&
        Boolean(selectFallbackFromLoaded());
      try {
        const generated = await gemini.generateScenario({
          difficulty: typedDifficulty,
          domain: validatedDomain,
          avoidTitles: effectiveAvoidTitles,
          avoidSummaries: relevantAvoidSummaries,
          encounteredSignatures,
          fallbackRecoveryAvailable: hasFallbackCandidate,
          fallbackRecoveryOnValidationOrTimeout: hasFallbackCandidate && preferValidatedPool,
          deadlineMs: config.generationDeadlineMs,
          onProgress: (event) => {
            currentLifecycleStage = event.stage;
            if (options.stream) emitProgress(event);
          },
          abortSignal: options.stream ? clientAbort.signal : undefined,
        });

        if (!hasSelectionGradingTasks(generated)) {
          throw new ScenarioQualityGateError(
            [
              {
                id: 'selection_tasks_required',
                severity: 'critical',
                criterion: 'challenge_solvability',
                targetSection: 'rubric',
                description: 'Generated scenario is missing valid deterministic selection tasks.',
                suggestedFix:
                  'Include valid single_select/multi_select investigationFields and matching gradingRules.',
                source: 'deterministic',
              },
            ],
            'Generated scenario is missing valid deterministic selection tasks.'
          );
        }

        // Parallelize independent post-generation bookkeeping writes (never fail challenge delivery)
        await Promise.all([
          store.recordTokenUsage(actor.subjectKey, generated.tokensUsed).catch(() => {}),
          manualReservation
            ? budgetGuard
                .reconcileAttempt({
                  ...manualReservation,
                  chargedTokens: generated.tokensUsed,
                })
                .catch(() => {})
            : Promise.resolve(),
          store
            .saveValidatedPoolScenario(
              buildPoolScenarioFromGenerated(typedDifficulty, generated, 'live_validated')
            )
            .catch(() => {}),
        ]);
        manualReservation = null;

        await buildAndSendSession(generated, {
          servedFromFallbackPool: false,
          servedFromValidatedPool: false,
        });
      } catch (err) {
        const classified = classifyGeminiError(err, [config.geminiApiKey]);
        const isClientAbort =
          clientAbort.signal.aborted ||
          err instanceof TutorAbortedError ||
          classified.category === 'client_aborted';

        if (manualReservation) {
          const chargedFloor = isClientAbort ? 0 : config.geminiFailureTokenFloor;
          if (chargedFloor > 0) {
            metrics.geminiConservativeTokensCharged += chargedFloor;
          }
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: chargedFloor,
            })
            .catch(() => {});
          manualReservation = null;
        }

        if (isClientAbort) {
          clearSseHeartbeat();
          logger.info('dynamic_generate_client_aborted', {
            requestId: req.requestId,
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            stage: currentLifecycleStage,
            elapsedMs: Math.max(0, Date.now() - routeStartMs),
            quotaStatus: quotaReservationId && !quotaCommitted ? 'released' : 'none',
          });
          if (!res.writableEnded) {
            res.end();
          }
          return;
        }

        // If buildAndSendSession failed during storage persistence after Gemini succeeded,
        // rethrow to the outer catch so it is reported accurately as storage_error.
        if (
          currentLifecycleStage === 'saving_challenge' &&
          !(err instanceof GenerationDeadlineExceededError) &&
          !(err instanceof ScenarioQualityGateError) &&
          !(err instanceof DuplicateScenarioGeneratedError)
        ) {
          throw err;
        }

        // Step 4: Live generation failed — attempt validated fallback matching exact selected difficulty & topic.
        // NEVER release an unvalidated scenario.
        if (err instanceof GenerationDeadlineExceededError) {
          if (
            preferValidatedPool &&
            (await tryServeAutoFallback({
              category: 'service_outage',
              reason: err.message,
            }))
          ) {
            return;
          }
          const matchingPoolOffer = selectFallbackFromLoaded();
          const hasPoolOffer = Boolean(matchingPoolOffer);

          logger.warn('dynamic_generate_deadline_exceeded', {
            requestId: req.requestId,
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            deadlineMs: err.deadlineMs,
            elapsedMs: err.elapsedMs,
            stage: err.lastStage,
            fallbackAvailable: hasPoolOffer,
            quotaStatus: quotaReservationId ? 'released' : 'unlimited',
          });

          if (!sseOpened) {
            res.setHeader('Retry-After', '5');
          }
          sendJsonOrSseError(504, {
            error: hasPoolOffer
              ? CUSTOMER_DEADLINE_WITH_POOL_MESSAGE
              : CUSTOMER_DEADLINE_EXCEEDED_MESSAGE,
            errorCode: 'generation_deadline_exceeded',
            retryable: true,
            fallbackAvailable: hasPoolOffer,
            deadlineMs: err.deadlineMs,
            elapsedMs: err.elapsedMs,
          });
          return;
        }

        if (err instanceof DuplicateScenarioGeneratedError) {
          if (
            !forceFresh &&
            (await tryServeAutoFallback({
              category: 'duplicate_scenario',
              reason: err.message,
            }))
          ) {
            return;
          }
          logger.warn('dynamic_generate_duplicate_exhausted', {
            requestId: req.requestId,
            actorType: actor.ownerType,
            difficulty: typedDifficulty,
            requestedDomain: validatedDomain ?? 'Any Domain',
            matchedSummary: err.matchedSummary,
            duplicateReason: err.duplicateReason,
            quotaStatus: quotaReservationId ? 'released' : 'unlimited',
          });
          if (!sseOpened) {
            res.setHeader('Retry-After', '5');
          }
          sendJsonOrSseError(503, {
            error: CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
            errorCode: 'no_new_challenges_available',
            detailCode: 'duplicate_scenario',
            retryable: true,
            fallbackAvailable: false,
          });
          return;
        }

        if (err instanceof ScenarioQualityGateError) {
          if (
            preferValidatedPool &&
            (await tryServeAutoFallback({
              category: 'validation_error',
              reason: err.message,
            }))
          ) {
            return;
          }
        }

        const shouldAutoFallback =
          !forceFresh &&
          config.fallbackChallengePoolEnabled &&
          (classified.category === 'provider_daily_quota' ||
            classified.category === 'provider_rpm_limit' ||
            classified.category === 'provider_token_limit' ||
            (classified.category === 'validation_error' && preferValidatedPool) ||
            (classified.category === 'service_outage' &&
              (!classified.isTimeout || preferValidatedPool)));

        if (shouldAutoFallback) {
          const servedFallback = await tryServeAutoFallback({
            category: classified.category,
            reason: classified.message,
            providerCode: classified.providerCode,
            providerStatus: classified.providerStatus,
            quotaId: classified.quotaId,
            quotaMetric: classified.quotaMetric,
            quotaModel: classified.quotaModel,
            quotaLimit: classified.quotaLimit,
            retryAfterSeconds: classified.retryAfterSeconds,
          });
          if (servedFallback) {
            return;
          }
        }

        // Step 5: No suitable challenge is available — quota reservation is released in finally.
        // Never penalize user quota or mark provider/timeout/quality/duplicate/storage failures as user abuse.
        countQuotaReleaseAsFailure = classified.category === 'unknown_error';
        if (classified.retryable && !sseOpened) {
          const retryAfter =
            classified.retryAfterSeconds && classified.retryAfterSeconds > 0
              ? Math.min(classified.retryAfterSeconds, 60)
              : 5;
          res.setHeader('Retry-After', String(retryAfter));
        }

        const isGenerateQuotaOrOutage =
          classified.category === 'provider_daily_quota' ||
          classified.category === 'provider_rpm_limit' ||
          classified.category === 'provider_token_limit' ||
          classified.category === 'app_quota' ||
          classified.category === 'service_outage';
        const fallbackStillAvailable = Boolean(selectFallbackFromLoaded());
        const generateErrorLogPayload = {
          requestId: req.requestId,
          status: classified.status,
          category: classified.category,
          stage: currentLifecycleStage,
          qualityGateRejected: err instanceof ScenarioQualityGateError,
          qualityGateBlockingIssues:
            err instanceof ScenarioQualityGateError
              ? err.blockingIssues.slice(0, 6)
              : undefined,
          providerCode: classified.providerCode,
          providerStatus: classified.providerStatus,
          quotaId: classified.quotaId,
          quotaMetric: classified.quotaMetric,
          quotaModel: classified.quotaModel,
          quotaLimit: classified.quotaLimit,
          retryAfterSeconds: classified.retryAfterSeconds,
          retryable: classified.retryable,
          fallbackAvailable: fallbackStillAvailable,
          quotaStatus: quotaReservationId ? 'released' : 'unlimited',
          actorType: actor.ownerType,
          difficulty: typedDifficulty,
          requestedDomain: validatedDomain ?? 'Any Domain',
          reason: classified.message,
        };
        if (isGenerateQuotaOrOutage) {
          logger.warn('dynamic_generate_route_error', generateErrorLogPayload);
        } else {
          logger.error('dynamic_generate_route_error', generateErrorLogPayload);
        }

        const isGlobalBudgetError = err instanceof GlobalBudgetExceededError;
        const responseError = isGlobalBudgetError
          ? "Breachroom's shared AI capacity has temporarily reached its limit. Campaign Mode, Training Academy, and your saved challenges remain fully playable — please try again later."
          : classified.publicMessage;

        sendJsonOrSseError(classified.status, {
          error: responseError,
          errorCode:
            err instanceof ScenarioQualityGateError
              ? 'quality_gate_rejected'
              : classified.category,
          ...(isGlobalBudgetError ? { quotaScope: 'global_budget' } : {}),
          retryable: classified.retryable,
          fallbackAvailable: fallbackStillAvailable,
        });
      }
    } catch (unexpectedErr) {
      let safeReason =
        unexpectedErr instanceof Error
          ? unexpectedErr.message
          : 'Unexpected challenge generation storage or initialization error';
      for (const secret of [config.geminiApiKey, config.scenarioSealSecret]) {
        if (secret && secret.trim().length > 0) {
          safeReason = safeReason.split(secret).join('[REDACTED]');
        }
      }
      safeReason = redactSensitiveTokens(safeReason);
      const errObj =
        unexpectedErr && typeof unexpectedErr === 'object'
          ? (unexpectedErr as Record<string, unknown>)
          : {};
      logger.error('dynamic_generate_unhandled_error', {
        requestId: req.requestId,
        databaseMode: store.mode,
        stage: currentLifecycleStage,
        actorType: actor.ownerType,
        difficulty: typedDifficulty,
        requestedDomain: validatedDomain ?? 'Any Domain',
        quotaStatus: quotaReservationId && !quotaCommitted ? 'released' : 'none',
        errorName: unexpectedErr instanceof Error ? unexpectedErr.name : 'UnknownError',
        errorCode:
          typeof errObj.code === 'string' || typeof errObj.code === 'number'
            ? String(errObj.code)
            : undefined,
        reason: safeReason,
      });
      sendJsonOrSseError(500, {
        error:
          'We could not save or initialize your challenge session. Your quota was not deducted — please try again.',
        errorCode: 'storage_error',
        ...(req.requestId ? { requestId: req.requestId } : {}),
        retryable: true,
        fallbackAvailable: false,
      });
    } finally {
      clearSseHeartbeat();
      releaseClaimedPoolScenarios();
      if (quotaReservationId && !quotaCommitted) {
        let released = false;
        try {
          released = await store.releaseGenerationQuota(actor.subjectKey, quotaReservationId, {
            countAsFailure: countQuotaReleaseAsFailure,
          });
        } catch {
          try {
            released = await store.releaseGenerationQuota(actor.subjectKey, quotaReservationId, {
              countAsFailure: countQuotaReleaseAsFailure,
            });
          } catch {
            metrics.recordQuotaReconciliationFailure('personal');
          }
        }
        if (released) {
          metrics.recordQuotaRefund('generation');
        }
      }
      if (options.stream) {
        res.off('close', onResponseClose);
      }
      if (genIdemCompositeKey && !genIdemCommitted) {
        idempotency.release(genIdemCompositeKey);
      }
      if (inFlightGenerations.get(actor.subjectKey)?.requestId === genLockEntry.requestId) {
        inFlightGenerations.delete(actor.subjectKey);
      }
    }
  };

  // Dynamic Challenge Mode: Provision or resume predefined guest sample challenge (0 Gemini calls, 0 quota)
  app.post(
    '/api/dynamic-challenges/guest-sample/session',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const rl = await store.consumeRateLimit(
        `guest-sample:${actor.subjectKey}`,
        60,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many sample session requests. Please wait a moment.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const requestedSessionId = sanitizeText(body.sessionId, 64);
      const replay = body.replay === true;
      const requestedHintsRaw = Number(body.hintsRevealed);
      const requestedHints = Number.isInteger(requestedHintsRaw)
        ? Math.max(0, Math.min(3, requestedHintsRaw))
        : 0;

      if (!replay && requestedSessionId && UUID_REGEX.test(requestedSessionId)) {
        const existing = await store.getDynamicSessionById(
          requestedSessionId,
          actor.ownerType,
          actor.ownerId
        );
        if (
          existing &&
          isGuestSampleDynamicChallengeId(existing.challengeId) &&
          existing.expiresAt > Date.now()
        ) {
          res.json({
            challenge: buildPublicChallengePayload(existing, { savedToLibrary: true }),
          });
          return;
        }
      }

      const sampleSession = createGuestSampleDynamicSession({
        sessionId: crypto.randomUUID(),
        actorSubjectKey: actor.ownerId,
        sessionTtlMs: config.dynamicSessionTtlMs,
        replay,
        hintsRevealed: replay ? 0 : requestedHints,
      });
      await store.createDynamicSession(sampleSession);
      res.json({
        challenge: buildPublicChallengePayload(sampleSession, { savedToLibrary: true }),
      });
    })
  );

  // Dynamic Challenge Mode: Generate scenario (JSON)
  app.post(
    '/api/dynamic-challenges/generate',
    optionalAuth,
    asyncHandler(async (req, res) => {
      await handleDynamicChallengeGenerate(req, res, { stream: false });
    })
  );

  // Dynamic Challenge Mode: Generate scenario with real-time SSE backend progress
  app.post(
    '/api/dynamic-challenges/generate-stream',
    optionalAuth,
    asyncHandler(async (req, res) => {
      await handleDynamicChallengeGenerate(req, res, { stream: true });
    })
  );

  // Dynamic Challenge Library: List saved challenges (authenticated, server-owned)
  app.get(
    '/api/dynamic-challenges/library',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const rawQ = typeof req.query.q === 'string' ? sanitizeText(req.query.q, 120) : undefined;
      const rawDomain =
        typeof req.query.domain === 'string' ? sanitizeText(req.query.domain, 80) : undefined;
      const rawDiff = typeof req.query.difficulty === 'string' ? req.query.difficulty : 'all';
      const difficulty: SavedLibraryQuery['difficulty'] = VALID_DIFFICULTIES.includes(
        rawDiff as ChallengeDifficulty
      )
        ? (rawDiff as ChallengeDifficulty)
        : 'all';
      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'all';
      const status: SavedLibraryQuery['status'] =
        rawStatus === 'unfinished' || rawStatus === 'completed'
          ? (rawStatus as SavedChallengeStatus)
          : 'all';
      const favoriteOnly = req.query.favorite === 'true' || req.query.favorite === '1';
      const rawDate = typeof req.query.dateRange === 'string' ? req.query.dateRange : 'all';
      const dateRange: SavedLibraryQuery['dateRange'] =
        rawDate === '7d' || rawDate === '30d' || rawDate === '90d' ? rawDate : 'all';
      const rawSortBy = typeof req.query.sortBy === 'string' ? req.query.sortBy : 'lastPlayedAt';
      const sortBy: SavedLibraryQuery['sortBy'] =
        rawSortBy === 'generatedAt' ||
        rawSortBy === 'bestScore' ||
        rawSortBy === 'title' ||
        rawSortBy === 'lastPlayedAt'
          ? rawSortBy
          : 'lastPlayedAt';
      const sortOrder: SavedLibraryQuery['sortOrder'] =
        req.query.sortOrder === 'asc' || req.query.sortOrder === 'desc'
          ? req.query.sortOrder
          : undefined;
      const page = Number(req.query.page ?? 1);
      const pageSize = Number(req.query.pageSize ?? 12);

      try {
        const [result, deletedIds] = await Promise.all([
          store.listUserSavedChallenges(
            uid,
            {
              q: rawQ,
              domain: rawDomain,
              difficulty,
              status,
              favoriteOnly,
              dateRange,
              sortBy,
              sortOrder,
              page: Number.isFinite(page) ? page : 1,
              pageSize: Number.isFinite(pageSize) ? pageSize : 12,
            },
            config.maxSavedChallengesPerUser
          ),
          store.getDeletedChallengeIds(uid),
        ]);

        res.json({ ...result, deletedIds });
      } catch (err) {
        logLibraryRouteError('dynamic_library_list_error', req, err, uid);
        throw err;
      }
    })
  );

  const hashActorUid = (uid: string | undefined): string | undefined =>
    uid ? crypto.createHash('sha256').update(uid).digest('hex').slice(0, 16) : undefined;

  const logLibraryRouteError = (
    event: string,
    req: Request,
    err: unknown,
    uid?: string,
    extra?: Record<string, unknown>
  ): void => {
    const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
    const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
    logger.error(event, {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      actorUidHash: hashActorUid(uid),
      databaseMode: store.mode,
      isProduction: config.isProduction,
      errorName: err instanceof Error ? err.name : typeof err,
      errorCode: typeof errObj.code === 'string' || typeof errObj.code === 'number' ? String(errObj.code) : undefined,
      message: redactSensitiveTokens(rawMessage),
      ...extra,
    });
  };

  const trySealScenario = (scenario: SavedScenarioRecord | undefined | null): string | null => {
    if (!scenario) return null;
    try {
      return sealScenarioRecord(scenario, config);
    } catch (sealErr) {
      logger.warn('dynamic_scenario_seal_failed', {
        challengeId: scenario.challengeId,
        reason: sealErr instanceof Error ? sealErr.message : 'Unknown error',
      });
      return null;
    }
  };

  const logSealedScenarioRejected = (
    req: Request,
    uid: string,
    challengeId: string,
    err: InvalidSealedScenarioError
  ) => {
    logger.warn('dynamic_sealed_scenario_rejected', {
      ...(req.requestId ? { requestId: req.requestId } : {}),
      path: req.originalUrl,
      actorUidHash: hashActorUid(uid),
      challengeId,
      errorCode: err.code,
      hasScenarioSealSecret: Boolean(config.scenarioSealSecret),
      previousSealSecretsCount: config.scenarioSealPreviousSecrets.length,
      usingManagedGeminiKey: config.geminiApiKey.startsWith('__AI'),
      isProduction: config.isProduction,
    });
  };

  const inFlightResumeSessions = new Map<string, Promise<DynamicChallengeSession>>();

  const sendChallengeDeletedResponse = (res: Response) => {
    res.status(410).json({
      error: 'This challenge has been permanently deleted.',
      errorCode: 'challenge_deleted',
      recoverableSession: false,
      attemptConsumed: false,
      answerPreserved: true,
    });
  };

  const rehydrateFromRequestBody = async (params: {
    uid: string;
    challengeId: string;
    body: Record<string, unknown>;
    forceUnfinished?: boolean;
  }) => {
    // Always check durable deletion tombstone BEFORE unsealing or attempting any rehydration
    if (await store.isSavedChallengeDeleted(params.uid, params.challengeId)) {
      return { status: 'deleted' as const };
    }
    const rawSealed =
      typeof params.body.sealedScenario === 'string' ? params.body.sealedScenario.trim() : '';
    if (!rawSealed) return null;
    const unsealed = unsealScenarioRecord(rawSealed, params.uid, params.challengeId, config);
    const proofValid =
      !params.forceUnfinished &&
      verifyCompletionProof(params.body.completionProof, params.uid, params.challengeId, config);
    const sanitized = sanitizeRehydrationSnapshot({
      rawSnapshot: params.body.clientSnapshot,
      scenario: unsealed,
      uid: params.uid,
      defaultMaxAttempts: config.maxDynamicAttempts,
      maxAnswerChars: config.maxAnswerChars,
      verifiedCompletion: proofValid,
    });
    return store.upsertRehydratedSavedChallenge({
      uid: params.uid,
      scenario: unsealed,
      entry: sanitized.entry,
      attempts: sanitized.attempts,
      maxSavedPerUser: config.maxSavedChallengesPerUser,
    });
  };

  // Batch mint AEAD sealedScenario tokens (+ completionProof for finished challenges) for existing local challenges
  app.post(
    '/api/dynamic-challenges/library/seal-missing',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const rawIds = Array.isArray(rawBody.challengeIds)
        ? (rawBody.challengeIds as unknown[])
        : [];
      const rawExistingSeals =
        rawBody.existingSealsById &&
        typeof rawBody.existingSealsById === 'object' &&
        !Array.isArray(rawBody.existingSealsById)
          ? (rawBody.existingSealsById as Record<string, unknown>)
          : {};
      const challengeIds = Array.from(
        new Set(
          rawIds
            .map((id) => (typeof id === 'string' ? sanitizeText(id, 64) : ''))
            .filter((id) => UUID_REGEX.test(id))
        )
      ).slice(0, 25);

      try {
        const sealedById: Record<string, string> = {};
        const completionProofsById: Record<string, string> = {};
        await Promise.all(
          challengeIds.map(async (id) => {
            const lookup = await store.getSavedChallengeForOwner(uid, id);
            if (lookup.status !== 'ok' || !lookup.scenario || !lookup.entry) return;
            const rawExistingSeal = rawExistingSeals[id];
            const existingSeal =
              typeof rawExistingSeal === 'string' && rawExistingSeal.trim().length > 0
                ? rawExistingSeal.trim()
                : null;
            const shouldUpgradeExistingSeal =
              existingSeal !== null &&
              lookup.entry.status === 'unfinished' &&
              !isSealedWithPrimaryKey(existingSeal, uid, id, config);
            if (!existingSeal || shouldUpgradeExistingSeal) {
              const sealed = trySealScenario(lookup.scenario);
              if (sealed) {
                sealedById[id] = sealed;
              }
            }
            if (
              lookup.entry.status === 'completed' ||
              lookup.entry.solutionUnlocked ||
              lookup.entry.solved ||
              lookup.entry.gaveUp
            ) {
              try {
                completionProofsById[id] = signCompletionProof(uid, id, config);
              } catch {
                // Ignore if signing fails in misconfigured dev env
              }
            }
          })
        );

        res.json({ sealedById, completionProofsById });
      } catch (err) {
        logLibraryRouteError('dynamic_library_seal_missing_error', req, err, uid, {
          requestedCount: challengeIds.length,
        });
        throw err;
      }
    })
  );

  // Dedicated authenticated, strictly read-only sync snapshot endpoint (0 sessions created, 0 Gemini calls, 0 mutations)
  app.get(
    '/api/dynamic-challenges/library/:challengeId/sync',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({
          error: 'Too many library requests. Please wait a moment.',
          ...(req.requestId ? { requestId: req.requestId } : {}),
        });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      try {
        const lookup = await store.getSavedChallengeForOwner(uid, challengeId);
        if (lookup.status === 'deleted') {
          sendChallengeDeletedResponse(res);
          return;
        }
        if (lookup.status === 'not_found') {
          res.status(404).json({ error: 'Saved challenge not found.' });
          return;
        }
        if (lookup.status === 'forbidden' || !lookup.scenario || !lookup.entry) {
          res.status(403).json({ error: 'You do not have access to this saved challenge.' });
          return;
        }

        const { scenario, entry, attempts = [] } = lookup;
        const isCompleted = entry.status === 'completed';
        const isUnlocked = isCompleted || entry.solutionUnlocked === true;
        const safeHints = Array.isArray(scenario.hints) ? scenario.hints : [];
        const safeEvidence = Array.isArray(scenario.evidence) ? scenario.evidence : [];
        const revealedHintsCount = Math.min(safeHints.length, Math.max(0, entry.hintsRevealed ?? 0));
        const attemptsUsed = Math.max(0, entry.attemptsCount ?? 0);
        const maxAttempts = Math.max(1, entry.maxAttempts ?? config.maxDynamicAttempts);

        // Private grading rubrics & unrevealed solutions remain strictly protected on the server
        const solutionBreakdown = entry.solutionUnlocked === true
          ? buildSessionSolutionBreakdown(scenario)
          : null;
        const sealedScenario = trySealScenario(scenario);
        let completionProof: string | undefined;
        if (isUnlocked) {
          try {
            completionProof = signCompletionProof(uid, scenario.challengeId, config);
          } catch {
            completionProof = undefined;
          }
        }

        res.json({
          challenge: {
            sessionId: entry.activeSessionId ?? `sync-${scenario.challengeId}`,
            challengeId: scenario.challengeId,
            incidentId: scenario.incidentId,
            environment: scenario.environment,
            severity: scenario.severity,
            title: scenario.title,
            domain: scenario.domain,
            difficulty: scenario.difficulty,
            briefing: scenario.briefing,
            objective: scenario.objective,
            evidence: safeEvidence,
            topology: scenario.topology ?? null,
            investigationFields: stripPrivateDynamicFieldData(scenario.investigationFields),
            passingScorePercent: DYNAMIC_PASSING_SCORE_PERCENT,
            recommendedReportSections: Array.isArray(scenario.recommendedReportSections)
              ? scenario.recommendedReportSections
              : [],
            hintsTotal: 3,
            hintsRevealed: revealedHintsCount,
            revealedHints: safeHints.slice(0, revealedHintsCount),
            hintPenaltyPerHint: HINT_PENALTY_POINTS,
            expiresAt: entry.completedAt ?? scenario.generatedAt,
            maxScore: scenario.maxScore ?? 1000,
            attemptsUsed: 0,
            maxAttempts,
            attemptsRemaining: 0,
            servedFromFallbackPool: scenario.source === 'offline_practice',
            isOfflinePractice: scenario.source === 'offline_practice',
            isReplay: false,
            unrankedPractice: false,
            savedToLibrary: true,
            generatedAt: scenario.generatedAt,
            version: scenario.version ?? 1,
            ...(sealedScenario ? { sealedScenario } : {}),
          },
          entry: summarizeSavedChallengeEntry(entry),
          draftState: resolveEffectiveDynamicDraft(entry),
          latestEvaluation: entry.latestEvaluation
            ? {
                ...entry.latestEvaluation,
                solutionBreakdown: isUnlocked
                  ? entry.latestEvaluation.solutionBreakdown ?? solutionBreakdown
                  : null,
              }
            : null,
          lastSubmittedAnswer: entry.lastSubmittedAnswer ?? null,
          attemptHistory: attempts.map((att) => ({
            ...att,
            evaluation: {
              ...att.evaluation,
              solutionBreakdown: isUnlocked ? att.evaluation?.solutionBreakdown ?? null : null,
            },
          })),
          solutionBreakdown,
          ...(completionProof ? { completionProof } : {}),
        });
      } catch (err) {
        logLibraryRouteError('dynamic_library_sync_error', req, err, uid, { challengeId });
        throw err;
      }
    })
  );

  // Dynamic Challenge Library: Resume an unfinished investigation (0 Gemini calls)
  app.post(
    '/api/dynamic-challenges/library/:challengeId/resume',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      let lookup = await store.getSavedChallengeForOwner(uid, challengeId);
      if (lookup.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (lookup.status === 'not_found') {
        try {
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rehydrated = await rehydrateFromRequestBody({
            uid,
            challengeId,
            body,
            forceUnfinished: false,
          });
          if (rehydrated) {
            if (rehydrated.status === 'deleted') {
              sendChallengeDeletedResponse(res);
              return;
            }
            lookup = rehydrated;
          }
        } catch (err) {
          if (err instanceof InvalidSealedScenarioError) {
            logSealedScenarioRejected(req, uid, challengeId, err);
            res
              .status(err.code === 'sealed_scenario_auth_failed' ? 403 : 400)
              .json({ error: err.message, errorCode: err.code });
            return;
          }
          throw err;
        }
      }

      if (lookup.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (lookup.status === 'not_found') {
        res.status(404).json({ error: 'Saved challenge not found.' });
        return;
      }
      if (lookup.status === 'forbidden' || !lookup.scenario || !lookup.entry) {
        res.status(403).json({ error: 'You do not have access to this saved challenge.' });
        return;
      }

      const { scenario, entry, attempts = [] } = lookup;
      if (entry.status === 'completed') {
        res.status(409).json({
          error:
            'This investigation is already completed. Open Review to inspect your previous work or Replay for a fresh unranked practice attempt.',
          code: 'already_completed',
        });
        return;
      }

      const resumeLockKey = `${uid}:${scenario.challengeId}`;
      const resolveOrCreateActiveSession = async (): Promise<DynamicChallengeSession> => {
        if (entry.activeSessionId && UUID_REGEX.test(entry.activeSessionId)) {
          const existing = await store.getDynamicSessionById(entry.activeSessionId, 'user', uid);
          if (
            existing &&
            existing.challengeId === scenario.challengeId &&
            !existing.isReplay &&
            existing.runMode !== 'replay' &&
            existing.status !== 'completed'
          ) {
            return existing;
          }
        }

        const now = Date.now();
        const rawHints = Array.isArray(scenario.hints) ? scenario.hints : [];
        const safeHints: [string, string, string] = [
          rawHints[0] ?? 'Review the primary evidence artifacts for initial anomalies.',
          rawHints[1] ?? 'Correlate timestamps, identities, and configuration changes across artifacts.',
          rawHints[2] ?? 'Focus on the root cause and concrete containment steps supported by the logs.',
        ];
        const safeEvidence = Array.isArray(scenario.evidence) ? scenario.evidence : [];
        const created: DynamicChallengeSession = {
          sessionId: crypto.randomUUID(),
          challengeId: scenario.challengeId,
          runMode: 'primary',
          isReplay: false,
          generatedAt: scenario.generatedAt,
          version: scenario.version ?? 1,
          incidentId: scenario.incidentId,
          environment: scenario.environment,
          severity: scenario.severity,
          ownerType: 'user',
          ownerId: uid,
          createdAt: now,
          expiresAt: now + config.dynamicSessionTtlMs,
          difficulty: scenario.difficulty,
          domain: scenario.domain,
          title: scenario.title,
          briefing: scenario.briefing,
          objective: scenario.objective,
          evidence: safeEvidence,
          topology: scenario.topology ?? null,
          ...(scenario.investigationFields?.length
            ? { investigationFields: scenario.investigationFields }
            : {}),
          ...(scenario.gradingRules?.length ? { gradingRules: scenario.gradingRules } : {}),
          ...(Array.isArray(scenario.recommendedReportSections)
            ? { recommendedReportSections: scenario.recommendedReportSections }
            : {}),
          hints: safeHints,
          hintsRevealed: Math.min(safeHints.length, Math.max(0, entry.hintsRevealed ?? 0)),
          expectedAnswer: scenario.expectedAnswer,
          ...(scenario.acceptableAlternativeAnswers?.length
            ? { acceptableAlternativeAnswers: scenario.acceptableAlternativeAnswers }
            : {}),
          evaluationCriteria: Array.isArray(scenario.evaluationCriteria)
            ? scenario.evaluationCriteria
            : [],
          ...(scenario.rubric ? { rubric: scenario.rubric } : {}),
          explanation: scenario.explanation ?? scenario.expectedAnswer,
          ...(scenario.incidentSummary ? { incidentSummary: scenario.incidentSummary } : {}),
          ...(scenario.rootCause ? { rootCause: scenario.rootCause } : {}),
          ...(scenario.supportingEvidence?.length
            ? { supportingEvidence: scenario.supportingEvidence }
            : {}),
          stepByStepExplanation: Array.isArray(scenario.stepByStepExplanation)
            ? scenario.stepByStepExplanation
            : [],
          ...(scenario.containmentSteps?.length
            ? { containmentSteps: scenario.containmentSteps }
            : {}),
          ...(scenario.remediationSteps?.length
            ? { remediationSteps: scenario.remediationSteps }
            : {}),
          ...(scenario.recoverySteps !== undefined
            ? { recoverySteps: scenario.recoverySteps }
            : {}),
          ...(scenario.verificationSteps?.length
            ? { verificationSteps: scenario.verificationSteps }
            : {}),
          ...(scenario.keyTakeaways?.length ? { keyTakeaways: scenario.keyTakeaways } : {}),
          keyEvidenceSupportingSolution: Array.isArray(scenario.keyEvidenceSupportingSolution)
            ? scenario.keyEvidenceSupportingSolution
            : [],
          cybersecurityConcepts: Array.isArray(scenario.cybersecurityConcepts)
            ? scenario.cybersecurityConcepts
            : [],
          defensiveRecommendations: Array.isArray(scenario.defensiveRecommendations)
            ? scenario.defensiveRecommendations
            : [],
          ...(scenario.canonicalScenario
            ? { canonicalScenario: scenario.canonicalScenario }
            : {}),
          ...(scenario.qualityAssurance
            ? { qualityAssurance: scenario.qualityAssurance }
            : {}),
          maxScore: scenario.maxScore ?? 1000,
          attemptsUsed: 0,
          maxAttempts: entry.maxAttempts ?? config.maxDynamicAttempts,
          bestPointsAwarded: entry.bestScore ?? 0,
          ...(Boolean(
            entry.latestEvaluation ||
              entry.lastSubmittedAnswer ||
              (entry.bestScorePercent ?? 0) > 0 ||
              (entry.attemptsCount ?? 0) > 0
          ) && typeof entry.bestScorePercent === 'number'
            ? { bestScorePercent: entry.bestScorePercent }
            : {}),
          statsAttemptRecorded: Boolean(
            entry.latestEvaluation ||
              entry.lastSubmittedAnswer ||
              (entry.bestScorePercent ?? 0) > 0 ||
              (entry.attemptsCount ?? 0) > 0
          ),
          statsSolvedRecorded: Boolean(entry.solved),
          gaveUp: Boolean(entry.gaveUp),
          servedFromFallbackPool: scenario.source === 'offline_practice',
          status: 'active',
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          retryCount: 0,
          cachedEvaluation: entry.latestEvaluation ?? null,
        };
        await store.createDynamicSession(created);
        await store.recordSavedChallengeSessionLink(uid, scenario.challengeId, created.sessionId);
        return created;
      };

      let inFlight = inFlightResumeSessions.get(resumeLockKey);
      if (!inFlight) {
        inFlight = resolveOrCreateActiveSession().finally(() => {
          inFlightResumeSessions.delete(resumeLockKey);
        });
        inFlightResumeSessions.set(resumeLockKey, inFlight);
      }
      let activeSession: DynamicChallengeSession;
      try {
        activeSession = await inFlight;
      } catch (err) {
        if (err instanceof ChallengeDeletedError) {
          sendChallengeDeletedResponse(res);
          return;
        }
        throw err;
      }

      res.json({
        challenge: buildPublicChallengePayload(activeSession, {
          savedToLibrary: true,
          sealedScenario: trySealScenario(scenario),
        }),
        draftState: resolveEffectiveDynamicDraft(entry),
        latestEvaluation: entry.latestEvaluation
          ? { ...entry.latestEvaluation, sessionId: activeSession.sessionId }
          : null,
        lastSubmittedAnswer: entry.lastSubmittedAnswer,
        attemptHistory: attempts,
        entry: summarizeSavedChallengeEntry(entry, attempts),
      });
    })
  );

  // Dynamic Challenge Library: Replay a saved scenario without regenerating evidence (0 Gemini calls)
  app.post(
    '/api/dynamic-challenges/library/:challengeId/replay',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      let lookup = await store.getSavedChallengeForOwner(uid, challengeId);
      if (lookup.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (lookup.status === 'not_found') {
        try {
          const body = (req.body ?? {}) as Record<string, unknown>;
          const rehydrated = await rehydrateFromRequestBody({
            uid,
            challengeId,
            body,
            forceUnfinished: false,
          });
          if (rehydrated) {
            if (rehydrated.status === 'deleted') {
              sendChallengeDeletedResponse(res);
              return;
            }
            lookup = rehydrated;
          }
        } catch (err) {
          if (err instanceof InvalidSealedScenarioError) {
            logSealedScenarioRejected(req, uid, challengeId, err);
            res
              .status(err.code === 'sealed_scenario_auth_failed' ? 403 : 400)
              .json({ error: err.message, errorCode: err.code });
            return;
          }
          throw err;
        }
      }

      if (lookup.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (lookup.status === 'not_found') {
        res.status(404).json({ error: 'Saved challenge not found.' });
        return;
      }
      if (lookup.status === 'forbidden' || !lookup.scenario || !lookup.entry) {
        res.status(403).json({ error: 'You do not have access to this saved challenge.' });
        return;
      }

      const { scenario, entry } = lookup;
      const now = Date.now();
      const rawReplayHints = Array.isArray(scenario.hints) ? scenario.hints : [];
      const safeReplayHints: [string, string, string] = [
        rawReplayHints[0] ?? 'Review the primary evidence artifacts for initial anomalies.',
        rawReplayHints[1] ?? 'Correlate timestamps, identities, and configuration changes across artifacts.',
        rawReplayHints[2] ?? 'Focus on the root cause and concrete containment steps supported by the logs.',
      ];
      const safeReplayEvidence = Array.isArray(scenario.evidence) ? scenario.evidence : [];
      const replaySession: DynamicChallengeSession = {
        sessionId: crypto.randomUUID(),
        challengeId: scenario.challengeId,
        runMode: 'replay',
        isReplay: true,
        generatedAt: scenario.generatedAt,
        version: scenario.version ?? 1,
        incidentId: scenario.incidentId,
        environment: scenario.environment,
        severity: scenario.severity,
        ownerType: 'user',
        ownerId: uid,
        createdAt: now,
        expiresAt: now + config.dynamicSessionTtlMs,
        difficulty: scenario.difficulty,
        domain: scenario.domain,
        title: scenario.title,
        briefing: scenario.briefing,
        objective: scenario.objective,
        evidence: safeReplayEvidence,
        topology: scenario.topology ?? null,
        ...(scenario.investigationFields?.length
          ? { investigationFields: scenario.investigationFields }
          : {}),
        ...(scenario.gradingRules?.length ? { gradingRules: scenario.gradingRules } : {}),
        ...(Array.isArray(scenario.recommendedReportSections)
          ? { recommendedReportSections: scenario.recommendedReportSections }
          : {}),
        hints: safeReplayHints,
        hintsRevealed: 0,
        expectedAnswer: scenario.expectedAnswer,
        ...(scenario.acceptableAlternativeAnswers?.length
          ? { acceptableAlternativeAnswers: scenario.acceptableAlternativeAnswers }
          : {}),
        evaluationCriteria: Array.isArray(scenario.evaluationCriteria)
          ? scenario.evaluationCriteria
          : [],
        ...(scenario.rubric ? { rubric: scenario.rubric } : {}),
        explanation: scenario.explanation ?? scenario.expectedAnswer,
        ...(scenario.incidentSummary ? { incidentSummary: scenario.incidentSummary } : {}),
        ...(scenario.rootCause ? { rootCause: scenario.rootCause } : {}),
        ...(scenario.supportingEvidence?.length
          ? { supportingEvidence: scenario.supportingEvidence }
          : {}),
        stepByStepExplanation: Array.isArray(scenario.stepByStepExplanation)
          ? scenario.stepByStepExplanation
          : [],
        ...(scenario.containmentSteps?.length
          ? { containmentSteps: scenario.containmentSteps }
          : {}),
        ...(scenario.remediationSteps?.length
          ? { remediationSteps: scenario.remediationSteps }
          : {}),
        ...(scenario.recoverySteps !== undefined
          ? { recoverySteps: scenario.recoverySteps }
          : {}),
        ...(scenario.verificationSteps?.length
          ? { verificationSteps: scenario.verificationSteps }
          : {}),
        ...(scenario.keyTakeaways?.length ? { keyTakeaways: scenario.keyTakeaways } : {}),
        keyEvidenceSupportingSolution: Array.isArray(scenario.keyEvidenceSupportingSolution)
          ? scenario.keyEvidenceSupportingSolution
          : [],
        cybersecurityConcepts: Array.isArray(scenario.cybersecurityConcepts)
          ? scenario.cybersecurityConcepts
          : [],
        defensiveRecommendations: Array.isArray(scenario.defensiveRecommendations)
          ? scenario.defensiveRecommendations
          : [],
        ...(scenario.canonicalScenario
          ? { canonicalScenario: scenario.canonicalScenario }
          : {}),
        ...(scenario.qualityAssurance
          ? { qualityAssurance: scenario.qualityAssurance }
          : {}),
        maxScore: scenario.maxScore ?? 1000,
        attemptsUsed: 0,
        maxAttempts: entry.maxAttempts ?? config.maxDynamicAttempts,
        bestPointsAwarded: 0,
        gaveUp: false,
        servedFromFallbackPool: scenario.source === 'offline_practice',
        status: 'active',
        gradingStartedAt: null,
        gradingLockExpiresAt: null,
        gradingLockId: null,
        retryCount: 0,
        cachedEvaluation: null,
      };

      try {
        await store.createDynamicSession(replaySession);
      } catch (err) {
        if (err instanceof ChallengeDeletedError) {
          sendChallengeDeletedResponse(res);
          return;
        }
        throw err;
      }
      await store.recordSavedChallengeReplayStart(uid, scenario.challengeId, replaySession.sessionId);
      const updatedLookup = await store.getSavedChallengeForOwner(uid, scenario.challengeId);
      const updatedEntry =
        updatedLookup.status === 'ok' && updatedLookup.entry
          ? updatedLookup.entry
          : {
              ...entry,
              replayCount: (entry.replayCount ?? 0) + 1,
            };

      res.json({
        challenge: buildPublicChallengePayload(replaySession, {
          savedToLibrary: true,
          sealedScenario: trySealScenario(scenario),
        }),
        entry: summarizeSavedChallengeEntry(updatedEntry),
        draftState: resolveEffectiveDynamicDraft(updatedEntry),
      });
    })
  );

  // Dynamic Challenge Library: Review a completed investigation (0 Gemini calls)
  const handleReviewSavedChallenge = asyncHandler(async (req, res) => {
    const uid = req.authUser!.uid;
    const rl = await store.consumeRateLimit(
      `library:${uid}`,
      config.rateLimitLibraryPerMin,
      60_000
    );
    if (!rl.allowed) {
      metrics.rateLimitBlocked += 1;
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
      return;
    }

    const challengeId = sanitizeText(req.params.challengeId, 64);
    if (!UUID_REGEX.test(challengeId)) {
      res.status(400).json({ error: 'Invalid challenge ID format.' });
      return;
    }

    let lookup = await store.getSavedChallengeForOwner(uid, challengeId);
    if (lookup.status === 'deleted') {
      sendChallengeDeletedResponse(res);
      return;
    }
    const reviewBody = (req.body ?? {}) as Record<string, unknown>;
    const hasSealedInReview =
      typeof reviewBody.sealedScenario === 'string' && reviewBody.sealedScenario.trim().length > 0;
    if (
      lookup.status === 'not_found' ||
      (lookup.status === 'ok' &&
        lookup.entry &&
        lookup.entry.status !== 'completed' &&
        !lookup.entry.solutionUnlocked &&
        hasSealedInReview &&
        verifyCompletionProof(reviewBody.completionProof, uid, challengeId, config))
    ) {
      try {
        if (lookup.status === 'not_found' && hasSealedInReview) {
          if (await store.isSavedChallengeDeleted(uid, challengeId)) {
            sendChallengeDeletedResponse(res);
            return;
          }
          unsealScenarioRecord(
            String(reviewBody.sealedScenario).trim(),
            uid,
            challengeId,
            config
          );
          if (!verifyCompletionProof(reviewBody.completionProof, uid, challengeId, config)) {
            res.status(409).json({
              error:
                'This investigation is still in progress. Resume it to continue or unlock the solution debrief first.',
              code: 'not_completed',
            });
            return;
          }
        }
        const rehydrated = await rehydrateFromRequestBody({
          uid,
          challengeId,
          body: reviewBody,
          forceUnfinished: false,
        });
        if (rehydrated) {
          if (rehydrated.status === 'deleted') {
            sendChallengeDeletedResponse(res);
            return;
          }
          lookup = rehydrated;
        }
      } catch (err) {
        if (err instanceof InvalidSealedScenarioError) {
          logSealedScenarioRejected(req, uid, challengeId, err);
          res
            .status(err.code === 'sealed_scenario_auth_failed' ? 403 : 400)
            .json({ error: err.message, errorCode: err.code });
          return;
        }
        throw err;
      }
    }

    if (lookup.status === 'deleted') {
      sendChallengeDeletedResponse(res);
      return;
    }
    if (lookup.status === 'not_found') {
      res.status(404).json({ error: 'Saved challenge not found.' });
      return;
    }
    if (lookup.status === 'forbidden' || !lookup.scenario || !lookup.entry) {
      res.status(403).json({ error: 'You do not have access to this saved challenge.' });
      return;
    }

    const { scenario, entry, attempts = [] } = lookup;
    if (entry.status !== 'completed' && !entry.solutionUnlocked) {
      res.status(409).json({
        error:
          'This investigation is still in progress. Resume it to continue or unlock the solution debrief first.',
        code: 'not_completed',
      });
      return;
    }

    const safeHints = Array.isArray(scenario.hints) ? scenario.hints : [];
    const safeEvidence = Array.isArray(scenario.evidence) ? scenario.evidence : [];
    const revealedHintsCount = Math.min(safeHints.length, Math.max(0, entry.hintsRevealed ?? 0));
    const solutionBreakdown = entry.solutionUnlocked
      ? buildSessionSolutionBreakdown(scenario)
      : null;
    const sealedScenario = trySealScenario(scenario);
    let completionProof: string | undefined;
    try {
      completionProof = signCompletionProof(uid, scenario.challengeId, config);
    } catch {
      completionProof = undefined;
    }

    res.json({
      challenge: {
        sessionId: entry.activeSessionId ?? `review-${scenario.challengeId}`,
        challengeId: scenario.challengeId,
        incidentId: scenario.incidentId,
        environment: scenario.environment,
        severity: scenario.severity,
        title: scenario.title,
        domain: scenario.domain,
        difficulty: scenario.difficulty,
        briefing: scenario.briefing,
        objective: scenario.objective,
        evidence: safeEvidence,
        topology: scenario.topology ?? null,
        investigationFields: stripPrivateDynamicFieldData(scenario.investigationFields),
        passingScorePercent: DYNAMIC_PASSING_SCORE_PERCENT,
        recommendedReportSections: Array.isArray(scenario.recommendedReportSections)
          ? scenario.recommendedReportSections
          : [],
        hintsTotal: 3,
        hintsRevealed: revealedHintsCount,
        revealedHints: safeHints.slice(0, revealedHintsCount),
        hintPenaltyPerHint: HINT_PENALTY_POINTS,
        expiresAt: entry.completedAt ?? scenario.generatedAt,
        maxScore: scenario.maxScore,
        attemptsUsed: 0,
        maxAttempts: entry.maxAttempts,
        attemptsRemaining: 0,
        servedFromFallbackPool: scenario.source === 'offline_practice',
        isOfflinePractice: scenario.source === 'offline_practice',
        isReplay: false,
        unrankedPractice: false,
        savedToLibrary: true,
        generatedAt: scenario.generatedAt,
        version: scenario.version,
        ...(sealedScenario ? { sealedScenario } : {}),
      },
      entry: summarizeSavedChallengeEntry(entry, attempts),
      draftState: resolveEffectiveDynamicDraft(entry),
      latestEvaluation: entry.latestEvaluation
        ? {
            ...entry.latestEvaluation,
            solutionBreakdown: entry.latestEvaluation.solutionBreakdown ?? solutionBreakdown,
          }
        : null,
      lastSubmittedAnswer: entry.lastSubmittedAnswer,
      attemptHistory: attempts,
      solutionBreakdown,
      ...(completionProof ? { completionProof } : {}),
    });
  });

  app.get('/api/dynamic-challenges/library/:challengeId/review', requireAuth, handleReviewSavedChallenge);
  app.post('/api/dynamic-challenges/library/:challengeId/review', requireAuth, handleReviewSavedChallenge);

  // Dynamic Challenge Library: Save investigation draft (works even when Gemini quota is exhausted)
  app.put(
    '/api/dynamic-challenges/library/:challengeId/draft',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin * 2,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many draft saves. Please wait a moment.' });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      const draft = sanitizeDraftPayload(req.body, config.maxAnswerChars);
      if (!draft) {
        res.status(400).json({ error: 'Invalid investigation draft payload.' });
        return;
      }

      const rawExpectedRevision =
        req.body && typeof req.body === 'object' && 'expectedRevision' in req.body
          ? (req.body as { expectedRevision?: unknown }).expectedRevision
          : draft.revision;
      const expectedRevision =
        typeof rawExpectedRevision === 'number' &&
        Number.isInteger(rawExpectedRevision) &&
        rawExpectedRevision >= 0
          ? rawExpectedRevision
          : undefined;

      const result = await store.saveChallengeDraft(uid, challengeId, draft, { expectedRevision });
      if (result.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Saved challenge not found.' });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You do not have access to this saved challenge.' });
        return;
      }
      if (result.status === 'conflict') {
        res.status(409).json({
          error: 'A newer draft version already exists. Your local edits were preserved.',
          errorCode: 'draft_conflict',
          revision: result.revision,
          updatedAt: result.updatedAt,
          existingDraft: result.existingDraft ?? null,
        });
        return;
      }

      res.json({
        ok: true,
        status: 'written',
        revision: result.revision,
        updatedAt: result.updatedAt ?? draft.updatedAt,
      });
    })
  );

  // Dynamic Challenge Library: Toggle favorite bookmark
  app.patch(
    '/api/dynamic-challenges/library/:challengeId/favorite',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      if (typeof body.favorite !== 'boolean') {
        res.status(400).json({ error: 'Field "favorite" must be a boolean.' });
        return;
      }

      const result = await store.setChallengeFavorite(uid, challengeId, body.favorite);
      if (result.status === 'deleted') {
        sendChallengeDeletedResponse(res);
        return;
      }
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Saved challenge not found.' });
        return;
      }
      if (result.status === 'forbidden' || !result.entry) {
        res.status(403).json({ error: 'You do not have access to this saved challenge.' });
        return;
      }

      res.json({
        ok: true,
        favorite: result.entry.favorite,
        entry: summarizeSavedChallengeEntry(result.entry),
      });
    })
  );

  // Dynamic Challenge Library: Delete saved challenge (preserves historical dynamicStats integrity)
  app.delete(
    '/api/dynamic-challenges/library/:challengeId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(
        `library:${uid}`,
        config.rateLimitLibraryPerMin,
        60_000
      );
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many library requests. Please wait a moment.' });
        return;
      }

      const challengeId = sanitizeText(req.params.challengeId, 64);
      if (!UUID_REGEX.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID format.' });
        return;
      }

      const status = await store.deleteSavedChallenge(uid, challengeId);
      if (status === 'not_found') {
        res.status(404).json({ error: 'Saved challenge not found.' });
        return;
      }
      if (status === 'forbidden') {
        res.status(403).json({ error: 'You do not have access to this saved challenge.' });
        return;
      }

      res.json({ ok: true, deleted: true, challengeId });
    })
  );

  // Dynamic Challenge Mode: Server-authoritative progressive hint reveal
  app.post(
    '/api/dynamic-challenges/:sessionId/hints',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({
          error: 'Invalid challenge session ID format.',
          errorCode: 'invalid_session_id',
          recoverableSession: true,
          attemptConsumed: false,
          answerPreserved: true,
        });
        return;
      }

      const idem = await beginJsonIdempotency(
        `dynamic-hint:${actor.subjectKey}:${sessionId}`,
        req,
        res
      );
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(
          `hint:${actor.subjectKey}`,
          config.rateLimitHintPerMin,
          60_000
        );
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({ error: 'Too many hint requests. Please wait a moment.' });
          return;
        }

        if (!actor.uid) {
          const guestSession = await store
            .getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
            .catch(() => null);
          if (guestSession && !isGuestSampleDynamicChallengeId(guestSession.challengeId)) {
            res.status(403).json({
              error: SIGN_UP_TO_UNLOCK_LABEL,
              errorCode: 'guest_access_locked',
            });
            return;
          }
        }

        const result = await store.revealDynamicHint(sessionId, actor.ownerType, actor.ownerId);
        if (result.status === 'deleted') {
          sendChallengeDeletedResponse(res);
          return;
        }
        if (result.status === 'not_found' || result.status === 'expired') {
          res.status(result.status === 'expired' ? 410 : 404).json({
            error:
              result.status === 'expired'
                ? 'Your security session timed out. Resume this saved challenge to continue without losing progress.'
                : 'Challenge session does not exist. Start or resume a challenge.',
            errorCode: result.status === 'expired' ? 'session_expired' : 'session_not_found',
            recoverableSession: true,
            attemptConsumed: false,
            answerPreserved: true,
          });
          return;
        }
        if (result.status === 'forbidden') {
          res.status(403).json({ error: 'You do not have access to this challenge session.' });
          return;
        }

        if (result.status === 'ok' && actor.uid) {
          const session = await store
            .getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
            .catch(() => null);
          if (session?.challengeId && !session.isReplay && session.runMode !== 'replay') {
            await store
              .recordSavedChallengeHintReveal(
                actor.uid,
                session.challengeId,
                result.hintsRevealed ?? 0
              )
              .catch(() => {});
          }
        }

        const payload = {
          sessionId,
          hintsTotal: 3,
          hintsRevealed: result.hintsRevealed ?? 0,
          revealedHints: result.revealedHints ?? [],
          hintPenalty: result.hintPenalty ?? 0,
          locked: result.status === 'locked',
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  // Dynamic Challenge Mode: Atomic answer submission & evaluation
  app.post(
    '/api/dynamic-challenges/:sessionId/submit',
    optionalAuth,
    asyncHandler(async (req, res) => {
    const actor = resolveActor(req);
    const sessionId = sanitizeText(req.params.sessionId, 64);
    if (!UUID_REGEX.test(sessionId)) {
      res.status(400).json({
        error: 'Invalid challenge session ID format.',
        errorCode: 'invalid_session_id',
        recoverableSession: true,
        attemptConsumed: false,
        answerPreserved: true,
      });
      return;
    }

    const idem = await beginJsonIdempotency(
      `dynamic-submit:${actor.subjectKey}:${sessionId}`,
      req,
      res
    );
    if (idem.handled) return;

    let committedIdem = false;
    try {
    const rl = await store.consumeRateLimit(
      `eval:${actor.subjectKey}`,
      config.rateLimitEvalPerMin,
      60_000
    );
    if (!rl.allowed) {
      metrics.rateLimitBlocked += 1;
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error: `Rate limit exceeded. Wait ${rl.retryAfterSeconds}s before submitting again.`,
      });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawAnswers =
      body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
        ? (body.answers as Record<string, unknown>)
        : null;
    const rawTextAnswer = sanitizeText(body.answer ?? '', config.maxAnswerChars);
    const hasSelectionPayload = Boolean(
      rawAnswers &&
        Object.values(rawAnswers).some((val) =>
          Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
        )
    );
    if (!hasSelectionPayload && !rawTextAnswer) {
      res.status(400).json({ error: 'Select or provide at least one investigation answer.' });
      return;
    }

    if (!actor.uid) {
      const guestSession = await store
        .getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
        .catch(() => null);
      if (guestSession && !isGuestSampleDynamicChallengeId(guestSession.challengeId)) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
        });
        return;
      }
    }

    // Atomic state transition: active|failed|stale-grading -> grading (with lockId)
    const lockResult = await store.beginSessionGrading(
      sessionId,
      actor.ownerType,
      actor.ownerId,
      config.maxGradingRetries,
      config.gradingLockTtlMs
    );

    if (lockResult.status === 'deleted') {
      sendChallengeDeletedResponse(res);
      return;
    }
    if (lockResult.status === 'not_found') {
      res.status(404).json({
        error: 'Challenge session does not exist. Start or resume a challenge.',
        errorCode: 'session_not_found',
        recoverableSession: true,
        attemptConsumed: false,
        answerPreserved: true,
      });
      return;
    }
    if (lockResult.status === 'expired') {
      res.status(410).json({
        error:
          'Your security session timed out. Resume this saved challenge to continue without losing your answer or an attempt.',
        errorCode: 'session_expired',
        recoverableSession: true,
        attemptConsumed: false,
        answerPreserved: true,
      });
      return;
    }
    if (lockResult.status === 'forbidden') {
      res.status(403).json({ error: 'You do not have access to this challenge session.' });
      return;
    }
    if (lockResult.status === 'already_completed' && lockResult.cachedEvaluation) {
      const dynamicStats = await store.getDynamicStats(actor.subjectKey);
      res.json({ ...lockResult.cachedEvaluation, dynamicStats });
      return;
    }
    if (lockResult.status === 'in_progress') {
      res.status(409).json({ error: 'This submission is already being evaluated. Please wait.' });
      return;
    }
    if (lockResult.status === 'retry_exhausted') {
      res.status(429).json({
        error: 'Maximum evaluation retry attempts exceeded for this session. Start a new challenge.',
      });
      return;
    }

    const session = lockResult.session!;
    const lockId = lockResult.lockId!;

    if (!hasSelectionGradingTasks(session)) {
      await store
        .failSessionGrading(session.sessionId, actor.ownerType, actor.ownerId, lockId, {
          countAsRetry: false,
        })
        .catch(() => {});
      res.status(400).json({
        error:
          'This Dynamic Challenge does not have valid selection-based investigation tasks. Generate a new selection-based challenge.',
        errorCode: 'selection_tasks_required',
        attemptConsumed: false,
        answerPreserved: true,
      });
      return;
    }

    const sanitizedAnswers = sanitizeDynamicAnswersMap(session.investigationFields!, rawAnswers);
    const hasAtLeastOneSelection = Object.values(sanitizedAnswers).some((val) =>
      Array.isArray(val) ? val.length > 0 : typeof val === 'string' && val.trim().length > 0
    );
    if (!hasAtLeastOneSelection) {
      await store
        .failSessionGrading(session.sessionId, actor.ownerType, actor.ownerId, lockId, {
          countAsRetry: false,
        })
        .catch(() => {});
      res.status(400).json({
        error: 'Select at least one answer option before submitting.',
        errorCode: 'empty_selection_submission',
        attemptConsumed: false,
        answerPreserved: true,
      });
      return;
    }

    try {
      const maxAttempts = session.maxAttempts ?? config.maxDynamicAttempts;

      // Deterministic server-side grading — ZERO Gemini API calls and ZERO token usage.
      const deterministic = gradeDynamicSelectionSubmission({
        investigationFields: session.investigationFields!,
        gradingRules: session.gradingRules!,
        submittedAnswers: sanitizedAnswers,
        passingScorePercent: DYNAMIC_PASSING_SCORE_PERCENT,
      });

      const clampedPercent = deterministic.scorePercent;
      const resultStatus: EvaluationResultStatus = deterministic.resultStatus;
      const isCorrect = deterministic.correct;

      const grossScore = Math.round((clampedPercent / 100) * session.maxScore);
      const hintPenalty = session.hintsRevealed * HINT_PENALTY_POINTS;
      const finalScore = grossScore > 0 ? Math.max(0, grossScore - hintPenalty) : 0;
      const prevBest = session.bestPointsAwarded ?? 0;
      const deltaAwarded = Math.max(0, finalScore - prevBest);
      const isFinal = Boolean(isCorrect);
      const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
      const submittedAnswerSummary =
        formatDynamicSelectionSummary(session.investigationFields!, sanitizedAnswers) ||
        rawTextAnswer ||
        'Selection submission';

      const evaluation: DynamicEvaluationPayload = {
        sessionId: session.sessionId,
        resultStatus,
        correct: isCorrect,
        scorePercent: clampedPercent,
        passingScorePercent: deterministic.passingScorePercent,
        ...(deterministic.criticalGateFailed
          ? {
              criticalGateFailed: true,
              criticalRequirementsFailed: deterministic.criticalRequirementsFailed,
            }
          : {}),
        fieldResults: deterministic.fieldResults,
        score: isReplay ? finalScore : Math.max(prevBest, finalScore),
        pointsAwarded: isReplay ? 0 : deltaAwarded,
        maxScore: session.maxScore,
        hintsUsed: session.hintsRevealed,
        hintPenalty,
        feedback: deterministic.feedback,
        whatYouGotRight: deterministic.whatYouGotRight,
        whatYouMissed: deterministic.whatYouMissed,
        rubricBreakdown: deterministic.rubricBreakdown,
        keyPointsCovered: deterministic.keyPointsCovered,
        keyPointsMissed: deterministic.keyPointsMissed,
        recommendedNextSteps: deterministic.recommendedNextSteps,
        attemptsUsed: 0,
        maxAttempts,
        attemptsRemaining: 0,
        canRetry: !isFinal,
        completed: isFinal,
        gaveUp: false,
        isReplay,
        unrankedPractice: isReplay,
        solutionBreakdown: isFinal ? buildSessionSolutionBreakdown(session) : null,
        alreadySubmitted: false,
      };

      const committed = await store.completeSessionGrading(
        session.sessionId,
        actor.ownerType,
        actor.ownerId,
        lockId,
        evaluation
      );
      if (!committed) {
        if (actor.uid && session.challengeId) {
          const isDeleted = await store.isSavedChallengeDeleted(actor.uid, session.challengeId);
          if (isDeleted) {
            sendChallengeDeletedResponse(res);
            return;
          }
        }
        res.status(409).json({ error: 'Submission grading lock expired before completion. Please retry.' });
        return;
      }
      let completionProof: string | undefined;
      if (actor.uid && session.challengeId) {
        if (!isReplay && isFinal) {
          try {
            completionProof = signCompletionProof(actor.uid, session.challengeId, config);
          } catch {
            completionProof = undefined;
          }
        }
        await store
          .recordSavedChallengeAttempt({
            uid: actor.uid,
            challengeId: session.challengeId,
            sessionId: session.sessionId,
            runMode: isReplay ? 'replay' : 'primary',
            attemptNumber: 0,
            submittedAnswer: submittedAnswerSummary,
            evaluation,
            isFinal,
            gaveUp: false,
          })
          .catch((syncErr) => {
            logger.warn('dynamic_library_attempt_sync_failed', {
              requestId: req.requestId,
              uid: actor.uid,
              challengeId: session.challengeId,
              reason: syncErr instanceof Error ? syncErr.message : 'Unknown error',
            });
          });
      }
      const dynamicStats = await store.getDynamicStats(actor.subjectKey);
      const responsePayload = {
        ...evaluation,
        dynamicStats,
        ...(completionProof ? { completionProof } : {}),
      };
      if (idem.compositeKey) {
        idempotency.commit(idem.compositeKey, 200, responsePayload);
        committedIdem = true;
      }
      res.json(responsePayload);
    } catch (err) {
      await store
        .failSessionGrading(session.sessionId, actor.ownerType, actor.ownerId, lockId, {
          countAsRetry: false,
        })
        .catch(() => {});

      logger.error('dynamic_submit_route_error', {
        requestId: req.requestId,
        sessionId,
        actorType: actor.ownerType,
        error: err instanceof Error ? err.message : 'Unknown deterministic grading error',
      });

      res.status(500).json({
        error: 'Unable to grade your submission right now. Your selections are preserved; please try again.',
        errorCode: 'deterministic_grading_error',
        retryable: true,
        attemptConsumed: false,
        answerPreserved: true,
      });
    }
    } finally {
      if (idem.compositeKey && !committedIdem) {
        idempotency.release(idem.compositeKey);
      }
    }
    })
  );

  // Dynamic Challenge Mode: Give up and reveal official server-grounded solution debrief
  app.post(
    '/api/dynamic-challenges/:sessionId/give-up',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({
          error: 'Invalid challenge session ID format.',
          errorCode: 'invalid_session_id',
          recoverableSession: true,
          attemptConsumed: false,
          answerPreserved: true,
        });
        return;
      }

      const idem = await beginJsonIdempotency(
        `dynamic-giveup:${actor.subjectKey}:${sessionId}`,
        req,
        res
      );
      if (idem.handled) return;

      let committedIdem = false;
      try {
        const rl = await store.consumeRateLimit(
          `giveup:${actor.subjectKey}`,
          30,
          60_000
        );
        if (!rl.allowed) {
          metrics.rateLimitBlocked += 1;
          res.setHeader('Retry-After', String(rl.retryAfterSeconds));
          res.status(429).json({ error: 'Too many requests. Please wait a moment.' });
          return;
        }

        if (!actor.uid) {
          const guestSession = await store
            .getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
            .catch(() => null);
          if (guestSession && !isGuestSampleDynamicChallengeId(guestSession.challengeId)) {
            res.status(403).json({
              error: SIGN_UP_TO_UNLOCK_LABEL,
              errorCode: 'guest_access_locked',
            });
            return;
          }
        }

        const result = await store.giveUpDynamicSession(sessionId, actor.ownerType, actor.ownerId);
        if (result.status === 'deleted') {
          sendChallengeDeletedResponse(res);
          return;
        }
        if (result.status === 'not_found') {
          res.status(404).json({
            error: 'Challenge session does not exist. Start or resume a challenge.',
            errorCode: 'session_not_found',
            recoverableSession: true,
            attemptConsumed: false,
            answerPreserved: true,
          });
          return;
        }
        if (result.status === 'expired') {
          res.status(410).json({
            error:
              'Your security session timed out. Resume this saved challenge to continue without losing progress.',
            errorCode: 'session_expired',
            recoverableSession: true,
            attemptConsumed: false,
            answerPreserved: true,
          });
          return;
        }
        if (result.status === 'forbidden') {
          res.status(403).json({ error: 'You do not have access to this challenge session.' });
          return;
        }
        if (result.status === 'in_progress') {
          res.status(409).json({ error: 'Submission is currently being graded. Please wait a moment.' });
          return;
        }

        let completionProof: string | undefined;
        let persistedDraftRevision: number | undefined;
        let draftPersisted = false;
        let draftConflict = false;
        let conflictExistingDraft: SavedInvestigationDraft | null = null;
        const incomingDraft =
          req.body && typeof req.body === 'object' && 'draftState' in req.body
            ? sanitizeDraftPayload(
                (req.body as { draftState?: unknown }).draftState,
                config.maxAnswerChars
              )
            : null;
        if (actor.uid && result.evaluation) {
          const session = await store
            .getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
            .catch(() => null);
          if (session?.challengeId) {
            const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
            if (!isReplay && (result.evaluation.completed || result.evaluation.gaveUp)) {
              try {
                completionProof = signCompletionProof(actor.uid, session.challengeId, config);
              } catch {
                completionProof = undefined;
              }
            }
            if (incomingDraft) {
              const draftToPersist =
                isReplay || result.evaluation.completed || result.evaluation.gaveUp
                  ? { ...incomingDraft, completed: true }
                  : incomingDraft;
              const draftSave = await store
                .saveChallengeDraft(actor.uid, session.challengeId, draftToPersist, {
                  ...(typeof incomingDraft.revision === 'number'
                    ? { expectedRevision: incomingDraft.revision }
                    : {}),
                })
                .catch(() => null);
              if (draftSave?.status === 'deleted') {
                sendChallengeDeletedResponse(res);
                return;
              }
              if (draftSave?.status === 'ok') {
                draftPersisted = true;
                if (typeof draftSave.revision === 'number') {
                  persistedDraftRevision = draftSave.revision;
                }
              } else if (draftSave?.status === 'conflict') {
                draftConflict = true;
                if (typeof draftSave.revision === 'number') {
                  persistedDraftRevision = draftSave.revision;
                }
                conflictExistingDraft = draftSave.existingDraft ?? null;
              }
            }
            if (!result.evaluation.alreadySubmitted) {
              await store
                .recordSavedChallengeAttempt({
                  uid: actor.uid,
                  challengeId: session.challengeId,
                  sessionId,
                  runMode: isReplay ? 'replay' : 'primary',
                  attemptNumber: session.attemptsUsed ?? 0,
                  submittedAnswer: incomingDraft?.answer ?? '',
                  evaluation: result.evaluation,
                  isFinal: true,
                  gaveUp: true,
                })
                .catch(() => {});
            }
          }
        }

        const dynamicStats = await store.getDynamicStats(actor.subjectKey);
        const payload = {
          ...result.evaluation,
          dynamicStats,
          ...(completionProof ? { completionProof } : {}),
          ...(typeof persistedDraftRevision === 'number'
            ? { draftRevision: persistedDraftRevision }
            : {}),
          ...(draftPersisted ? { draftPersisted: true } : {}),
          ...(draftConflict
            ? { draftConflict: true, existingDraft: conflictExistingDraft }
            : {}),
        };
        if (idem.compositeKey) {
          idempotency.commit(idem.compositeKey, 200, payload);
          committedIdem = true;
        }
        res.json(payload);
      } finally {
        if (idem.compositeKey && !committedIdem) {
          idempotency.release(idem.compositeKey);
        }
      }
    })
  );

  // Dynamic Challenge Mode: Replay an owned active or completed session (works for guests & unsaved sessions, 0 Gemini calls)
  app.post(
    '/api/dynamic-challenges/:sessionId/replay',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({
          error: 'Invalid challenge session ID format.',
          errorCode: 'invalid_session_id',
        });
        return;
      }

      const rl = await store.consumeRateLimit(`replay:${actor.subjectKey}`, 30, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many replay requests. Please wait a moment.' });
        return;
      }

      const existing = await store.getDynamicSessionById(
        sessionId,
        actor.ownerType,
        actor.ownerId
      );
      if (!existing) {
        res.status(404).json({
          error:
            'This challenge session has expired or is no longer available. Start a new challenge or replay from your Challenge Library.',
          errorCode: 'session_not_found',
        });
        return;
      }
      if (!actor.uid && !isGuestSampleDynamicChallengeId(existing.challengeId)) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
        });
        return;
      }

      const now = Date.now();
      const rawReplayHints = Array.isArray(existing.hints) ? existing.hints : [];
      const safeReplayHints: [string, string, string] = [
        rawReplayHints[0] ?? 'Review the primary evidence artifacts for initial anomalies.',
        rawReplayHints[1] ??
          'Correlate timestamps, identities, and configuration changes across artifacts.',
        rawReplayHints[2] ??
          'Focus on the root cause and concrete containment steps supported by the logs.',
      ];

      const replaySession: DynamicChallengeSession = {
        ...existing,
        sessionId: crypto.randomUUID(),
        runMode: 'replay',
        isReplay: true,
        createdAt: now,
        expiresAt: now + config.dynamicSessionTtlMs,
        hints: safeReplayHints,
        hintsRevealed: 0,
        attemptsUsed: 0,
        bestPointsAwarded: 0,
        gaveUp: false,
        status: 'active',
        gradingStartedAt: null,
        gradingLockExpiresAt: null,
        gradingLockId: null,
        retryCount: 0,
        cachedEvaluation: null,
      };

      try {
        await store.createDynamicSession(replaySession);
      } catch (err) {
        if (err instanceof ChallengeDeletedError) {
          sendChallengeDeletedResponse(res);
          return;
        }
        throw err;
      }
      let replayDraftState: SavedInvestigationDraft | null = null;
      if (actor.ownerType === 'user' && existing.challengeId) {
        await store
          .recordSavedChallengeReplayStart(
            actor.ownerId,
            existing.challengeId,
            replaySession.sessionId
          )
          .catch(() => {});
        const updatedLookup = await store
          .getSavedChallengeForOwner(actor.ownerId, existing.challengeId)
          .catch(() => null);
        if (updatedLookup?.status === 'ok' && updatedLookup.entry) {
          replayDraftState = resolveEffectiveDynamicDraft(updatedLookup.entry);
        }
      }

      res.json({
        challenge: buildPublicChallengePayload(replaySession, {
          savedToLibrary: Boolean(existing.challengeId),
        }),
        ...(replayDraftState ? { draftState: replayDraftState } : {}),
      });
    })
  );

  function formatTopologyForTutor(topology: {
    summary?: string;
    nodes?: Array<{ id: string; label: string; role?: string; zone?: string; ip?: string; status?: string }>;
    links?: Array<{ from: string; to: string; label?: string }>;
  } | null | undefined): string | null {
    if (!topology) return null;
    const parts: string[] = [];
    if (topology.summary) {
      parts.push(`Summary: ${sanitizeText(topology.summary, 280)}`);
    }
    if (topology.nodes && topology.nodes.length > 0) {
      parts.push(
        `Nodes: ${topology.nodes
          .slice(0, 14)
          .map((n) => {
            const meta = [n.role, n.zone, n.ip, n.status].filter(Boolean).join(', ');
            return `${n.label} [${n.id}]${meta ? ` (${meta})` : ''}`;
          })
          .join('; ')}`
      );
    }
    if (topology.links && topology.links.length > 0) {
      parts.push(
        `Links: ${topology.links
          .slice(0, 16)
          .map((l) => `${l.from} -> ${l.to}${l.label ? ` (${l.label})` : ''}`)
          .join('; ')}`
      );
    }
    return parts.length > 0 ? parts.join('\n') : null;
  }

  // AI Assistant Context-Aware & General-Purpose Chat (Global + Dynamic + Campaign Rooms 1-10 + Academy)
  app.post(
    '/api/tutor/chat',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
      const body = (req.body ?? {}) as Record<string, unknown>;

      const challengeType = body.challengeType;
      if (
        challengeType !== 'general' &&
        challengeType !== 'dynamic' &&
        challengeType !== 'campaign' &&
        challengeType !== 'academy'
      ) {
        res
          .status(400)
          .json({
            error:
              'Invalid challengeType. Must be "general", "dynamic", "campaign", or "academy".',
          });
        return;
      }

      const rawQuestion = sanitizeText(body.question, 1200);
      if (rawQuestion.length < 1) {
        res.status(400).json({ error: 'Question cannot be empty.' });
        return;
      }
      const strippedQuestion = rawQuestion
        .replace(/<UNTRUSTED_PLAYER_NOTES>[\s\S]*?<\/UNTRUSTED_PLAYER_NOTES>/gi, '[EXCLUDED_PLAYER_NOTES]')
        .replace(/<UNTRUSTED_PLAYER_DRAFT>[\s\S]*?<\/UNTRUSTED_PLAYER_DRAFT>/gi, '[EXCLUDED_PLAYER_DRAFT]');
      const question = redactSensitiveUserContent(strippedQuestion).redacted;

      const wantsStream = body.stream !== false;

      const clientProgress =
        body.clientProgress && typeof body.clientProgress === 'object' && !Array.isArray(body.clientProgress)
          ? (body.clientProgress as Record<string, unknown>)
          : {};
      // Data minimization: NEVER transmit player investigation notes or answer drafts
      // unless the user explicitly opted in for this request via boolean allowlist flags.
      const includeNotes = body.includeNotes === true;
      const includeAnswerDraft = body.includeAnswerDraft === true;
      const suppliedRawNotes = sanitizeText(clientProgress.notes ?? body.notes, 2500);
      const suppliedRawDraft = sanitizeText(clientProgress.answerDraft ?? body.answerDraft, 3000);
      const rawNotes = includeNotes ? suppliedRawNotes : '';
      const rawAnswerDraft = includeAnswerDraft ? suppliedRawDraft : '';
      let playerNotes = rawNotes ? redactSensitiveUserContent(rawNotes).redacted : '';
      let playerAnswerDraft = rawAnswerDraft
        ? redactSensitiveUserContent(rawAnswerDraft).redacted
        : '';

      // Strict allowlist: limit recent conversation history to 10 turns, redact BOTH user & assistant turns,
      // strip embedded note/draft tags, and exclude/scrub prior opted-in turns when opt-in is unchecked.
      const stripExcludedFragments = (text: string, excludeText: string, placeholder: string): string => {
        if (!excludeText || excludeText.trim().length < 12) return text;
        let next = text;
        const lines = excludeText
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.length >= 12)
          .sort((a, b) => b.length - a.length)
          .slice(0, 12);
        for (const fragment of lines) {
          if (next.includes(fragment)) {
            next = next.split(fragment).join(placeholder);
          }
        }
        return next;
      };

      const rawHistory = Array.isArray(body.history) ? body.history : [];
      const history: TutorHistoryTurn[] = [];
      for (const item of rawHistory.slice(-10)) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        if ((rec.sharedNotes === true && !includeNotes) || (rec.sharedAnswerDraft === true && !includeAnswerDraft)) {
          continue;
        }
        const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
        const rawText = sanitizeText(rec.text, 1200);
        if (role && rawText) {
          let cleaned = rawText
            .replace(/<UNTRUSTED_PLAYER_NOTES>[\s\S]*?<\/UNTRUSTED_PLAYER_NOTES>/gi, '[EXCLUDED_PLAYER_NOTES]')
            .replace(/<UNTRUSTED_PLAYER_DRAFT>[\s\S]*?<\/UNTRUSTED_PLAYER_DRAFT>/gi, '[EXCLUDED_PLAYER_DRAFT]');
          if (!includeNotes && suppliedRawNotes) {
            cleaned = stripExcludedFragments(cleaned, suppliedRawNotes, '[EXCLUDED_PLAYER_NOTES]');
          }
          if (!includeAnswerDraft && suppliedRawDraft) {
            cleaned = stripExcludedFragments(cleaned, suppliedRawDraft, '[EXCLUDED_PLAYER_DRAFT]');
          }
          const text = redactSensitiveUserContent(cleaned).redacted;
          if (text.trim()) {
            history.push({ role, text });
          }
        }
      }

      let rawSelectedEvidenceRequest: { artifactId: string; lineNumber?: number } | null = null;
      if (body.selectedEvidence && typeof body.selectedEvidence === 'object' && !Array.isArray(body.selectedEvidence)) {
        const sel = body.selectedEvidence as Record<string, unknown>;
        const artifactId = sanitizeText(sel.artifactId, 64);
        if (artifactId) {
          const lineNumRaw = Number(sel.lineNumber);
          rawSelectedEvidenceRequest = {
            artifactId,
            lineNumber:
              Number.isInteger(lineNumRaw) && lineNumRaw >= 1 && lineNumRaw <= 100_000
                ? lineNumRaw
                : undefined,
          };
        }
      }
      let selectedEvidence: TutorSelectedEvidenceContext | null = null;

      let threadKey = '';
      let challengeTitle = '';
      let domain = '';
      let difficulty: ChallengeDifficulty = 'Easy';
      let severity: 'Low' | 'Medium' | 'High' | 'Critical' | undefined;
      let briefing = '';
      let objective = '';
      let visibleQuestions: string[] = [];
      let evidence: TutorEvidenceArtifactContext[] = [];
      let topologySummary: string | null = null;
      let revealedHints: string[] = [];
      let attemptsUsed: number | undefined;
      let maxAttempts: number | undefined;
      let latestFeedback: {
        resultStatus?: GeminiResultStatus;
        scorePercent?: number;
        feedback?: string;
        whatYouGotRight?: string[];
        whatYouMissed?: string[];
        recommendedNextSteps?: string[];
      } | null = null;
      let isCompleted = false;
      let postCompletionSolution: string | undefined;
      let postCompletionSteps: string[] | undefined;
      let postCompletionRecommendations: string[] | undefined;

      if (challengeType === 'general') {
        threadKey = 'global:assistant';
        challengeTitle = 'AI Assistant';
        domain = 'General';
        difficulty = 'Easy';
        briefing = '';
        objective = '';
        visibleQuestions = [];
        evidence = [];
        topologySummary = null;
        revealedHints = [];
        selectedEvidence = null;
        playerNotes = '';
        playerAnswerDraft = '';
        isCompleted = false;
      } else if (challengeType === 'dynamic') {
        const rawSessionId = sanitizeText(body.sessionId, 80);
        const sessionId =
          rawSessionId.startsWith('review-') ||
          rawSessionId.startsWith('fs-') ||
          rawSessionId.startsWith('sync-')
            ? ''
            : rawSessionId;
        const challengeId = sanitizeText(body.challengeId, 64);
        if (!sessionId && !challengeId) {
          res.status(400).json({ error: 'A valid sessionId or challengeId is required.' });
          return;
        }
        if (sessionId && !UUID_REGEX.test(sessionId)) {
          res.status(400).json({ error: 'Invalid sessionId format.' });
          return;
        }
        if (challengeId && !UUID_REGEX.test(challengeId)) {
          res.status(400).json({ error: 'Invalid challengeId format.' });
          return;
        }

        const session = sessionId
          ? await store.getDynamicSessionById(sessionId, actor.ownerType, actor.ownerId)
          : null;

        let savedOwnerLookup: Awaited<ReturnType<PersistenceStore['getSavedChallengeForOwner']>> | null =
          null;
        const resolvedChallengeId = session?.challengeId ?? (challengeId || undefined);
        if (actor.uid && resolvedChallengeId) {
          savedOwnerLookup = await store.getSavedChallengeForOwner(actor.uid, resolvedChallengeId);
          if (savedOwnerLookup.status === 'deleted') {
            sendChallengeDeletedResponse(res);
            return;
          }
        }

        if (
          !session &&
          actor.uid &&
          resolvedChallengeId &&
          (!savedOwnerLookup || savedOwnerLookup.status === 'not_found') &&
          typeof body.sealedScenario === 'string' &&
          body.sealedScenario.trim().length > 0
        ) {
          try {
            const rehydrated = await rehydrateFromRequestBody({
              uid: actor.uid,
              challengeId: resolvedChallengeId,
              body,
              forceUnfinished: false,
            });
            if (rehydrated) {
              if (rehydrated.status === 'deleted') {
                sendChallengeDeletedResponse(res);
                return;
              }
              savedOwnerLookup = rehydrated;
            }
          } catch (err) {
            if (err instanceof InvalidSealedScenarioError) {
              logSealedScenarioRejected(req, actor.uid, resolvedChallengeId, err);
              res
                .status(err.code === 'sealed_scenario_auth_failed' ? 403 : 400)
                .json({ error: err.message, errorCode: err.code });
              return;
            }
            throw err;
          }
        }

        if (!session && savedOwnerLookup?.status === 'forbidden') {
          res.status(403).json({ error: 'You do not have access to this challenge.' });
          return;
        }

        const savedScenario = savedOwnerLookup?.status === 'ok' ? savedOwnerLookup.scenario : undefined;
        const savedEntry = savedOwnerLookup?.status === 'ok' ? savedOwnerLookup.entry : undefined;

        if (!session && !savedScenario) {
          res.status(404).json({ error: 'Challenge context not found or expired.' });
          return;
        }

        if (!actor.uid && !isGuestSampleDynamicChallengeId(session?.challengeId ?? challengeId)) {
          res.status(403).json({
            error: SIGN_UP_TO_UNLOCK_LABEL,
            errorCode: 'guest_access_locked',
          });
          return;
        }

        if (session) {
          const isReplay = Boolean(session.isReplay || session.runMode === 'replay');
          const completedBySession =
            session.status === 'completed' ||
            Boolean(session.gaveUp) ||
            Boolean(session.cachedEvaluation?.completed);
          const completedByLibrary =
            !isReplay &&
            Boolean(
              savedEntry &&
                (savedEntry.solved ||
                  savedEntry.gaveUp ||
                  savedEntry.solutionUnlocked ||
                  savedEntry.status === 'completed')
            );
          isCompleted = completedBySession || completedByLibrary;
          challengeTitle = session.title;
          domain = session.domain;
          difficulty = session.difficulty;
          severity = session.severity;
          briefing = session.briefing;
          objective = session.objective;
          visibleQuestions =
            Array.isArray(session.investigationFields) && session.investigationFields.length > 0
              ? stripPrivateDynamicFieldData(session.investigationFields).map(
                  (f: DynamicInvestigationField) => {
                    const opts = f.options.map((o) => o.label).join(' | ');
                    const selGuide =
                      f.type === 'multi_select'
                        ? `multi_select (select ${f.expectedSelectionCount})`
                        : 'single_select (select 1)';
                    return `${f.label} [${selGuide}]: ${f.prompt} Options: ${opts}`;
                  }
                )
              : [];
          evidence = session.evidence.map((e) => ({
            id: e.id,
            label: e.label,
            category: e.category,
            formatHint: e.formatHint,
            content: e.content,
          }));
          topologySummary = formatTopologyForTutor(session.topology);
          const hintsCount = Math.min(3, Math.max(0, session.hintsRevealed ?? 0));
          revealedHints = session.hints.slice(0, hintsCount);
          const evalSource = session.cachedEvaluation ?? savedEntry?.latestEvaluation ?? null;
          if (evalSource) {
            latestFeedback = {
              resultStatus: evalSource.resultStatus,
              scorePercent: evalSource.scorePercent,
              feedback: evalSource.feedback,
              whatYouGotRight: evalSource.whatYouGotRight ?? evalSource.keyPointsCovered,
              whatYouMissed: evalSource.whatYouMissed ?? evalSource.keyPointsMissed,
              recommendedNextSteps: evalSource.recommendedNextSteps,
            };
          }
          if (isCompleted) {
            postCompletionSolution = session.expectedAnswer;
            postCompletionSteps =
              session.stepByStepExplanation && session.stepByStepExplanation.length > 0
                ? session.stepByStepExplanation
                : [session.explanation];
            postCompletionRecommendations = session.defensiveRecommendations ?? [];
          }
          threadKey = `dynamic:${session.challengeId ?? session.sessionId}`;
        } else if (savedScenario && savedEntry) {
          isCompleted = Boolean(
            savedEntry.solved ||
              savedEntry.gaveUp ||
              savedEntry.solutionUnlocked ||
              savedEntry.status === 'completed'
          );
          challengeTitle = savedScenario.title;
          domain = savedScenario.domain;
          difficulty = savedScenario.difficulty;
          severity = savedScenario.severity;
          briefing = savedScenario.briefing;
          objective = savedScenario.objective;
          visibleQuestions =
            Array.isArray(savedScenario.investigationFields) &&
            savedScenario.investigationFields.length > 0
              ? stripPrivateDynamicFieldData(savedScenario.investigationFields).map(
                  (f: DynamicInvestigationField) => {
                    const opts = f.options.map((o) => o.label).join(' | ');
                    const selGuide =
                      f.type === 'multi_select'
                        ? `multi_select (select ${f.expectedSelectionCount})`
                        : 'single_select (select 1)';
                    return `${f.label} [${selGuide}]: ${f.prompt} Options: ${opts}`;
                  }
                )
              : [];
          evidence = savedScenario.evidence.map((e) => ({
            id: e.id,
            label: e.label,
            category: e.category,
            formatHint: e.formatHint,
            content: e.content,
          }));
          topologySummary = formatTopologyForTutor(savedScenario.topology);
          const hintsCount = Math.min(3, Math.max(0, savedEntry.hintsRevealed ?? 0));
          revealedHints = savedScenario.hints.slice(0, hintsCount);
          if (savedEntry.latestEvaluation) {
            latestFeedback = {
              resultStatus: savedEntry.latestEvaluation.resultStatus,
              scorePercent: savedEntry.latestEvaluation.scorePercent,
              feedback: savedEntry.latestEvaluation.feedback,
              whatYouGotRight:
                savedEntry.latestEvaluation.whatYouGotRight ??
                savedEntry.latestEvaluation.keyPointsCovered,
              whatYouMissed:
                savedEntry.latestEvaluation.whatYouMissed ??
                savedEntry.latestEvaluation.keyPointsMissed,
              recommendedNextSteps: savedEntry.latestEvaluation.recommendedNextSteps,
            };
          }
          if (isCompleted) {
            postCompletionSolution = savedScenario.expectedAnswer;
            postCompletionSteps =
              savedScenario.stepByStepExplanation && savedScenario.stepByStepExplanation.length > 0
                ? savedScenario.stepByStepExplanation
                : [savedScenario.explanation];
            postCompletionRecommendations = savedScenario.defensiveRecommendations ?? [];
          }
          threadKey = `dynamic:${savedScenario.challengeId}`;
        }
        } else if (challengeType === 'academy') {
          const academyChallengeId = sanitizeText(body.challengeId, 64);
          if (!academyChallengeId || !/^[a-z0-9-]{2,64}$/.test(academyChallengeId)) {
            res.status(400).json({ error: 'Invalid Academy challengeId.' });
            return;
          }
          const academyChallenge = getAcademyChallengeById(academyChallengeId);
          if (!academyChallenge) {
            res.status(404).json({ error: 'Training Academy challenge not found.' });
            return;
          }
          if (
            !canAccessAcademyChallenge({
              isAuthenticated: Boolean(actor.uid),
              orderInTopic: academyChallenge.orderInTopic,
            })
          ) {
            res.status(403).json({
              error: SIGN_UP_TO_UNLOCK_LABEL,
              errorCode: 'guest_access_locked',
              challengeId: academyChallenge.challengeId,
            });
            return;
          }
          const topicMeta = ACADEMY_TOPIC_BY_SLUG[academyChallenge.topicSlug];
          const rawProof =
            (body.solvedProof && typeof body.solvedProof === 'object'
              ? (body.solvedProof as Record<string, unknown>)
              : null) ??
            (clientProgress.solvedProof && typeof clientProgress.solvedProof === 'object'
              ? (clientProgress.solvedProof as Record<string, unknown>)
              : null);
          isCompleted = Boolean(rawProof?.academyCompleted === true);

          challengeTitle = academyChallenge.title;
          domain = topicMeta?.title ?? academyChallenge.topicSlug;
          difficulty = academyChallenge.difficulty;
          severity = academyChallenge.severity;
          briefing = academyChallenge.briefing;
          objective = academyChallenge.objective;
          visibleQuestions = academyChallenge.investigationFields.map((f) => {
            const rule = academyChallenge.gradingRules.find((r) => r.fieldId === f.id);
            const expectedCount =
              f.type === 'multi_select'
                ? Math.max(2, Array.isArray(rule?.canonicalAnswer) ? rule.canonicalAnswer.length : 2)
                : 1;
            const modeHint =
              f.type === 'multi_select'
                ? `Select ${expectedCount} options`
                : 'Select 1 option';
            const opts = f.options?.length
              ? ` [${modeHint} — Options: ${f.options.map((o) => o.label).join(' | ')}]`
              : '';
            return `${f.label}: ${f.prompt}${opts}`;
          });
          evidence = academyChallenge.evidence.map((e) => ({
            id: e.id,
            label: e.label,
            category: e.category,
            formatHint: e.formatHint,
            content: e.content,
          }));
          topologySummary = formatTopologyForTutor(academyChallenge.topology);
          const hintsCountRaw = Number(
            clientProgress.revealedHintsCount ?? body.revealedHintsCount ?? 0
          );
          const hintsCount = Number.isInteger(hintsCountRaw)
            ? Math.min(3, Math.max(0, hintsCountRaw))
            : 0;
          revealedHints = academyChallenge.hints.slice(0, hintsCount);
          if (isCompleted) {
            const canonicalSummary = academyChallenge.investigationFields
              .map((field) => {
                const val = academyChallenge.solution.canonicalAnswersByField[field.id];
                const labelById = new Map(field.options.map((o) => [o.id, o.label]));
                const formatted = Array.isArray(val)
                  ? val.map((id) => labelById.get(id) ?? id).join('; ')
                  : val
                    ? (labelById.get(val) ?? val)
                    : '';
                return formatted ? `${field.label}: ${formatted}` : null;
              })
              .filter(Boolean)
              .join('\n');
            postCompletionSolution = canonicalSummary
              ? `${academyChallenge.solution.rootCause}\n\nVerified Answers:\n${canonicalSummary}`
              : academyChallenge.solution.rootCause;
            postCompletionSteps = academyChallenge.solution.stepByStepWalkthrough;
            postCompletionRecommendations = academyChallenge.solution.remediationSteps;
          }
          threadKey = `academy:${academyChallenge.challengeId}`;
        } else {
        const roomId = Number(body.roomId);
        if (!Number.isInteger(roomId) || !CAMPAIGN_TUTOR_SPECS[roomId]) {
          res.status(400).json({ error: 'Invalid campaign roomId (expected integer 1-10).' });
          return;
        }
        if (!canAccessCampaignRoom({ isAuthenticated: Boolean(actor.uid), roomId })) {
          res.status(403).json({
            error: SIGN_UP_TO_UNLOCK_LABEL,
            errorCode: 'guest_access_locked',
            roomId,
          });
          return;
        }
        const spec = CAMPAIGN_TUTOR_SPECS[roomId];
        let verifiedOnServer = false;
        if (actor.uid) {
          const progress = await store.getUserProgress(actor.uid);
          if (progress?.completedRooms?.[roomId]?.verified === true) {
            verifiedOnServer = true;
          }
        }
        const rawProof = body.solvedProof ?? clientProgress.solvedProof;
        const guestProofToken =
          typeof body.completionProof === 'string'
            ? body.completionProof
            : rawProof && typeof rawProof === 'object' && !Array.isArray(rawProof)
              ? (rawProof as Record<string, unknown>).solutionProof
              : rawProof;
        const guestState = !actor.uid
          ? guestCampaignStates.get(resolveGuestCampaignSessionKey(req, roomId))
          : undefined;
        const verifiedGuestProof =
          !actor.uid &&
          (verifyGuestCampaignProof(guestProofToken, roomId, config).valid ||
            Boolean(guestState?.finalizedOutcome));
        isCompleted = actor.uid ? verifiedOnServer : verifiedGuestProof;

        challengeTitle = spec.title;
        domain = spec.domain;
        difficulty = spec.difficulty;
        briefing = spec.briefing;
        objective = spec.objective;
        visibleQuestions = spec.visibleQuestions;
        evidence = spec.visibleArtifacts;
        topologySummary = spec.topologySummary;
        const hintsCountRaw = Number(clientProgress.revealedHintsCount ?? body.revealedHintsCount ?? 0);
        const hintsCount = Number.isInteger(hintsCountRaw)
          ? Math.min(3, Math.max(0, hintsCountRaw))
          : 0;
        revealedHints = spec.hints.slice(0, hintsCount);

        if (isCompleted) {
          postCompletionSolution = spec.expectedSolution;
          postCompletionRecommendations = spec.remediationChecklist;
        }
        threadKey = `campaign:room-${roomId}`;
      }

      // Resolve selectedEvidence strictly against authoritative server-owned evidence artifacts
      // so untrusted client-supplied labels or spoofed excerpts are never forwarded to Gemini.
      if (rawSelectedEvidenceRequest && evidence.length > 0) {
        const matchedArtifact = evidence.find(
          (ev) =>
            ev.id.trim().toLowerCase() === rawSelectedEvidenceRequest!.artifactId.trim().toLowerCase()
        );
        if (matchedArtifact) {
          const lines = matchedArtifact.content.split(/\r?\n/);
          const safeLine =
            rawSelectedEvidenceRequest.lineNumber !== undefined &&
            rawSelectedEvidenceRequest.lineNumber >= 1 &&
            rawSelectedEvidenceRequest.lineNumber <= lines.length
              ? rawSelectedEvidenceRequest.lineNumber
              : undefined;
          let authoritativeExcerpt: string | undefined;
          if (safeLine !== undefined) {
            const lo = Math.max(0, safeLine - 3);
            const hi = Math.min(lines.length, safeLine + 2);
            authoritativeExcerpt = lines
              .slice(lo, hi)
              .map((line, idx) => `L${lo + idx + 1}: ${line}`)
              .join('\n');
          } else {
            authoritativeExcerpt = lines
              .slice(0, 8)
              .map((line, idx) => `L${idx + 1}: ${line}`)
              .join('\n');
          }
          selectedEvidence = {
            artifactId: matchedArtifact.id,
            label: matchedArtifact.label,
            category: matchedArtifact.category,
            formatHint: matchedArtifact.formatHint,
            lineNumber: safeLine,
            excerpt: authoritativeExcerpt.slice(0, 900) || undefined,
          };
        }
      }

      const tutorIdemScope = `tutor:${actor.subjectKey}:${threadKey}`;
      let tutorIdemCompositeKey: string | null = null;
      let tutorIdemCommitted = false;
      if (!wantsStream) {
        const idem = await beginJsonIdempotency(tutorIdemScope, req, res);
        if (idem.handled) return;
        tutorIdemCompositeKey = idem.compositeKey;
      } else {
        const rawTutorKey = extractIdempotencyKey(req);
        if (rawTutorKey) {
          const begun = idempotency.begin(tutorIdemScope, rawTutorKey);
          if (begun.status === 'completed') {
            const cached = begun.response.body as Record<string, unknown>;
            res.setHeader('X-Idempotent-Replay', 'true');
            res.status(200);
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
            res.write(`event: meta\ndata: ${JSON.stringify({
              mode: cached.mode,
              challengeTitle: cached.challengeTitle,
              challengeType: cached.challengeType,
              threadKey: cached.threadKey,
              quota: cached.quota,
            })}\n\n`);
            if (typeof cached.reply === 'string' && cached.reply.length > 0) {
              res.write(`event: delta\ndata: ${JSON.stringify({ text: cached.reply })}\n\n`);
            }
            res.write(`event: done\ndata: ${JSON.stringify(cached)}\n\n`);
            res.end();
            return;
          }
          if (begun.status === 'in_flight') {
            res.status(409).json({
              error: 'Your previous AI Assistant message is still being answered. Please wait a moment.',
              errorCode: 'idempotent_in_flight',
              retryable: true,
            });
            return;
          }
          tutorIdemCompositeKey = begun.compositeKey;
        }
      }

      const releaseTutorIdempotency = () => {
        if (tutorIdemCompositeKey && !tutorIdemCommitted) {
          idempotency.release(tutorIdemCompositeKey);
          tutorIdemCompositeKey = null;
        }
      };

      const mode: TutorConversationMode = isCompleted ? 'post_completion' : 'active_learning';

      const rl = await store.consumeRateLimit(
        buildTutorQuotaKey(actor.subjectKey),
        config.rateLimitTutorPerMin,
        60_000
      );
      if (!rl.allowed) {
        releaseTutorIdempotency();
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({
          error: `AI Assistant rate limit exceeded. Wait ${rl.retryAfterSeconds}s before asking again.`,
          errorCode: 'rate_limit_exceeded',
        });
        return;
      }

      const entRecord = actor.uid ? await store.getEntitlement(actor.uid) : null;
      const effective = resolveEffectiveEntitlement(
        actor.uid,
        entRecord,
        config,
        req.authUser ?? null
      );

      const resetWindows = getQuotaResetWindows();
      let quotaDailyUsed = 0;
      let quotaMonthlyUsed = 0;
      const tutorDailyLimit = effective.tutorDailyLimit;
      const tutorMonthlyLimit = effective.tutorMonthlyLimit;
      let tutorReservationId: string | null = null;
      let tutorQuotaCommitted = false;

      if (!effective.unlimitedQuota) {
        const qRes = await store.reserveTutorQuota(
          actor.subjectKey,
          tutorDailyLimit ?? config.quotaTutorFreeDaily,
          tutorMonthlyLimit ?? config.quotaTutorFreeMonthly,
          { leaseTtlMs: 90_000 }
        );
        quotaDailyUsed = qRes.dailyUsed;
        quotaMonthlyUsed = qRes.monthlyUsed;
        if (!qRes.allowed) {
          releaseTutorIdempotency();
          const scope = qRes.quotaScope ?? 'daily';
          const baseMessage =
            scope === 'monthly'
              ? `Monthly AI Assistant limit (${qRes.monthlyLimit}/month) reached.`
              : `Daily AI Assistant limit (${qRes.dailyLimit}/day) reached.`;
          res.status(429).json({
            error: actor.uid
              ? baseMessage
              : `${baseMessage} Sign in for a higher daily and monthly allowance.`,
            errorCode: 'tutor_quota_exceeded',
            quotaScope: scope,
            dailyResetAt: resetWindows.dailyResetAt,
            monthlyResetAt: resetWindows.monthlyResetAt,
            tutorQuota: {
              unlimited: false,
              dailyUsed: quotaDailyUsed,
              dailyLimit: tutorDailyLimit,
              monthlyUsed: quotaMonthlyUsed,
              monthlyLimit: tutorMonthlyLimit,
              dailyResetAt: resetWindows.dailyResetAt,
              monthlyResetAt: resetWindows.monthlyResetAt,
            },
          });
          return;
        }
        tutorReservationId = qRes.reservationId ?? null;
      } else {
        const usage = await store.getTutorUsageQuota(actor.subjectKey);
        quotaDailyUsed = usage.dailyCount;
        quotaMonthlyUsed = usage.monthlyCount;
      }

      let commitTutorPromise: Promise<void> | null = null;
      const commitTutorReservationOnce = (): Promise<void> => {
        if (!tutorReservationId || tutorQuotaCommitted) {
          return commitTutorPromise ?? Promise.resolve();
        }
        if (commitTutorPromise) return commitTutorPromise;
        const activeResId = tutorReservationId;
        commitTutorPromise = (async () => {
          try {
            const committed = await store.commitTutorQuota(actor.subjectKey, activeResId);
            quotaDailyUsed = committed.dailyUsed;
            quotaMonthlyUsed = committed.monthlyUsed;
            tutorQuotaCommitted = true;
          } catch {
            metrics.recordQuotaReconciliationFailure('personal');
          }
        })();
        return commitTutorPromise;
      };

      const releaseTutorReservationIfUncommitted = async (): Promise<void> => {
        if (commitTutorPromise) {
          await commitTutorPromise;
        }
        if (!tutorReservationId || tutorQuotaCommitted) return;
        const activeResId = tutorReservationId;
        tutorReservationId = null;
        try {
          const released = await store.releaseTutorQuota(actor.subjectKey, activeResId);
          if (released) {
            metrics.recordQuotaRefund('tutor');
          }
        } catch {
          metrics.recordQuotaReconciliationFailure('personal');
        }
      };

      if (!gemini.askTutorStream) {
        releaseTutorIdempotency();
        await releaseTutorReservationIfUncommitted();
        res.status(503).json({
          error: 'AI Assistant service is not available on this server.',
          errorCode: 'service_unavailable',
        });
        return;
      }

      let manualReservation: { reservedDailyTokens: number; reservedMonthlyTokens: number } | null =
        null;
      if (!usingBuiltinGemini) {
        const globalQuota = await budgetGuard.reserveAttempt(
          config.geminiReserveTokensTutor,
          'tutor'
        );
        if (!globalQuota.allowed) {
          releaseTutorIdempotency();
          metrics.appBudgetRejections += 1;
          await releaseTutorReservationIfUncommitted();
          res.status(429).json({
            error:
              "Breachroom's shared AI capacity has temporarily reached its limit. Campaign Mode, Training Academy, and your saved challenges remain fully playable — please try again later.",
            errorCode: 'app_quota',
            quotaScope: 'global_budget',
          });
          return;
        }
        manualReservation = {
          reservedDailyTokens: globalQuota.reservedDailyTokens,
          reservedMonthlyTokens: globalQuota.reservedMonthlyTokens,
        };
      }

      const buildQuotaPayload = () => ({
        unlimited: effective.unlimitedQuota,
        dailyUsed: quotaDailyUsed,
        dailyLimit: tutorDailyLimit,
        monthlyUsed: quotaMonthlyUsed,
        monthlyLimit: tutorMonthlyLimit,
        dailyResetAt: resetWindows.dailyResetAt,
        monthlyResetAt: resetWindows.monthlyResetAt,
      });

      const abortController = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const MIN_USABLE_STREAM_CHARS = 40;
      let deliveredUsableChars = 0;
      let streamHeadersSent = false;
      const sendSseEvent = (eventName: string, data: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const result = await gemini.askTutorStream(
          {
            challengeType,
            challengeTitle,
            domain,
            difficulty,
            severity,
            mode,
            briefing,
            objective,
            visibleQuestions,
            evidence,
            topologySummary,
            revealedHints,
            attemptsUsed,
            maxAttempts,
            playerNotes: includeNotes && playerNotes ? playerNotes : undefined,
            playerAnswerDraft:
              includeAnswerDraft && playerAnswerDraft ? playerAnswerDraft : undefined,
            latestFeedback,
            selectedEvidence,
            history,
            question,
            // Never pass hidden grading keys / privateExpectedAnswer / privateEvaluationCriteria
            // into Gemini calls during active learning. Post-completion debrief fields are only
            // populated once server-verified completion is confirmed.
            ...(mode === 'post_completion'
              ? {
                  postCompletionSolution,
                  postCompletionSteps,
                  postCompletionRecommendations,
                }
              : {}),
            abortSignal: abortController.signal,
          },
          wantsStream
            ? (delta) => {
                if (!delta || res.writableEnded || res.destroyed) return;
                if (!streamHeadersSent) {
                  streamHeadersSent = true;
                  res.status(200);
                  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
                  res.setHeader('Cache-Control', 'no-cache, no-transform');
                  res.setHeader('Connection', 'keep-alive');
                  res.setHeader('X-Accel-Buffering', 'no');
                  res.flushHeaders?.();
                  sendSseEvent('meta', {
                    mode,
                    challengeTitle,
                    challengeType,
                    threadKey,
                    quota: buildQuotaPayload(),
                  });
                }
                sendSseEvent('delta', { text: delta });
                deliveredUsableChars += delta.replace(/\s+/g, '').length;
                if (deliveredUsableChars >= MIN_USABLE_STREAM_CHARS) {
                  void commitTutorReservationOnce();
                }
              }
            : undefined
        );

        await commitTutorReservationOnce();

        if (manualReservation) {
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: Math.max(config.geminiFailureTokenFloor, result.tokensUsed),
            })
            .catch(() => {
              metrics.recordQuotaReconciliationFailure('global');
            });
        }
        if (result.tokensUsed > 0) {
          await store.recordTutorTokenUsage(actor.subjectKey, result.tokensUsed).catch(() => {});
        }

        const finalQuotaPayload = buildQuotaPayload();
        const responsePayload = {
          mode,
          challengeTitle,
          challengeType,
          threadKey,
          reply: result.reply,
          answer: result.reply,
          model: result.model,
          tokensUsed: result.tokensUsed,
          quota: finalQuotaPayload,
          tutorQuota: finalQuotaPayload,
        };

        if (tutorIdemCompositeKey && !tutorIdemCommitted) {
          idempotency.commit(tutorIdemCompositeKey, 200, responsePayload);
          tutorIdemCommitted = true;
        }

        if (wantsStream) {
          if (!streamHeadersSent) {
            streamHeadersSent = true;
            res.status(200);
            res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
            sendSseEvent('meta', {
              mode,
              challengeTitle,
              challengeType,
              threadKey,
              quota: finalQuotaPayload,
            });
            sendSseEvent('delta', { text: result.reply });
          }
          sendSseEvent('done', responsePayload);
          res.end();
        } else {
          res.json(responsePayload);
        }
      } catch (err) {
        releaseTutorIdempotency();

        if (manualReservation) {
          metrics.geminiConservativeTokensCharged += config.geminiFailureTokenFloor;
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: config.geminiFailureTokenFloor,
            })
            .catch(() => {
              metrics.recordQuotaReconciliationFailure('global');
            });
        }

        if (err instanceof TutorAbortedError) {
          // Commit quota if substantive usable output was already streamed; refund otherwise.
          if (deliveredUsableChars >= MIN_USABLE_STREAM_CHARS) {
            await commitTutorReservationOnce();
          } else {
            await releaseTutorReservationIfUncommitted();
          }
          if (!res.writableEnded) {
            res.end();
          }
          return;
        }

        if (deliveredUsableChars >= MIN_USABLE_STREAM_CHARS) {
          await commitTutorReservationOnce();
        } else {
          await releaseTutorReservationIfUncommitted();
        }

        const upstream = classifyGeminiError(err, [
          process.env.GEMINI_API_KEY ?? '',
          config.geminiApiKey,
        ]);
        const isTutorQuotaOrOutage =
          upstream.category === 'provider_daily_quota' ||
          upstream.category === 'provider_rpm_limit' ||
          upstream.category === 'provider_token_limit' ||
          upstream.category === 'app_quota' ||
          upstream.category === 'service_outage';
        const tutorRouteLogPayload = {
          requestId: req.requestId,
          status: upstream.status,
          category: upstream.category,
          challengeType,
          threadKey,
          actorType: actor.ownerType,
          streamHeadersSent,
          deliveredUsableChars,
        };
        if (isTutorQuotaOrOutage) {
          logger.warn('tutor_chat_route_error', tutorRouteLogPayload);
        } else {
          logger.error('tutor_chat_route_error', tutorRouteLogPayload);
        }

        const formatQuotaWindow = (seconds?: number): string => {
          if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '';
          if (seconds < 60) return `~${Math.ceil(seconds)}s`;
          const totalMinutes = Math.ceil(seconds / 60);
          const hours = Math.floor(totalMinutes / 60);
          const mins = totalMinutes % 60;
          if (hours > 0 && mins > 0) return `~${hours}h ${mins}m`;
          if (hours > 0) return `~${hours}h`;
          return `~${totalMinutes}m`;
        };

        const resetWindow = formatQuotaWindow(upstream.retryAfterSeconds);
        const isGlobalBudgetError = err instanceof GlobalBudgetExceededError;
        const publicError = isGlobalBudgetError
          ? "Breachroom's shared AI capacity has temporarily reached its limit. Campaign Mode, Training Academy, and your saved challenges remain fully playable — please try again later."
          : upstream.category === 'app_quota'
            ? upstream.message
            : upstream.isTimeout
              ? upstream.message
              : upstream.category === 'provider_daily_quota'
                ? challengeType === 'academy'
                  ? `AI Assistant has reached its daily AI model limit${
                      resetWindow ? ` (estimated reset in ${resetWindow})` : ''
                    }. Your question draft was preserved and no AI Assistant quota was deducted — progressive hints, deterministic grading, and the official solution remain available.`
                  : challengeType === 'campaign'
                    ? `AI Assistant has reached its daily AI model limit${
                        resetWindow ? ` (estimated reset in ${resetWindow})` : ''
                      }. Your question draft was preserved and no AI Assistant quota was deducted — you can continue solving and submitting this Campaign room normally.`
                    : `AI Assistant has reached its daily AI model limit${
                        resetWindow ? ` (estimated reset in ${resetWindow})` : ''
                      }. Your question draft was preserved and no AI Assistant quota was deducted.`
                : upstream.category === 'provider_rpm_limit' ||
                    upstream.category === 'provider_token_limit'
                  ? `AI Assistant is temporarily busy${
                      resetWindow ? ` (try again in ${resetWindow})` : ''
                    }. Your question draft was preserved — please wait a moment and try again.`
                  : 'AI Assistant is temporarily unavailable. Your question draft was preserved — please try again shortly.';

        if (wantsStream && streamHeadersSent) {
          sendSseEvent('error', {
            error: publicError,
            errorCode: upstream.category,
            ...(isGlobalBudgetError ? { quotaScope: 'global_budget' } : {}),
            retryable: upstream.retryable,
            ...(upstream.retryAfterSeconds ? { retryAfterSeconds: upstream.retryAfterSeconds } : {}),
          });
          if (!res.writableEnded) {
            res.end();
          }
          return;
        }

        if (upstream.retryAfterSeconds && upstream.retryAfterSeconds > 0) {
          res.setHeader('Retry-After', String(Math.min(upstream.retryAfterSeconds, 60)));
        }
        res.status(upstream.status).json({
          error: publicError,
          errorCode: upstream.category,
          ...(isGlobalBudgetError ? { quotaScope: 'global_budget' } : {}),
          retryable: upstream.retryable,
          ...(upstream.retryAfterSeconds ? { retryAfterSeconds: upstream.retryAfterSeconds } : {}),
        });
      }
    })
  );

  // Never let SPA fallback intercept unknown /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  let closeFrontendMiddleware: (() => Promise<void>) | undefined;
  if (deps.enableFrontendMiddleware !== false) {
    if (config.isProduction) {
      if (fs.existsSync(config.distDir)) {
        app.use(express.static(config.distDir));
        app.get('*', (_req, res) => {
          res.sendFile(path.join(config.distDir, 'index.html'));
        });
      }
    } else {
      const { createServer: createViteServer } = await import('vite');
      // In middleware mode with hmr: false and ws: false, Vite 8 still serves /@vite/client
      // (imported by dev CSS modules for style injection) and unconditionally attempts a
      // WebSocket connection to port 24678, producing an unhandled rejection in the browser.
      // Replace the WebSocket transport with a no-op while preserving all client exports.
      const disableViteClientWsPlugin = {
        name: 'breachroom:disable-vite-client-ws',
        enforce: 'post' as const,
        transform(code: string, id: string) {
          const normalizedId = id.replace(/\\/g, '/');
          if (
            !normalizedId.includes('vite/dist/client/client.mjs') &&
            !normalizedId.endsWith('/@vite/client')
          ) {
            return null;
          }
          const patched = code
            .replace(
              /const createWebSocketModuleRunnerTransport = \(options\) => \{[\s\S]*?\n\};\n/,
              'const createWebSocketModuleRunnerTransport = () => ({ async connect() {}, async disconnect() {}, send() {} });\n'
            )
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              'void transport.connect(createHMRHandler(handleMessage)).catch(() => {});'
            );
          return patched === code ? null : { code: patched, map: null };
        },
      };
      const vite = await createViteServer({
        plugins: [disableViteClientWsPlugin],
        server: { middlewareMode: true, hmr: false, ws: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
      closeFrontendMiddleware = () => vite.close();
    }
  }

  // Centralized error handler: hides stack traces & internal details from callers
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (
      typeof err === 'object' &&
      err !== null &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      res.status(413).json({
        error: 'Request payload exceeds maximum allowed size.',
        errorCode: 'payload_too_large',
        retryable: false,
      });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
    const rawMessage = err instanceof Error ? err.message : String(err ?? 'Unknown error');
    logger.error('unhandled_express_error', {
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl,
      actorUidHash: req.authUser?.uid
        ? crypto.createHash('sha256').update(req.authUser.uid).digest('hex').slice(0, 16)
        : undefined,
      databaseMode: store.mode,
      isProduction: config.isProduction,
      errorName: err instanceof Error ? err.name : typeof err,
      errorCode:
        typeof errObj.code === 'string' || typeof errObj.code === 'number'
          ? String(errObj.code)
          : undefined,
      message: redactSensitiveTokens(rawMessage),
    });
    if (req.requestId) {
      res.setHeader('X-Request-Id', req.requestId);
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  return { app, config, store, logger, metrics, poolManager, closeFrontendMiddleware };
}
