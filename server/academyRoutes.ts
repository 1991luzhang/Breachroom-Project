import type { NextFunction, Request, Response, Router } from 'express';
import { Router as createRouter } from 'express';
import {
  buildAcademyCatalogResponse,
  getAcademyChallengeById,
  toAcademyChallengePublic,
} from './academy';
import { gradeAcademySubmission } from './academy/grader';

type AsyncHandler = (
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
) => (req: Request, res: Response, next: NextFunction) => void;

const VALID_ACADEMY_CHALLENGE_ID_RE = /^[a-z0-9-]{2,64}$/;

export function createAcademyRouter(asyncHandler: AsyncHandler): Router {
  const router = createRouter();

  // Public static curriculum catalog (zero answers, hints, or grading rules)
  router.get(
    '/catalog',
    asyncHandler(async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(buildAcademyCatalogResponse());
    })
  );

  // Public challenge briefing, evidence artifacts, topology, and investigation fields
  // (never includes canonical answers, grading rules, unrevealed hints, or solution)
  router.get(
    '/challenges/:challengeId',
    asyncHandler(async (req, res) => {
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
      res.setHeader('Cache-Control', 'no-store');
      res.json(toAcademyChallengePublic(challenge));
    })
  );

  // Reveal progressive hint by 0-based index (0, 1, or 2) with ZERO penalties or Gemini calls
  router.post(
    '/challenges/:challengeId/hints',
    asyncHandler(async (req, res) => {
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

  // Deterministic server-side grading — unlimited retries, zero Gemini usage, zero leaderboard impact
  router.post(
    '/challenges/:challengeId/submit',
    asyncHandler(async (req, res) => {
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
      const body = (req.body ?? {}) as Record<string, unknown>;
      const rawAnswers = body.answers;
      if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
        res.status(400).json({ error: 'Request body must include an answers object.' });
        return;
      }

      const sanitizedAnswers: Record<string, string | string[]> = {};
      for (const field of challenge.investigationFields) {
        const val = (rawAnswers as Record<string, unknown>)[field.id];
        if (Array.isArray(val)) {
          sanitizedAnswers[field.id] = val
            .filter((item): item is string => typeof item === 'string')
            .slice(0, 20)
            .map((s) => s.slice(0, 300));
        } else if (typeof val === 'string') {
          sanitizedAnswers[field.id] = val.slice(0, 2000);
        }
      }

      const revealSolution = body.alreadyUnlockedSolution === true;
      const result = gradeAcademySubmission(challenge, sanitizedAnswers, {
        revealSolution,
      });
      res.json(result);
    })
  );

  // Voluntary solution reveal (no score/quota penalty; marks solution-assisted completion on client)
  router.post(
    '/challenges/:challengeId/reveal-solution',
    asyncHandler(async (req, res) => {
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
      res.json({
        challengeId: challenge.challengeId,
        solutionBreakdown: challenge.solution,
        revealedAt: new Date().toISOString(),
      });
    })
  );

  return router;
}
