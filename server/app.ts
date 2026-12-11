import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { createAuthMiddleware, createFirebaseTokenVerifier, type TokenVerifier } from './auth';
import { CAMPAIGN_ROOM_SPECS, VALID_INTEL_IDS } from './campaignSpecs';
import { loadServerConfig, type ServerConfig } from './config';
import { type ChallengeDifficulty, resolveEffectiveEntitlement } from './entitlements';
import {
  createGeminiGateway,
  type GeminiGateway,
  getUpstreamErrorDetails,
  sanitizeText,
  scrubPrivateCriteriaLeak,
  validateRequestedDomain,
} from './gemini';
import { attachRequestContext, MetricsRegistry, StructuredLogger } from './logger';
import {
  type DynamicChallengeSession,
  type DynamicEvaluationPayload,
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
  const gemini = deps.gemini ?? createGeminiGateway(config, logger, metrics);
  const tokenVerifier = deps.tokenVerifier ?? createFirebaseTokenVerifier(config);
  const { optionalAuth, requireAuth } = createAuthMiddleware(tokenVerifier, logger);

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
  app.use(express.json({ limit: config.maxJsonBodySize }));

  // Health & Readiness check
  app.get('/api/health', async (_req, res) => {
    try {
      const dbHealth = await store.healthCheck();
      res.json({
        ok: dbHealth.ok,
        databaseMode: dbHealth.mode,
        uptimeSeconds: Math.round(process.uptime()),
        metrics: metrics.snapshot(),
      });
    } catch (err) {
      logger.error('health_check_failed', {
        error: err instanceof Error ? err.message : 'Unknown error',
      });
      res.status(503).json({ ok: false, error: 'Database unavailable.' });
    }
  });

  // Account entitlements & quota summary (server-derived)
  app.get('/api/account/entitlements', optionalAuth, async (req, res) => {
    const actor = resolveActor(req);
    const entRecord = actor.uid ? await store.getEntitlement(actor.uid) : null;
    const effective = resolveEffectiveEntitlement(actor.uid, entRecord, config);
    const quota = await store.getUsageQuota(actor.subjectKey);

    res.json({
      authenticated: Boolean(actor.uid),
      tier: effective.tier,
      status: effective.status,
      dailyUsed: quota.dailyCount,
      dailyLimit: effective.dailyLimit,
      monthlyUsed: quota.monthlyCount,
      monthlyLimit: effective.monthlyLimit,
      allowedDifficulties: effective.allowedDifficulties,
      currentPeriodEnd: effective.currentPeriodEnd,
    });
  });

  // Authenticated player progress retrieval
  app.get('/api/account/progress', requireAuth, async (req, res) => {
    const uid = req.authUser!.uid;
    const progress = await store.getUserProgress(uid);
    const entRecord = await store.getEntitlement(uid);
    const entitlement = resolveEffectiveEntitlement(uid, entRecord, config);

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
  });

  // Backward-compatible localStorage -> server progress migration (validated, non-destructive)
  app.post('/api/account/migrate-progress', requireAuth, async (req, res) => {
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
      if (Number.isFinite(elapsedSeconds) && elapsedSeconds >= 5 && elapsedSeconds <= 86_400) {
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
  });

  // Authoritative Campaign room completion recording (ignores client-sent score/achievements)
  app.post('/api/campaign/rooms/:roomId/complete', requireAuth, async (req, res) => {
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
    const elapsedSeconds = Number(body.elapsedSeconds);
    const hintsUsed = Number(body.hintsUsed ?? 0);
    const mistakes = Number(body.mistakes ?? 0);

    if (
      !Number.isFinite(elapsedSeconds) ||
      elapsedSeconds < 1 ||
      elapsedSeconds > 86_400 ||
      !Number.isFinite(hintsUsed) ||
      hintsUsed < 0 ||
      hintsUsed > 3 ||
      !Number.isFinite(mistakes) ||
      mistakes < 0 ||
      mistakes > 50
    ) {
      res.status(400).json({ error: 'Invalid room completion telemetry.' });
      return;
    }

    const callsign = typeof body.callsign === 'string' && isValidCallsign(body.callsign)
      ? body.callsign.trim()
      : undefined;

    const result = await store.recordCampaignCompletion({
      uid,
      callsign,
      roomId,
      elapsedSeconds,
      hintsUsed,
      mistakes,
    });

    res.json(result);
  });

  app.post('/api/campaign/intel/:intelId/read', requireAuth, async (req, res) => {
    const uid = req.authUser!.uid;
    const intelId = sanitizeText(req.params.intelId, 32);
    if (!VALID_INTEL_IDS.has(intelId)) {
      res.status(400).json({ error: 'Invalid threat intelligence ID.' });
      return;
    }
    const progress = await store.markIntelRead(uid, intelId);
    res.json({ progress });
  });

  // Verified Global Leaderboard (read public, write authenticated & server-computed only)
  app.get('/api/leaderboard', async (_req, res) => {
    const entries = await store.getLeaderboard(100);
    res.json({ entries });
  });

  app.post('/api/leaderboard', requireAuth, async (req, res) => {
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
  });

  // Dynamic Challenge Mode: Generate scenario
  app.post('/api/dynamic-challenges/generate', optionalAuth, async (req, res) => {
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
    const entitlement = resolveEffectiveEntitlement(actor.uid, entRecord, config);
    if (!entitlement.allowedDifficulties.includes(typedDifficulty)) {
      res.status(403).json({
        error: `${typedDifficulty} dynamic challenges require signing in. Guests can play Easy and Medium challenges.`,
      });
      return;
    }

    const quota = await store.checkAndConsumeGenerationQuota(
      actor.subjectKey,
      entitlement.dailyLimit,
      entitlement.monthlyLimit
    );
    if (!quota.allowed) {
      res.status(429).json({
        error: actor.uid
          ? quota.reason
          : `${quota.reason} Sign in for a higher daily and monthly quota.`,
      });
      return;
    }

    try {
      const avoidTitles = await store.getRecentSessionTitles(6);
      const generated = await gemini.generateScenario({
        difficulty: typedDifficulty,
        domain: validatedDomain,
        avoidTitles,
      });

      await store.recordTokenUsage(actor.subjectKey, generated.tokensUsed);

      const sessionId = crypto.randomUUID();
      const now = Date.now();
      const expiresAt = now + config.dynamicSessionTtlMs;
      const maxScore = DIFFICULTY_MAX_SCORE[typedDifficulty];

      const session: DynamicChallengeSession = {
        sessionId,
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
        hints: generated.hints,
        hintsRevealed: 0,
        expectedAnswer: generated.expectedAnswer,
        evaluationCriteria: generated.evaluationCriteria,
        explanation: generated.explanation,
        maxScore,
        status: 'active',
        gradingStartedAt: null,
        retryCount: 0,
        cachedEvaluation: null,
      };

      await store.createDynamicSession(session);

      // NEVER return expectedAnswer, evaluationCriteria, explanation, or unrevealed hints.
      res.json({
        sessionId: session.sessionId,
        title: session.title,
        domain: session.domain,
        difficulty: session.difficulty,
        briefing: session.briefing,
        objective: session.objective,
        evidence: session.evidence,
        hintsTotal: 3,
        hintsRevealed: 0,
        revealedHints: [],
        hintPenaltyPerHint: HINT_PENALTY_POINTS,
        expiresAt: new Date(session.expiresAt).toISOString(),
        maxScore: session.maxScore,
        quotaRemainingDaily: Math.max(0, quota.dailyLimit - quota.dailyUsed),
      });
    } catch (err) {
      await store.refundGenerationQuota(actor.subjectKey).catch(() => {});
      const upstream = getUpstreamErrorDetails(err);
      logger.error('dynamic_generate_route_error', {
        requestId: req.requestId,
        status: upstream.status,
        uid: actor.uid ?? 'guest',
      });
      res.status(upstream.status).json({ error: upstream.message });
    }
  });

  // Dynamic Challenge Mode: Server-authoritative progressive hint reveal
  app.post('/api/dynamic-challenges/:sessionId/hints', optionalAuth, async (req, res) => {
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
  });

  // Dynamic Challenge Mode: Atomic answer submission & evaluation
  app.post('/api/dynamic-challenges/:sessionId/submit', optionalAuth, async (req, res) => {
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

    // Atomic state transition: active|failed -> grading
    const lockResult = await store.beginSessionGrading(
      sessionId,
      actor.ownerType,
      actor.ownerId,
      config.maxGradingRetries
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
      res.json(lockResult.cachedEvaluation);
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

    try {
      const graded = await gemini.evaluateSubmission({
        title: session.title,
        difficulty: session.difficulty,
        domain: session.domain,
        objective: session.objective,
        expectedAnswer: session.expectedAnswer,
        evaluationCriteria: session.evaluationCriteria,
        playerAnswer: answer,
      });

      await store.recordTokenUsage(actor.subjectKey, graded.tokensUsed);

      // Authoritative server-only scoring using server-tracked hintsRevealed (ignores client hintsUsed/score)
      const grossScore = Math.round((graded.scorePercent / 100) * session.maxScore);
      const hintPenalty = session.hintsRevealed * HINT_PENALTY_POINTS;
      const finalScore = grossScore > 0 ? Math.max(0, grossScore - hintPenalty) : 0;

      const evaluation: DynamicEvaluationPayload = {
        sessionId: session.sessionId,
        correct: graded.correct,
        score: finalScore,
        pointsAwarded: finalScore,
        maxScore: session.maxScore,
        hintsUsed: session.hintsRevealed,
        hintPenalty,
        feedback: scrubPrivateCriteriaLeak(
          graded.feedback,
          session.expectedAnswer,
          session.evaluationCriteria
        ),
        keyPointsCovered: graded.keyPointsCovered.map((pt) =>
          scrubPrivateCriteriaLeak(pt, session.expectedAnswer, session.evaluationCriteria)
        ),
        keyPointsMissed: graded.keyPointsMissed.map((pt) =>
          scrubPrivateCriteriaLeak(pt, session.expectedAnswer, session.evaluationCriteria)
        ),
        alreadySubmitted: false,
      };

      await store.completeSessionGrading(session.sessionId, evaluation);
      res.json(evaluation);
    } catch (err) {
      await store.failSessionGrading(session.sessionId);
      const upstream = getUpstreamErrorDetails(err);
      logger.error('dynamic_submit_route_error', {
        requestId: req.requestId,
        status: upstream.status,
        sessionId,
        uid: actor.uid ?? 'guest',
      });
      res.status(upstream.status).json({ error: upstream.message });
    }
  });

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
      const vite = await createViteServer({
        server: { middlewareMode: true },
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
