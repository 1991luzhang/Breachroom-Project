import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createAuthMiddleware, createFirebaseTokenVerifier, type TokenVerifier } from './auth';
import { CAMPAIGN_ROOM_SPECS, VALID_INTEL_IDS, verifyCampaignRoomSolution } from './campaignSpecs';
import { loadServerConfig, type ServerConfig } from './config';
import { type ChallengeDifficulty, resolveEffectiveEntitlement } from './entitlements';
import {
  createGeminiGateway,
  type GeminiGateway,
  GeminiValidationError,
  getUpstreamErrorDetails,
  type GlobalBudgetGuard,
  GlobalBudgetExceededError,
  sanitizeText,
  scrubPrivateCriteriaLeak,
  validateRequestedDomain,
} from './gemini';
import { attachRequestContext, MetricsRegistry, StructuredLogger } from './logger';
import { computeAuthoritativeRubricEvaluation } from './scenarioQuality';
import {
  buildSessionSolutionBreakdown,
  type DynamicChallengeSession,
  type DynamicChallengeStats,
  type DynamicEvaluationPayload,
  type EvaluationResultStatus,
  isValidCallsign,
  LocalAtomicStore,
  type PersistenceStore,
} from './store';

const VALID_DIFFICULTIES: readonly ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];
const DIFFICULTY_MAX_SCORE: Record<ChallengeDifficulty, number> = {
  Easy: 1000,
  Medium: 1350,
  Hard: 1750,
  Expert: 2200,
};
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HINT_PENALTY_POINTS = 75;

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
  enableFrontendMiddleware?: boolean;
}

