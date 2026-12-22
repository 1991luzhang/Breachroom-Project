import type { NextFunction, Request, Response, Router } from 'express';
import { Router as createRouter } from 'express';
import {
  canAccessAcademyChallenge,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import {
  buildAcademyCatalogResponse,
  getAcademyChallengeById,
  toAcademyChallengePublic,
} from './academy';
import {
  buildUnlockedAcademySolution,
  gradeAcademySubmission,
} from './academy/grader';
import type { ServerConfig } from './config';
import type { MetricsRegistry } from './logger';
import type { PersistenceStore } from './store';

type AsyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) => (req: Request, res: Response, next: NextFunction) => void;

type MiddlewareFn = (req: Request, res: Response, next: NextFunction) => void;

export interface AcademyRouterDeps {
  asyncHandler: AsyncHandler;
  optionalAuth?: MiddlewareFn;
  requireAccountNotDeleting?: MiddlewareFn;
  requireEligibility?: MiddlewareFn;
  resolveActor?: (req: Request) => { subjectKey: string };
  store?: Pick<PersistenceStore, 'consumeRateLimit'>;
  config?: Pick<ServerConfig, 'rateLimitAcademyReadPerMin' | 'rateLimitAcademyActionPerMin'>;
  metrics?: Pick<MetricsRegistry, 'rateLimitBlocked'>;
}

const VALID_ACADEMY_CHALLENGE_ID_RE = /^[a-z0-9-]{2,64}$/;

export function createAcademyRouter(depsOrHandler: AsyncHandler | AcademyRouterDeps): Router {
  const deps: AcademyRouterDeps =
    typeof depsOrHandler === 'function' ? { asyncHandler: depsOrHandler } : depsOrHandler;
  const {
    asyncHandler,
    optionalAuth,
    requireAccountNotDeleting,
    requireEligibility,
    resolveActor,
    store,
    config,
    metrics,
  } = deps;
  const eligibilityGuard: MiddlewareFn = requireEligibility ?? ((_req, _res, next) => next());

  const router = createRouter();
  if (optionalAuth) {
    router.use(optionalAuth);
  }
  if (requireAccountNotDeleting) {
    router.use(requireAccountNotDeleting);
  }

  const enforceBurstLimit = async (
    req: Request,
    res: Response,
    bucket: 'read' | 'action'
  ): Promise<boolean> => {
    if (!store) return true;
    const subjectKey = resolveActor
      ? resolveActor(req).subjectKey
      : `ip:${req.ip || 'unknown'}`;
    const limit =
      bucket === 'read'
        ? (config?.rateLimitAcademyReadPerMin ?? 120)
        : (config?.rateLimitAcademyActionPerMin ?? 45);
    const rl = await store.consumeRateLimit(`academy-${bucket}:${subjectKey}`, limit, 60_000);
    if (!rl.allowed) {
      if (metrics) {
        metrics.rateLimitBlocked += 1;
      }
      res.setHeader('Retry-After', String(rl.retryAfterSeconds));
      res.status(429).json({
        error:
          bucket === 'read'
            ? 'Too many Training Academy requests in a short window. Please wait a moment and try again.'
            : 'Too many Training Academy submissions in a short window. Please wait a moment and try again.',
        retryAfterSeconds: rl.retryAfterSeconds,
      });
      return false;
    }
    return true;
  };

  // Public static curriculum catalog (zero answers, hints, or grading rules; zero daily quota)
  router.get(
    '/catalog',
    asyncHandler(async (req, res) => {
      if (!(await enforceBurstLimit(req, res, 'read'))) return;
      res.setHeader('Cache-Control', 'no-store');
      res.json(buildAcademyCatalogResponse());
    })
  );

  // Public challenge briefing, evidence artifacts, topology, and investigation fields
  // (never includes canonical answers, grading rules, unrevealed hints, or solution)
  router.get(
    '/challenges/:challengeId',
    eligibilityGuard,
    asyncHandler(async (req, res) => {
      if (!(await enforceBurstLimit(req, res, 'read'))) return;
      const challengeId = String(req.params.challengeId ?? '').trim();
      if (!VALID_ACADEMY_CHALLENGE_ID_RE.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }
      const challenge = getAcademyChallengeById(challengeId);
      if (!challenge) {
        res.status(404).json({ error: 'Training Academy challenge not found.' });
        return;
      }
      const isAuthenticated = Boolean(req.authUser?.uid);
      if (!canAccessAcademyChallenge({ isAuthenticated, orderInTopic: challenge.orderInTopic })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          challengeId: challenge.challengeId,
          orderInTopic: challenge.orderInTopic,
        });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(toAcademyChallengePublic(challenge));
    })
  );

  // Reveal progressive hint by 0-based index (0, 1, or 2) with ZERO penalties or Gemini calls
  router.post(
    '/challenges/:challengeId/hints',
    eligibilityGuard,
    asyncHandler(async (req, res) => {
      if (!(await enforceBurstLimit(req, res, 'action'))) return;
      const challengeId = String(req.params.challengeId ?? '').trim();
      if (!VALID_ACADEMY_CHALLENGE_ID_RE.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }
      const challenge = getAcademyChallengeById(challengeId);
      if (!challenge) {
        res.status(404).json({ error: 'Training Academy challenge not found.' });
        return;
      }
      const isAuthenticated = Boolean(req.authUser?.uid);
      if (!canAccessAcademyChallenge({ isAuthenticated, orderInTopic: challenge.orderInTopic })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          challengeId: challenge.challengeId,
          orderInTopic: challenge.orderInTopic,
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const hintIndex = Number(body.hintIndex);
      if (!Number.isInteger(hintIndex) || hintIndex < 0 || hintIndex >= challenge.hints.length) {
        res.status(400).json({ error: 'hintIndex must be 0, 1, or 2.' });
        return;
      }
      res.json({
        challengeId: challenge.challengeId,
        hintIndex,
        hintText: challenge.hints[hintIndex],
        hintsTotal: challenge.hints.length,
      });
    })
  );

  // Deterministic server-side grading — unlimited daily retries, zero Gemini usage, zero leaderboard impact
  router.post(
    '/challenges/:challengeId/submit',
    eligibilityGuard,
    asyncHandler(async (req, res) => {
      if (!(await enforceBurstLimit(req, res, 'action'))) return;
      const challengeId = String(req.params.challengeId ?? '').trim();
      if (!VALID_ACADEMY_CHALLENGE_ID_RE.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }
      const challenge = getAcademyChallengeById(challengeId);
      if (!challenge) {
        res.status(404).json({ error: 'Training Academy challenge not found.' });
        return;
      }
      const isAuthenticated = Boolean(req.authUser?.uid);
      if (!canAccessAcademyChallenge({ isAuthenticated, orderInTopic: challenge.orderInTopic })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          challengeId: challenge.challengeId,
          orderInTopic: challenge.orderInTopic,
        });
        return;
      }
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawAnswers = body.answers;
      if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
        res.status(400).json({ error: 'Request body must include an answers object.' });
        return;
      }

      const sanitizedAnswers: Record<string, string | string[]> = {};
      for (const field of challenge.investigationFields) {
        const val = (rawAnswers as Record<string, unknown>)[field.id];
        if (field.type === 'multi_select') {
          if (Array.isArray(val)) {
            sanitizedAnswers[field.id] = val
              .filter((item): item is string => typeof item === 'string')
              .slice(0, 12)
              .map((s) => s.trim().slice(0, 128));
          } else if (typeof val === 'string' && val.trim()) {
            sanitizedAnswers[field.id] = [val.trim().slice(0, 128)];
          }
        } else if (typeof val === 'string') {
          sanitizedAnswers[field.id] = val.trim().slice(0, 128);
        } else if (Array.isArray(val) && typeof val[0] === 'string') {
          sanitizedAnswers[field.id] = val[0].trim().slice(0, 128);
        }
      }

      const revealSolution = body.alreadyUnlockedSolution === true;
      const result = gradeAcademySubmission(challenge, sanitizedAnswers, {
        revealSolution,
      });
      res.json(result);
    })
  );

  // Voluntary solution reveal (no score/quota penalty; marks challenge completed on client)
  router.post(
    '/challenges/:challengeId/reveal-solution',
    eligibilityGuard,
    asyncHandler(async (req, res) => {
      if (!(await enforceBurstLimit(req, res, 'action'))) return;
      const challengeId = String(req.params.challengeId ?? '').trim();
      if (!VALID_ACADEMY_CHALLENGE_ID_RE.test(challengeId)) {
        res.status(400).json({ error: 'Invalid challenge ID.' });
        return;
      }
      const challenge = getAcademyChallengeById(challengeId);
      if (!challenge) {
        res.status(404).json({ error: 'Training Academy challenge not found.' });
        return;
      }
      const isAuthenticated = Boolean(req.authUser?.uid);
      if (!canAccessAcademyChallenge({ isAuthenticated, orderInTopic: challenge.orderInTopic })) {
        res.status(403).json({
          error: SIGN_UP_TO_UNLOCK_LABEL,
          errorCode: 'guest_access_locked',
          challengeId: challenge.challengeId,
          orderInTopic: challenge.orderInTopic,
        });
        return;
      }
      res.json({
        challengeId: challenge.challengeId,
        solutionBreakdown: buildUnlockedAcademySolution(challenge),
        revealedAt: new Date().toISOString(),
      });
    })
  );

  return router;
}