export async function createApp(deps: AppDependencies = {}) {
  const config = deps.config ?? loadServerConfig();
  const logger = deps.logger ?? new StructuredLogger();
  const metrics = deps.metrics ?? new MetricsRegistry();
  const store = deps.store ?? new LocalAtomicStore(config);
  const budgetGuard: GlobalBudgetGuard = {
    reserveAttempt: (reserveTokens) =>
      store.reserveGlobalGeminiAttemptBudget(
        {
          dailyRequestLimit: config.globalGeminiDailyRequests,
          monthlyRequestLimit: config.globalGeminiMonthlyRequests,
          dailyTokenLimit: config.globalGeminiDailyTokens,
          monthlyTokenLimit: config.globalGeminiMonthlyTokens,
        },
        reserveTokens
      ),
    reconcileAttempt: (params) => store.reconcileGlobalGeminiAttemptBudget(params),
  };
  const usingBuiltinGemini = !deps.gemini;
  const gemini = deps.gemini ?? createGeminiGateway(config, logger, metrics, undefined, budgetGuard);
  const tokenVerifier = deps.tokenVerifier ?? createFirebaseTokenVerifier(config);
  const authMw = createAuthMiddleware(tokenVerifier, logger);
  const optionalAuth = asyncHandler(authMw.optionalAuth);
  const requireAuth = asyncHandler(authMw.requireAuth);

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
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: config.maxJsonBodySize }));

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

  // Protected operational metrics endpoint (requires METRICS_TOKEN or verified admin email)
  app.get(
    '/api/metrics',
    asyncHandler(async (req, res) => {
      const bearerHeader = req.header('authorization');
      const bearerToken = bearerHeader?.match(/^Bearer\s+(\S+)$/i)?.[1]?.trim() || '';
      const headerToken = req.header('x-metrics-token')?.trim() || '';

      let authorized = false;
      if (config.metricsToken) {
        if (
          timingSafeTokenMatch(headerToken, config.metricsToken) ||
          timingSafeTokenMatch(bearerToken, config.metricsToken)
        ) {
          authorized = true;
        }
      }

      if (!authorized) {
        if (!bearerToken) {
          res.status(401).json({ error: 'Authentication required to access operational metrics.' });
          return;
        }
        let user;
        try {
          user = await tokenVerifier(bearerToken);
        } catch {
          res.status(401).json({ error: 'Authentication token is invalid or expired.' });
          return;
        }
        const email = user.email?.toLowerCase() || '';
        if (!user.emailVerified || !email || !config.adminEmails.includes(email)) {
          res.status(403).json({ error: 'Forbidden: operator metrics access denied.' });
          return;
        }
      }

      const [dbHealth, globalGeminiUsage] = await Promise.all([
        store.healthCheck(),
        store.getGlobalGeminiUsage(),
      ]);
      res.json({
        ok: dbHealth.ok,
        databaseMode: dbHealth.mode,
        uptimeSeconds: Math.round(process.uptime()),
        metrics: metrics.snapshot(),
        globalGeminiUsage,
      });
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
      const quota = await store.getUsageQuota(actor.subjectKey);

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
        allowedDifficulties: effective.allowedDifficulties,
        currentPeriodEnd: effective.currentPeriodEnd,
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
      const progress = await store.getUserProgress(uid);
      const entRecord = await store.getEntitlement(uid);
      const entitlement = resolveEffectiveEntitlement(uid, entRecord, config, req.authUser ?? null);

      res.json({
        progress: progress ?? {
          uid,
          callsign: '',
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          migratedLocalAt: null,
          updatedAt: new Date().toISOString(),
        },
        entitlement,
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

    const sanitizedRooms: Record<string, { elapsedSeconds: number; hintsUsed: number; mistakes?: number }> = {};
    for (const [k, v] of Object.entries(rawRooms as Record<string, unknown>)) {
      if (!/^(10|[1-9])$/.test(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Record<string, unknown>;
      const elapsedSeconds = Number(rec.bestTimeSeconds ?? rec.elapsedSeconds);
      const hintsUsed = Number(rec.hintsUsed ?? 0);
      const mistakes = Number(rec.mistakes ?? 0);
      if (Number.isFinite(elapsedSeconds) && elapsedSeconds >= 1 && elapsedSeconds <= 86_400) {
        sanitizedRooms[k] = { elapsedSeconds, hintsUsed, mistakes };
      }
    }

    const rawIntel = Array.isArray(body.readIntelIds) ? body.readIntelIds : [];
    const readIntelIds = rawIntel
      .filter((id): id is string => typeof id === 'string' && VALID_INTEL_IDS.has(id))
      .slice(0, 20);

    const callsign = typeof body.callsign === 'string' && isValidCallsign(body.callsign)
      ? body.callsign.trim()
      : undefined;

    const result = await store.migrateLocalProgress({
      uid,
      callsign,
      completedRooms: sanitizedRooms,
      readIntelIds,
    });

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
        mistakes: started.session.mistakes,
      });
    })
  );

  app.post(
    '/api/campaign/sessions/:sessionId/hints',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign-hint:${uid}`, 30, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many hint requests. Please wait a moment.' });
        return;
      }

      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid campaign session ID format.' });
        return;
      }

      const result = await store.revealCampaignHint(sessionId, uid);
      if (result.status === 'not_found' || result.status === 'expired') {
        res.status(result.status === 'expired' ? 410 : 404).json({
          error: 'Campaign room session expired or not found.',
        });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You do not have access to this campaign session.' });
        return;
      }

      res.json({
        sessionId,
        hintsRevealed: result.hintsRevealed ?? 0,
        locked: result.status === 'locked',
      });
    })
  );

  app.post(
    '/api/campaign/sessions/:sessionId/mistake',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign-mistake:${uid}`, 60, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many mistake updates. Please wait a moment.' });
        return;
      }

      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid campaign session ID format.' });
        return;
      }

      const result = await store.recordCampaignMistake(sessionId, uid);
      if (result.status === 'not_found' || result.status === 'expired') {
        res.status(result.status === 'expired' ? 410 : 404).json({
          error: 'Campaign room session expired or not found.',
        });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You do not have access to this campaign session.' });
        return;
      }

      res.json({
        sessionId,
        mistakes: result.mistakes ?? 0,
        locked: result.status === 'locked',
      });
    })
  );

  // Authoritative Campaign room completion (server-validated solution & server-tracked timing/hints/mistakes)
  app.post(
    '/api/campaign/rooms/:roomId/complete',
    requireAuth,
    asyncHandler(async (req, res) => {
      const uid = req.authUser!.uid;
      const rl = await store.consumeRateLimit(`campaign:${uid}`, 30, 60_000);
      if (!rl.allowed) {
        metrics.rateLimitBlocked += 1;
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Too many room completion submissions. Slow down and try again.' });
        return;
      }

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
        res.status(410).json({ error: 'Campaign room session has expired. Restart the room.' });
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
        res.status(409).json({ error: 'This campaign session has already been completed and rewarded.' });
        return;
      }
      if (result.status === 'invalid_solution') {
        res.status(422).json({
          error: verification.reason || 'Submitted puzzle solution did not pass verification.',
          mistakes: result.mistakes ?? 0,
        });
        return;
      }

      res.json({
        progress: result.progress,
        roomScore: result.roomScore,
        elapsedSeconds: result.elapsedSeconds,
        hintsUsed: result.hintsUsed,
        mistakes: result.mistakes,
        newlyUnlocked: result.newlyUnlocked,
        leaderboardRank: result.leaderboardRank,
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

  // Verified Global Leaderboard (read public, write authenticated & server-computed only)
  app.get(
    '/api/leaderboard',
    asyncHandler(async (_req, res) => {
      const entries = await store.getLeaderboard(100);
      res.json({ entries });
    })
  );

  app.post(
    '/api/leaderboard',
    requireAuth,
    asyncHandler(async (req, res) => {
    const uid = req.authUser!.uid;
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

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawCallsign = typeof body.callsign === 'string' ? body.callsign.trim() : '';
    if (!isValidCallsign(rawCallsign)) {
      res.status(400).json({
        error: 'Callsign must be 2–24 characters using letters, numbers, spaces, "_", ".", or "-".',
      });
      return;
    }

    // Never trust score/rooms/achievements/playerId from client payload.
    const result = await store.updateCallsignAndPublish(uid, rawCallsign);
    res.json(result);
    })
  );

  // Dynamic Challenge Mode: Generate scenario
  app.post(
    '/api/dynamic-challenges/generate',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);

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
        });
        return;
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const difficulty = body.difficulty;
      if (typeof difficulty !== 'string' || !VALID_DIFFICULTIES.includes(difficulty as ChallengeDifficulty)) {
        res.status(400).json({ error: 'Invalid difficulty. Must be Easy, Medium, Hard, or Expert.' });
        return;
      }
      const typedDifficulty = difficulty as ChallengeDifficulty;

      let validatedDomain;
      try {
        validatedDomain = validateRequestedDomain(body.domain);
      } catch (err) {
        const upstream = getUpstreamErrorDetails(err);
        res.status(upstream.status).json({ error: upstream.message });
        return;
      }

      // Check tier entitlement & daily/monthly usage quota before invoking Gemini
      const entRecord = actor.uid ? await store.getEntitlement(actor.uid) : null;
      const entitlement = resolveEffectiveEntitlement(
        actor.uid,
        entRecord,
        config,
        req.authUser ?? null
      );
      if (!entitlement.allowedDifficulties.includes(typedDifficulty)) {
        res.status(403).json({
          error: `${typedDifficulty} dynamic challenges require signing in. Guests can play Easy and Medium challenges.`,
        });
        return;
      }

      let quota: { dailyUsed: number; dailyLimit: number } | null = null;
      let consumedUserQuota = false;
      if (!entitlement.unlimitedQuota) {
        const dailyLimit = entitlement.dailyLimit ?? config.quotaFreeDaily;
        const monthlyLimit = entitlement.monthlyLimit ?? config.quotaFreeMonthly;
        const quotaResult = await store.checkAndConsumeGenerationQuota(
          actor.subjectKey,
          dailyLimit,
          monthlyLimit,
          config.maxDailyFailedGenerations
        );
        if (!quotaResult.allowed) {
          res.status(429).json({
            error: actor.uid
              ? quotaResult.reason
              : `${quotaResult.reason} Sign in for a higher daily and monthly quota.`,
          });
          return;
        }
        quota = { dailyUsed: quotaResult.dailyUsed, dailyLimit: quotaResult.dailyLimit };
        consumedUserQuota = true;
      }

      let manualReservation: { reservedDailyTokens: number; reservedMonthlyTokens: number } | null =
        null;
      if (!usingBuiltinGemini) {
        const globalQuota = await budgetGuard.reserveAttempt(config.geminiReserveTokensGenerate);
        if (!globalQuota.allowed) {
          if (consumedUserQuota) {
            await store.refundGenerationQuota(actor.subjectKey, { countAsFailure: false }).catch(() => {});
          }
          res.status(429).json({ error: globalQuota.reason });
          return;
        }
        manualReservation = {
          reservedDailyTokens: globalQuota.reservedDailyTokens,
          reservedMonthlyTokens: globalQuota.reservedMonthlyTokens,
        };
      }

      try {
        const avoidTitles = await store.getRecentSessionTitles(6);
        const generated = await gemini.generateScenario({
          difficulty: typedDifficulty,
          domain: validatedDomain,
          avoidTitles,
        });

        await store.recordTokenUsage(actor.subjectKey, generated.tokensUsed);
        if (manualReservation) {
          await budgetGuard.reconcileAttempt({
            ...manualReservation,
            chargedTokens: generated.tokensUsed,
          });
        }

        const sessionId = crypto.randomUUID();
        const now = Date.now();
        const expiresAt = now + config.dynamicSessionTtlMs;
        const maxScore = DIFFICULTY_MAX_SCORE[typedDifficulty];

        const session: DynamicChallengeSession = {
          sessionId,
          incidentId: generated.incidentId,
          environment: generated.environment,
          severity: generated.severity,
          ownerType: actor.ownerType,
          ownerId: actor.ownerId,
          createdAt: now,
          expiresAt,
          difficulty: typedDifficulty,
          domain: generated.domain,
          title: generated.title,
          briefing: generated.briefing,
          objective: generated.objective,
          evidence: generated.evidence,
          topology: generated.topology ?? null,
          recommendedReportSections: generated.recommendedReportSections,
          hints: generated.hints,
          hintsRevealed: 0,
          expectedAnswer: generated.expectedAnswer,
          evaluationCriteria: generated.evaluationCriteria,
          rubric: generated.rubric,
          explanation: generated.explanation,
          stepByStepExplanation: generated.stepByStepExplanation,
          keyEvidenceSupportingSolution: generated.keyEvidenceSupportingSolution,
          cybersecurityConcepts: generated.cybersecurityConcepts,
          defensiveRecommendations: generated.defensiveRecommendations,
          maxScore,
          attemptsUsed: 0,
          maxAttempts: config.maxDynamicAttempts,
          bestPointsAwarded: 0,
          gaveUp: false,
          status: 'active',
          gradingStartedAt: null,
          gradingLockExpiresAt: null,
          gradingLockId: null,
          retryCount: 0,
          cachedEvaluation: null,
        };

        await store.createDynamicSession(session);

        // NEVER return expectedAnswer, evaluationCriteria, rubric, explanation, solution breakdowns, or unrevealed hints.
        res.json({
          sessionId: session.sessionId,
          incidentId: session.incidentId,
          environment: session.environment,
          severity: session.severity,
          title: session.title,
          domain: session.domain,
          difficulty: session.difficulty,
          briefing: session.briefing,
          objective: session.objective,
          evidence: session.evidence,
          topology: session.topology ?? null,
          recommendedReportSections: session.recommendedReportSections,
          hintsTotal: 3,
          hintsRevealed: 0,
          revealedHints: [],
          hintPenaltyPerHint: HINT_PENALTY_POINTS,
          expiresAt: new Date(session.expiresAt).toISOString(),
          maxScore: session.maxScore,
          attemptsUsed: 0,
          maxAttempts: config.maxDynamicAttempts,
          attemptsRemaining: config.maxDynamicAttempts,
          quotaRemainingDaily:
            entitlement.unlimitedQuota || !quota
              ? null
              : Math.max(0, quota.dailyLimit - quota.dailyUsed),
          unlimitedQuota: entitlement.unlimitedQuota,
        });
      } catch (err) {
        if (manualReservation) {
          metrics.geminiConservativeTokensCharged += config.geminiFailureTokenFloor;
          await budgetGuard
            .reconcileAttempt({
              ...manualReservation,
              chargedTokens: config.geminiFailureTokenFloor,
            })
            .catch(() => {});
        }
        if (consumedUserQuota) {
          const countAsFailure = !(err instanceof GlobalBudgetExceededError);
          await store.refundGenerationQuota(actor.subjectKey, { countAsFailure }).catch(() => {});
        }
        const upstream = getUpstreamErrorDetails(err);
        if (upstream.retryable) {
          res.setHeader('Retry-After', '5');
        }
        logger.error('dynamic_generate_route_error', {
          requestId: req.requestId,
          status: upstream.status,
          actorType: actor.ownerType,
          reason: upstream.message,
        });
        res.status(upstream.status).json({
          error: upstream.message,
          retryable: upstream.retryable,
        });
      }
    })
  );

  // Dynamic Challenge Mode: Server-authoritative progressive hint reveal
  app.post(
    '/api/dynamic-challenges/:sessionId/hints',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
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

      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid challenge session ID format.' });
        return;
      }

      const result = await store.revealDynamicHint(sessionId, actor.ownerType, actor.ownerId);
      if (result.status === 'not_found' || result.status === 'expired') {
        res.status(result.status === 'expired' ? 410 : 404).json({
          error: 'Challenge session has expired or does not exist. Start a new challenge.',
        });
        return;
      }
      if (result.status === 'forbidden') {
        res.status(403).json({ error: 'You do not have access to this challenge session.' });
        return;
      }

      res.json({
        sessionId,
        hintsTotal: 3,
        hintsRevealed: result.hintsRevealed ?? 0,
        revealedHints: result.revealedHints ?? [],
        hintPenalty: result.hintPenalty ?? 0,
        locked: result.status === 'locked',
      });
    })
  );

  // Dynamic Challenge Mode: Atomic answer submission & evaluation
  app.post(
    '/api/dynamic-challenges/:sessionId/submit',
    optionalAuth,
    asyncHandler(async (req, res) => {
    const actor = resolveActor(req);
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

    const sessionId = sanitizeText(req.params.sessionId, 64);
    if (!UUID_REGEX.test(sessionId)) {
      res.status(400).json({ error: 'Invalid challenge session ID format.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const answer = sanitizeText(body.answer, config.maxAnswerChars);
    if (answer.length < 1) {
      res.status(400).json({ error: 'Answer cannot be empty.' });
      return;
    }

    // Atomic state transition: active|failed|stale-grading -> grading (with lockId)
    const lockResult = await store.beginSessionGrading(
      sessionId,
      actor.ownerType,
      actor.ownerId,
      config.maxGradingRetries,
      config.gradingLockTtlMs
    );

    if (lockResult.status === 'not_found') {
      res.status(404).json({ error: 'Challenge session does not exist. Start a new challenge.' });
      return;
    }
    if (lockResult.status === 'expired') {
      res.status(410).json({ error: 'Challenge session has expired. Start a new challenge.' });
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

    let manualReservation: { reservedDailyTokens: number; reservedMonthlyTokens: number } | null =
      null;
    if (!usingBuiltinGemini) {
      const globalQuota = await budgetGuard.reserveAttempt(config.geminiReserveTokensEvaluate);
      if (!globalQuota.allowed) {
        await store.failSessionGrading(session.sessionId, actor.ownerType, actor.ownerId, lockId).catch(() => {});
        res.status(429).json({ error: globalQuota.reason });
        return;
      }
      manualReservation = {
        reservedDailyTokens: globalQuota.reservedDailyTokens,
        reservedMonthlyTokens: globalQuota.reservedMonthlyTokens,
      };
    }

    try {
      const prevAttempts = session.attemptsUsed ?? 0;
      const maxAttempts = session.maxAttempts ?? config.maxDynamicAttempts;
      const nextAttemptsUsed = prevAttempts + 1;
      const attemptsRemaining = Math.max(0, maxAttempts - nextAttemptsUsed);

      const graded = await gemini.evaluateSubmission({
        title: session.title,
        difficulty: session.difficulty,
        domain: session.domain,
        briefing: session.briefing,
        objective: session.objective,
        evidence: session.evidence,
        expectedAnswer: session.expectedAnswer,
        evaluationCriteria: session.evaluationCriteria,
        rubric: session.rubric,
        playerAnswer: answer,
        attemptsRemainingAfterThis: attemptsRemaining,
      });

      await store.recordTokenUsage(actor.subjectKey, graded.tokensUsed);
      if (manualReservation) {
        await budgetGuard.reconcileAttempt({
          ...manualReservation,
          chargedTokens: graded.tokensUsed,
        });
      }

      // Authoritative server-only rubric validation & scoring (ignores client hintsUsed/score and AI overall score contradictions)
      const fallbackPercent = Number.isFinite(graded.scorePercent)
        ? Math.min(100, Math.max(0, Math.round(graded.scorePercent)))
        : graded.correct
        ? 100
        : 0;
      const authoritativeEval = computeAuthoritativeRubricEvaluation({
        storedRubric: session.rubric,
        rawBreakdown: graded.rubricBreakdown,
        fallbackScorePercent: fallbackPercent,
      });
      if (!authoritativeEval.valid) {
        throw new GeminiValidationError(
          'Evaluator response did not match the stored grading rubric. Please try submitting again.'
        );
      }

      const clampedPercent = authoritativeEval.scorePercent;
      const resultStatus: EvaluationResultStatus = authoritativeEval.resultStatus;
      const isCorrect = authoritativeEval.correct;

      const grossScore = Math.round((clampedPercent / 100) * session.maxScore);
      const hintPenalty = session.hintsRevealed * HINT_PENALTY_POINTS;
      const finalScore = grossScore > 0 ? Math.max(0, grossScore - hintPenalty) : 0;
      const prevBest = session.bestPointsAwarded ?? 0;
      const deltaAwarded = Math.max(0, finalScore - prevBest);
      const isFinal = isCorrect || attemptsRemaining === 0;

      const rawRight = graded.whatYouGotRight ?? graded.keyPointsCovered ?? [];
      const rawMissed = graded.whatYouMissed ?? graded.keyPointsMissed ?? [];
      const evidenceLabels =
        session.evidence.length > 0
          ? session.evidence.map((ev) => ev.label).join(', ')
          : 'the scenario artifacts';

      const whatYouGotRight = sanitizeScrubbedBullets(
        rawRight,
        session.expectedAnswer,
        session.evaluationCriteria,
        'Identified relevant incident indicators from the evidence.'
      );
      const whatYouMissed = sanitizeScrubbedBullets(
        rawMissed,
        session.expectedAnswer,
        session.evaluationCriteria,
        `Re-examine ${evidenceLabels} to identify the specific attack vector and required remediation step.`
      );
      const unsupportedAssumptions = sanitizeScrubbedBullets(
        graded.unsupportedAssumptions ?? [],
        session.expectedAnswer,
        session.evaluationCriteria,
        'Ensure all claims cite observed evidence.'
      );
      const dangerousRecommendations = sanitizeScrubbedBullets(
        graded.dangerousRecommendations ?? [],
        session.expectedAnswer,
        session.evaluationCriteria,
        'Ensure containment preserves unaffected critical services.'
      );
      const rubricBreakdown = authoritativeEval.rubricBreakdown?.map((item) => ({
        ...item,
        rationale: scrubPrivateCriteriaLeak(
          item.rationale,
          session.expectedAnswer,
          session.evaluationCriteria
        ),
      }));
      const rawNextSteps =
        graded.recommendedNextSteps && graded.recommendedNextSteps.length > 0
          ? graded.recommendedNextSteps
          : isCorrect
          ? ['Review the official technical debrief and defensive controls below.']
          : [
              `Cross-check ${evidenceLabels} to pinpoint the exact technical mechanism and state a concrete fix.`,
            ];
      const recommendedNextSteps = sanitizeScrubbedBullets(
        rawNextSteps,
        session.expectedAnswer,
        session.evaluationCriteria,
        `Inspect ${evidenceLabels} carefully and refine both root-cause analysis and defensive controls.`
      );

      const evaluation: DynamicEvaluationPayload = {
        sessionId: session.sessionId,
        resultStatus,
        correct: isCorrect,
        scorePercent: clampedPercent,
        score: Math.max(prevBest, finalScore),
        pointsAwarded: deltaAwarded,
        maxScore: session.maxScore,
        hintsUsed: session.hintsRevealed,
        hintPenalty,
        feedback: scrubPrivateCriteriaLeak(
          graded.feedback,
          session.expectedAnswer,
          session.evaluationCriteria
        ),
        whatYouGotRight,
        whatYouMissed,
        unsupportedAssumptions: unsupportedAssumptions.length > 0 ? unsupportedAssumptions : undefined,
        dangerousRecommendations: dangerousRecommendations.length > 0 ? dangerousRecommendations : undefined,
        rubricBreakdown: rubricBreakdown && rubricBreakdown.length > 0 ? rubricBreakdown : undefined,
        keyPointsCovered: whatYouGotRight,
        keyPointsMissed: whatYouMissed,
        recommendedNextSteps,
        attemptsUsed: nextAttemptsUsed,
        maxAttempts,
        attemptsRemaining,
        canRetry: !isFinal,
        completed: isFinal,
        gaveUp: false,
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
        res.status(409).json({ error: 'Submission grading lock expired before completion. Please retry.' });
        return;
      }
      const dynamicStats = await store.getDynamicStats(actor.subjectKey);
      res.json({ ...evaluation, dynamicStats });
    } catch (err) {
      if (manualReservation) {
        metrics.geminiConservativeTokensCharged += config.geminiFailureTokenFloor;
        await budgetGuard
          .reconcileAttempt({
            ...manualReservation,
            chargedTokens: config.geminiFailureTokenFloor,
          })
          .catch(() => {});
      }
      await store.failSessionGrading(session.sessionId, actor.ownerType, actor.ownerId, lockId).catch(() => {});
      const upstream = getUpstreamErrorDetails(err);
      logger.error('dynamic_submit_route_error', {
        requestId: req.requestId,
        status: upstream.status,
        sessionId,
        actorType: actor.ownerType,
      });
      res.status(upstream.status).json({ error: upstream.message });
    }
    })
  );

  // Dynamic Challenge Mode: Give up and reveal official server-grounded solution debrief
  app.post(
    '/api/dynamic-challenges/:sessionId/give-up',
    optionalAuth,
    asyncHandler(async (req, res) => {
      const actor = resolveActor(req);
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

      const sessionId = sanitizeText(req.params.sessionId, 64);
      if (!UUID_REGEX.test(sessionId)) {
        res.status(400).json({ error: 'Invalid challenge session ID format.' });
        return;
      }

      const result = await store.giveUpDynamicSession(sessionId, actor.ownerType, actor.ownerId);
      if (result.status === 'not_found') {
        res.status(404).json({ error: 'Challenge session does not exist. Start a new challenge.' });
        return;
      }
      if (result.status === 'expired') {
        res.status(410).json({ error: 'Challenge session has expired. Start a new challenge.' });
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

      const dynamicStats = await store.getDynamicStats(actor.subjectKey);
      res.json({ ...result.evaluation, dynamicStats });
    })
  );

  // Never let SPA fallback intercept unknown /api/* routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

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
      res.status(413).json({ error: 'Request payload exceeds maximum allowed size.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    logger.error('unhandled_express_error', {
      requestId: req.requestId,
      message: err instanceof Error ? err.message : 'Unknown error',
    });
    res.status(500).json({ error: 'Internal server error.' });
  });

  return { app, config, store, logger, metrics };
}
