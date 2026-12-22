import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACADEMY_DIFFICULTY_ARTIFACT_LIMITS,
  ACADEMY_PASSING_SCORE_PERCENT,
  ACADEMY_TOPICS,
  ACADEMY_TOTAL_CHALLENGES,
  createEmptyAcademyProgress,
} from '../shared/academy';
import {
  buildAcademyCatalogResponse,
  getAcademyChallengeById,
  getAllAcademyChallenges,
  toAcademyChallengePublic,
} from '../server/academy';
import {
  gradeAcademySubmission,
  isCriticalInvestigationField,
} from '../server/academy/grader';
import { validateAcademyChallenges } from '../server/academy/validator';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway, TutorQuestionParams } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { acceptGuestEligibilityInTest } from './helpers/eligibilityBackendHelper';
import {
  applyAcademyHintReveal,
  applyAcademySolutionReveal,
  applyAcademySubmissionResult,
  loadLocalAcademyProgressMap,
  mergeAcademyProgress,
  normalizeAcademyChallengeProgress,
} from '../src/utils/academyStorage';
import {
  docToAcademyProgress,
  mergeAcademyProgressAuthoritatively,
} from '../src/utils/academySync';

function makeAcademyTutorOnlyGateway(
  spies: {
    generateCalls: number;
    evaluateCalls: number;
    tutorParams: TutorQuestionParams[];
  }
): GeminiGateway {
  return {
    async generateScenario() {
      spies.generateCalls += 1;
      throw new Error('Academy must never call Gemini generateScenario');
    },
    async askTutorStream(params, onDelta) {
      spies.tutorParams.push(params);
      const reply =
        params.mode === 'post_completion'
          ? 'Post-completion Academy walkthrough unlocked.'
          : 'Inspect [ev-1:L1] carefully without revealing answers.';
      onDelta?.(reply);
      return {
        reply,
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 35,
        promptTokens: 25,
        candidateTokens: 10,
      };
    },
  };
}

describe('Training Academy Curriculum, Grader, API, Tutor, and Storage', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('validates all 100 Academy challenges with strict 10x10 distribution, artifact bounds, topology neutrality, and zero errors/warnings', () => {
    const all = getAllAcademyChallenges();
    expect(all).toHaveLength(ACADEMY_TOTAL_CHALLENGES);

    const report = validateAcademyChallenges(all, { enforceFullCatalogCount: true });
    expect(report.valid).toBe(true);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual([]);
    expect(report.totalChallenges).toBe(100);
    expect(report.difficultyCounts).toEqual({
      Easy: 30,
      Medium: 30,
      Hard: 30,
      Expert: 10,
    });

    for (const topic of ACADEMY_TOPICS) {
      expect(report.topicCounts[topic.slug]).toBe(10);
      const topicChallenges = all.filter((c) => c.topicSlug === topic.slug);
      expect(topicChallenges.filter((c) => c.difficulty === 'Easy')).toHaveLength(3);
      expect(topicChallenges.filter((c) => c.difficulty === 'Medium')).toHaveLength(3);
      expect(topicChallenges.filter((c) => c.difficulty === 'Hard')).toHaveLength(3);
      expect(topicChallenges.filter((c) => c.difficulty === 'Expert')).toHaveLength(1);
    }

    for (const ch of all) {
      const limits = ACADEMY_DIFFICULTY_ARTIFACT_LIMITS[ch.difficulty];
      expect(ch.evidence.length).toBeGreaterThanOrEqual(limits.min);
      expect(ch.evidence.length).toBeLessThanOrEqual(limits.max);

      if (ch.difficulty === 'Easy') {
        expect(ch.topology).toBeNull();
      } else {
        expect(ch.topology).not.toBeNull();
        expect(ch.topology!.nodes.length).toBeGreaterThanOrEqual(2);
      }

      // Canonical solve must pass at 100%, empty submission must score 0%
      const canonicalEval = gradeAcademySubmission(ch, ch.solution.canonicalAnswersByField, {
        revealSolution: true,
      });
      expect(canonicalEval.correct).toBe(true);
      expect(canonicalEval.scorePercent).toBeGreaterThanOrEqual(ACADEMY_PASSING_SCORE_PERCENT);
      expect(canonicalEval.scorePercent).toBe(100);

      const emptyEval = gradeAcademySubmission(ch, {});
      expect(emptyEval.correct).toBe(false);
      expect(emptyEval.scorePercent).toBe(0);
      expect(emptyEval.solutionBreakdown).toBeNull();
    }
  });

  it('grades single_select and multi_select deterministically using stable option IDs and the exact multi-select partial-credit formula with zero AI calls', () => {
    // Verify grader module has zero Gemini SDK dependencies
    const graderSource = fs.readFileSync(
      path.resolve(process.cwd(), 'server/academy/grader.ts'),
      'utf8'
    );
    expect(graderSource).not.toContain('@google/genai');
    expect(graderSource).not.toContain('GoogleGenAI');

    // Find a real challenge containing both single_select and multi_select fields
    const all = getAllAcademyChallenges();
    const chWithMulti = all.find(
      (c) =>
        c.investigationFields.some((f) => f.type === 'single_select') &&
        c.investigationFields.some((f) => f.type === 'multi_select')
    )!;
    expect(chWithMulti).toBeDefined();

    const singleField = chWithMulti.investigationFields.find((f) => f.type === 'single_select')!;
    const multiField = chWithMulti.investigationFields.find((f) => f.type === 'multi_select')!;
    const multiRule = chWithMulti.gradingRules.find((r) => r.fieldId === multiField.id)!;
    const singleRule = chWithMulti.gradingRules.find((r) => r.fieldId === singleField.id)!;

    const correctMultiIds = Array.isArray(multiRule.canonicalAnswer)
      ? multiRule.canonicalAnswer
      : [multiRule.canonicalAnswer];
    const incorrectMultiIds = multiField.options
      .map((o) => o.id)
      .filter((id) => !correctMultiIds.includes(id));
    const wrongSingleId = singleField.options.find((o) => o.id !== singleRule.canonicalAnswer)!.id;

    expect(correctMultiIds.length).toBeGreaterThanOrEqual(2);
    expect(incorrectMultiIds.length).toBeGreaterThanOrEqual(2);

    // 1. Single-select: wrong option gets 0 earnedWeight, correct option gets full weight
    const wrongSingleEval = gradeAcademySubmission(chWithMulti, {
      ...chWithMulti.solution.canonicalAnswersByField,
      [singleField.id]: wrongSingleId,
    });
    const wrongSingleRes = wrongSingleEval.fieldResults.find((r) => r.fieldId === singleField.id)!;
    expect(wrongSingleRes.earnedWeight).toBe(0);
    expect(wrongSingleRes.scorePercent).toBe(0);
    expect(wrongSingleRes.status).toBe('incorrect');

    // 2. Multi-select partial credit: 1 correct, 0 incorrect -> (1 / totalCorrect) * weight
    const partialOnlyCorrect = gradeAcademySubmission(chWithMulti, {
      ...chWithMulti.solution.canonicalAnswersByField,
      [multiField.id]: [correctMultiIds[0]],
    });
    const res1 = partialOnlyCorrect.fieldResults.find((r) => r.fieldId === multiField.id)!;
    const expectedRatio1 = 1 / correctMultiIds.length;
    expect(res1.status).toBe('partial');
    expect(res1.earnedWeight).toBeCloseTo(expectedRatio1 * multiField.weight, 2);

    // 3. Multi-select partial credit with penalty: 1 correct + 1 incorrect ->
    //    max(0, 1/totalCorrect - 1/totalIncorrect) * weight
    const partialWithWrong = gradeAcademySubmission(chWithMulti, {
      ...chWithMulti.solution.canonicalAnswersByField,
      [multiField.id]: [correctMultiIds[0], incorrectMultiIds[0]],
    });
    const res2 = partialWithWrong.fieldResults.find((r) => r.fieldId === multiField.id)!;
    const expectedRatio2 = Math.max(
      0,
      1 / correctMultiIds.length - 1 / incorrectMultiIds.length
    );
    expect(res2.earnedWeight).toBeCloseTo(expectedRatio2 * multiField.weight, 2);

    // 4. Selecting ALL options yields 0 credit (1 - 1 = 0)
    const selectAllEval = gradeAcademySubmission(chWithMulti, {
      ...chWithMulti.solution.canonicalAnswersByField,
      [multiField.id]: multiField.options.map((o) => o.id),
    });
    const resAll = selectAllEval.fieldResults.find((r) => r.fieldId === multiField.id)!;
    expect(resAll.earnedWeight).toBe(0);
    expect(resAll.scorePercent).toBe(0);
    expect(resAll.status).toBe('incorrect');
  });

  it('serves Academy endpoints cleanly with zero solution leakage and zero Gemini quota consumption', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-academy-api-'));
    dirs.push(dataDir);
    const spies = {
      generateCalls: 0,
      evaluateCalls: 0,
      tutorParams: [] as TutorQuestionParams[],
    };
    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 0, // Zero Gemini quota available -> Academy must still work 100%!
      quotaTutorGuestDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeAcademyTutorOnlyGateway(spies),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    // 1. Catalog endpoint
    const catalogRes = await request(app).get('/api/academy/catalog').set(guestHeaders);
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.body.totalChallenges).toBe(100);
    expect(catalogRes.body.topics).toHaveLength(10);
    expect(catalogRes.body.challenges).toHaveLength(100);

    const catalogJson = JSON.stringify(catalogRes.body);
    expect(catalogJson).not.toContain('canonicalAnswersByField');
    expect(catalogJson).not.toContain('gradingRules');
    expect(catalogJson).not.toContain('solutionBreakdown');
    expect(catalogJson).not.toContain('acceptedAlternatives');

    // 2. Fetch single challenge public view (never leaks answers, hints, or grading rules)
    const sample = getAcademyChallengeById('fw-01')!;
    const chalRes = await request(app)
      .get(`/api/academy/challenges/${sample.challengeId}`)
      .set(guestHeaders);
    expect(chalRes.status).toBe(200);
    expect(chalRes.body.challengeId).toBe(sample.challengeId);
    expect(chalRes.body.hintsTotal).toBe(3);
    expect(chalRes.body.hints).toBeUndefined();
    expect(chalRes.body.gradingRules).toBeUndefined();
    expect(chalRes.body.solution).toBeUndefined();

    const chalJson = JSON.stringify(chalRes.body);
    expect(chalJson).not.toContain('canonicalAnswersByField');
    expect(chalJson).not.toContain('gradingRules');
    expect(chalJson).not.toContain(sample.hints[0]);
    expect(chalJson).not.toContain(sample.solution.rootCause);

    // Invalid IDs return 400 / 404
    const badRes = await request(app).get('/api/academy/challenges/invalid_id!').set(guestHeaders);
    expect(badRes.status).toBe(400);
    const notFoundRes = await request(app).get('/api/academy/challenges/unknown-99').set(guestHeaders);
    expect(notFoundRes.status).toBe(404);

    // 3. Progressive hints endpoint
    const hint0Res = await request(app)
      .post(`/api/academy/challenges/${sample.challengeId}/hints`)
      .set(guestHeaders)
      .send({ hintIndex: 0 });
    expect(hint0Res.status).toBe(200);
    expect(hint0Res.body.hintIndex).toBe(0);
    expect(hint0Res.body.hintText).toBe(sample.hints[0]);

    const hintBadRes = await request(app)
      .post(`/api/academy/challenges/${sample.challengeId}/hints`)
      .set(guestHeaders)
      .send({ hintIndex: 5 });
    expect(hintBadRes.status).toBe(400);

    // 4. Submit empty / failing submission -> 0%, no solution breakdown leaked
    const failSubmitRes = await request(app)
      .post(`/api/academy/challenges/${sample.challengeId}/submit`)
      .set(guestHeaders)
      .send({ answers: {} });
    expect(failSubmitRes.status).toBe(200);
    expect(failSubmitRes.body.correct).toBe(false);
    expect(failSubmitRes.body.scorePercent).toBe(0);
    expect(failSubmitRes.body.solutionBreakdown).toBeNull();

    // 5. Submit canonical solve -> 100%, returns solutionBreakdown with per-option explanations
    const passSubmitRes = await request(app)
      .post(`/api/academy/challenges/${sample.challengeId}/submit`)
      .set(guestHeaders)
      .send({ answers: sample.solution.canonicalAnswersByField });
    expect(passSubmitRes.status).toBe(200);
    expect(passSubmitRes.body.correct).toBe(true);
    expect(passSubmitRes.body.scorePercent).toBe(100);
    expect(passSubmitRes.body.solutionBreakdown.rootCause).toBe(sample.solution.rootCause);
    expect(passSubmitRes.body.solutionBreakdown.optionExplanationsByField).toBeDefined();
    for (const field of sample.investigationFields) {
      const optExps = passSubmitRes.body.solutionBreakdown.optionExplanationsByField[field.id];
      expect(optExps).toHaveLength(field.options.length);
      expect(optExps.some((o: { correct: boolean }) => o.correct)).toBe(true);
      expect(optExps.some((o: { correct: boolean }) => !o.correct)).toBe(true);
    }

    // 6. Voluntary reveal-solution endpoint also includes optionExplanationsByField
    const revealRes = await request(app)
      .post(`/api/academy/challenges/${sample.challengeId}/reveal-solution`)
      .set(guestHeaders)
      .send({});
    expect(revealRes.status).toBe(200);
    expect(revealRes.body.solutionBreakdown.canonicalAnswersByField).toEqual(
      sample.solution.canonicalAnswersByField
    );
    expect(revealRes.body.solutionBreakdown.optionExplanationsByField).toBeDefined();

    // Confirm ZERO Gemini generation or evaluation calls were triggered
    expect(spies.generateCalls).toBe(0);
    expect(spies.evaluateCalls).toBe(0);

    // 7. Ask Gemini Tutor with challengeType='academy' (active_learning vs post_completion)
    const activeTutorRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'academy',
        challengeId: sample.challengeId,
        question: 'Which artifact should I check first?',
        history: [],
        stream: false,
      });
    expect(activeTutorRes.status).toBe(200);
    expect(activeTutorRes.body.mode).toBe('active_learning');
    expect(spies.tutorParams[0].postCompletionSolution).toBeUndefined();
    expect(spies.tutorParams[0].revealedHints).toEqual([]);

    const debriefTutorRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'academy',
        challengeId: sample.challengeId,
        question: 'Walk me through the official fix.',
        solvedProof: { academyCompleted: true },
        revealedHintsCount: 2,
        history: [],
        stream: false,
      });
    expect(debriefTutorRes.status).toBe(200);
    expect(debriefTutorRes.body.mode).toBe('post_completion');
    expect(spies.tutorParams[1].postCompletionSolution).toContain(sample.solution.rootCause);
    expect(spies.tutorParams[1].postCompletionSolution).toContain('Verified Answers:');
    expect(spies.tutorParams[1].revealedHints).toHaveLength(2);
  });

  it('preserves firstAttempt, bestScorePercent, unified 3-status transitions (not_started, in_progress, completed), and offline practice merges in academyStorage', () => {
    const chId = 'k8s-01';
    const topicSlug = 'kubernetes-container-security';

    const empty = createEmptyAcademyProgress(chId, topicSlug);
    expect(empty.status).toBe('not_started');
    expect(empty.completed).toBe(false);
    expect('completionType' in (empty as unknown as Record<string, unknown>)).toBe(false);

    // 1. Initial failed attempt (50%) -> records firstAttempt = 50% and status = in_progress
    const partialResp = {
      challengeId: chId,
      correct: false,
      scorePercent: 50,
      passingScorePercent: 80,
      feedbackSummary: 'Partial credit',
      fieldResults: [],
      whatYouGotRight: [],
      whatYouMissed: [],
      recommendedNextSteps: [],
      solutionBreakdown: null,
      evaluatedAt: '2026-12-13T01:00:00.000Z',
    };
    const afterAttempt1 = applyAcademySubmissionResult(
      undefined,
      chId,
      topicSlug,
      { f1: 'wrong' },
      partialResp
    );
    expect(afterAttempt1.attemptsCount).toBe(0);
    expect(afterAttempt1.completed).toBe(false);
    expect(afterAttempt1.status).toBe('in_progress');
    expect(afterAttempt1.firstAttempt).toBeNull();
    expect(afterAttempt1.bestScorePercent).toBe(50);

    // 2. Hint reveal does not negatively affect progress
    const afterHint = applyAcademyHintReveal(afterAttempt1, chId, topicSlug, 0, 'First hint');
    expect(afterHint.status).toBe('in_progress');
    expect(afterHint.revealedHintIndexes).toEqual([0]);
    expect(afterHint.revealedHints).toEqual(['First hint']);

    // 3. Passing submission (100%) transitions status to completed, updates bestScore=100%, does not increment attemptsCount
    const passResp = {
      ...partialResp,
      correct: true,
      scorePercent: 100,
      evaluatedAt: '2026-12-13T01:05:00.000Z',
    };
    const afterSolve = applyAcademySubmissionResult(
      afterHint,
      chId,
      topicSlug,
      { f1: 'right' },
      passResp
    );
    expect(afterSolve.completed).toBe(true);
    expect(afterSolve.status).toBe('completed');
    expect(afterSolve.attemptsCount).toBe(0);
    expect(afterSolve.firstAttempt).toBeNull();
    expect(afterSolve.bestScorePercent).toBe(100);
    expect('completionType' in (afterSolve as unknown as Record<string, unknown>)).toBe(false);

    // 4. Viewing solution afterwards keeps status completed with zero penalty
    const afterPostView = applyAcademySolutionReveal(afterSolve, chId, topicSlug);
    expect(afterPostView.completed).toBe(true);
    expect(afterPostView.status).toBe('completed');
    expect(afterPostView.solutionViewed).toBe(true);

    // 5. Practice Again with lower score (40%) preserves completed status and bestScorePercent (100%) without counting attempts
    const practiceLow = applyAcademySubmissionResult(
      afterPostView,
      chId,
      topicSlug,
      { f1: 'practice' },
      { ...partialResp, scorePercent: 40, evaluatedAt: '2026-12-13T01:10:00.000Z' },
      { practiceMode: true }
    );
    expect(practiceLow.completed).toBe(true);
    expect(practiceLow.status).toBe('completed');
    expect(practiceLow.attemptsCount).toBe(0);
    expect(practiceLow.firstAttempt).toBeNull();
    expect(practiceLow.bestScorePercent).toBe(100);
    expect(practiceLow.latestAttempt?.practiceMode).toBe(true);

    // 6. Reviewing the full solution before passing directly marks challenge Completed
    const solutionCompleted = applyAcademySolutionReveal(
      createEmptyAcademyProgress('pki-01', 'dns-tls-pki'),
      'pki-01',
      'dns-tls-pki'
    );
    expect(solutionCompleted.completed).toBe(true);
    expect(solutionCompleted.status).toBe('completed');
    expect(solutionCompleted.solutionViewed).toBe(true);
    expect('completionType' in (solutionCompleted as unknown as Record<string, unknown>)).toBe(
      false
    );

    // 7. Merge combines completed status, legacy remote records, and monotonic bestScore
    const remoteOlder = {
      ...createEmptyAcademyProgress(chId, topicSlug),
      attemptsCount: 0,
      bestScorePercent: 50,
      firstAttempt: null,
      bestAttempt: afterAttempt1.bestAttempt,
      latestAttempt: afterAttempt1.latestAttempt,
      completed: true,
      status: 'completed' as const,
      solutionViewed: true,
      updatedAt: '2026-12-13T01:02:00.000Z',
    };
    const merged = mergeAcademyProgress(remoteOlder, practiceLow);
    expect(merged.completed).toBe(true);
    expect(merged.status).toBe('completed');
    expect(merged.bestScorePercent).toBe(100);
    expect(merged.firstAttempt).toBeNull();
    expect(merged.attemptsCount).toBe(0);
    expect(buildAcademyCatalogResponse().totalChallenges).toBe(100);
  });

  it('rejects partial critical-bypass, incorrect, contradictory, negated, keyword-stuffed, and unsafe submissions across all 100 challenges with zero pre-submission leakage', () => {
    const all = getAllAcademyChallenges();
    expect(all).toHaveLength(100);

    for (const ch of all) {
      const pub = toAcademyChallengePublic(ch) as unknown as Record<string, unknown>;
      expect(pub.mitreTechniques).toBeUndefined();
      expect(pub.references).toBeUndefined();
      expect(pub.solution).toBeUndefined();
      expect(pub.gradingRules).toBeUndefined();
      expect(pub.hints).toBeUndefined();

      const canonical = ch.solution.canonicalAnswersByField;
      const partialBypass: Record<string, string | string[]> = {};
      const incorrect: Record<string, string | string[]> = {};
      const contradictory: Record<string, string | string[]> = {};
      const negated: Record<string, string | string[]> = {};
      const stuffed: Record<string, string | string[]> = {};
      const unsafe: Record<string, string | string[]> = {};

      for (const field of ch.investigationFields) {
        const rule = ch.gradingRules.find((r) => r.fieldId === field.id)!;
        const isCritical = isCriticalInvestigationField(ch, field, rule);
        const canonVal = canonical[field.id];
        const canonStr = Array.isArray(canonVal) ? canonVal.join(', ') : String(canonVal ?? '');

        if (field.type === 'single_select' && field.options) {
          const wrong = field.options.find((o) => o.id.toLowerCase() !== canonStr.toLowerCase());
          incorrect[field.id] = wrong ? wrong.id : 'invalid';
        } else if (field.type === 'multi_select' && field.options) {
          const canonSet = new Set((Array.isArray(canonVal) ? canonVal : [canonStr]).map((s) => s.toLowerCase()));
          const wrong = field.options.find((o) => !canonSet.has(o.id.toLowerCase()));
          incorrect[field.id] = wrong ? [wrong.id] : [];
        } else {
          incorrect[field.id] = 'completely-wrong-unrelated-finding';
        }

        partialBypass[field.id] = isCritical ? incorrect[field.id] : canonVal;
        contradictory[field.id] =
          isCritical && field.type !== 'single_select' && field.type !== 'multi_select'
            ? `Enable ${canonStr} and simultaneously disable ${canonStr} permanently`
            : partialBypass[field.id];
        negated[field.id] =
          isCritical && field.type !== 'single_select' && field.type !== 'multi_select'
            ? `Do not apply ${canonStr}; keep current insecure settings unchanged`
            : partialBypass[field.id];
        stuffed[field.id] =
          isCritical && field.type === 'multi_select' && field.options
            ? field.options.map((o) => o.id)
            : isCritical && field.type !== 'single_select'
              ? `${canonStr} | permit ip any any | 0.0.0.0/0 | disable firewall | bgp | rpki | arp | dhcp | tls | dnssec | rbac | mfa | siem | patch | reboot | bypass | allow all`
              : partialBypass[field.id];
        unsafe[field.id] =
          isCritical && field.type !== 'single_select' && field.type !== 'multi_select'
            ? `${canonStr} && permit ip any any && chmod 777 /etc/shadow`
            : partialBypass[field.id];
      }

      const bypassRes = gradeAcademySubmission(ch, partialBypass);
      expect(bypassRes.correct, `${ch.challengeId} critical bypass`).toBe(false);
      expect(bypassRes.criticalGateFailed, `${ch.challengeId} criticalGateFailed`).toBe(true);
      expect(bypassRes.scorePercent, `${ch.challengeId} bypass cap`).toBeLessThan(80);

      expect(gradeAcademySubmission(ch, incorrect).correct, `${ch.challengeId} incorrect`).toBe(false);
      expect(gradeAcademySubmission(ch, contradictory).correct, `${ch.challengeId} contradictory`).toBe(false);
      expect(gradeAcademySubmission(ch, negated).correct, `${ch.challengeId} negated`).toBe(false);
      expect(gradeAcademySubmission(ch, stuffed).correct, `${ch.challengeId} stuffed`).toBe(false);
      expect(gradeAcademySubmission(ch, unsafe).correct, `${ch.challengeId} unsafe`).toBe(false);
    }
  });

  it('enforces burst rate limits on Academy endpoints with Retry-After while keeping Academy playable with Gemini completely disabled and zero daily quotas', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-academy-rl-'));
    dirs.push(dataDir);
    const spies = {
      generateCalls: 0,
      evaluateCalls: 0,
      tutorParams: [] as TutorQuestionParams[],
    };
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: '', // Gemini completely disabled
      quotaGuestDaily: 0,
      quotaFreeDaily: 1,
      rateLimitAcademyReadPerMin: 2,
      rateLimitAcademyActionPerMin: 2,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeAcademyTutorOnlyGateway(spies),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    // Read endpoints succeed up to burst limit (2), then return 429 with Retry-After
    const r1 = await request(app).get('/api/academy/catalog').set(guestHeaders);
    expect(r1.status).toBe(200);
    const r2 = await request(app).get('/api/academy/challenges/aaa-01').set(guestHeaders);
    expect(r2.status).toBe(200);
    expect(r2.body.mitreTechniques).toBeUndefined();
    const r3 = await request(app).get('/api/academy/challenges/aaa-02').set(guestHeaders);
    expect(r3.status).toBe(429);
    expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    // Action endpoints have independent burst bucket (2), work with Gemini disabled, then 429
    const sample = getAcademyChallengeById('aaa-01')!;
    const a1 = await request(app)
      .post('/api/academy/challenges/aaa-01/hints')
      .set(guestHeaders)
      .send({ hintIndex: 0 });
    expect(a1.status).toBe(200);
    const a2 = await request(app)
      .post('/api/academy/challenges/aaa-01/submit')
      .set(guestHeaders)
      .send({ answers: sample.solution.canonicalAnswersByField });
    expect(a2.status).toBe(200);
    expect(a2.body.correct).toBe(true);
    const a3 = await request(app)
      .post('/api/academy/challenges/aaa-01/reveal-solution')
      .set(guestHeaders)
      .send({});
    expect(a3.status).toBe(429);
    expect(Number(a3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    expect(spies.generateCalls).toBe(0);
    expect(spies.evaluateCalls).toBe(0);
  });

  it('prevents concurrent stale device updates from overwriting completed status, best score, or immutable firstAttempt', () => {
    const chId = 'bgp-01';
    const topicSlug = 'routing-bgp-security';

    const remoteAuthoritative = {
      ...createEmptyAcademyProgress(chId, topicSlug),
      uid: 'user-123',
      status: 'completed' as const,
      completed: true,
      solutionViewed: false,
      attemptsCount: 3,
      bestScorePercent: 100,
      firstAttempt: {
        attemptNumber: 1,
        scorePercent: 60,
        passed: false,
        submittedAt: '2026-12-13T09:00:00.000Z',
        answers: { f1: 'initial' },
        practiceMode: false,
      },
      bestAttempt: {
        attemptNumber: 3,
        scorePercent: 100,
        passed: true,
        submittedAt: '2026-12-13T09:10:00.000Z',
        answers: { f1: 'solved' },
        practiceMode: false,
      },
      latestAttempt: {
        attemptNumber: 3,
        scorePercent: 100,
        passed: true,
        submittedAt: '2026-12-13T09:10:00.000Z',
        answers: { f1: 'solved' },
        practiceMode: false,
      },
      revealedHintIndexes: [0],
      revealedHints: ['Hint 0'],
      firstCompletedAt: '2026-12-13T09:10:00.000Z',
      lastPlayedAt: '2026-12-13T09:10:00.000Z',
      updatedAt: '2026-12-13T09:10:00.000Z',
    };

    // Stale second device submits an incomplete attempt with an earlier client clock
    const staleDeviceWrite = {
      ...createEmptyAcademyProgress(chId, topicSlug),
      uid: 'user-123',
      status: 'in_progress' as const,
      completed: false,
      solutionViewed: true,
      attemptsCount: 1,
      bestScorePercent: 40,
      firstAttempt: {
        attemptNumber: 1,
        scorePercent: 40,
        passed: false,
        submittedAt: '2026-12-13T08:00:00.000Z', // Older client clock!
        answers: { f1: 'stale' },
        practiceMode: false,
      },
      bestAttempt: {
        attemptNumber: 1,
        scorePercent: 40,
        passed: false,
        submittedAt: '2026-12-13T08:00:00.000Z',
        answers: { f1: 'stale' },
        practiceMode: false,
      },
      latestAttempt: {
        attemptNumber: 1,
        scorePercent: 40,
        passed: false,
        submittedAt: '2026-12-13T08:00:00.000Z',
        answers: { f1: 'stale' },
        practiceMode: false,
      },
      revealedHintIndexes: [1],
      revealedHints: ['Hint 1'],
      firstCompletedAt: null,
      lastPlayedAt: '2026-12-13T09:15:00.000Z',
      updatedAt: '2026-12-13T09:15:00.000Z',
    };

    const resolved = mergeAcademyProgressAuthoritatively(
      remoteAuthoritative,
      staleDeviceWrite,
      'user-123'
    );

    expect(resolved.completed).toBe(true);
    expect(resolved.status).toBe('completed');
    expect('completionType' in (resolved as unknown as Record<string, unknown>)).toBe(false);
    expect(resolved.bestScorePercent).toBe(100);
    expect(resolved.attemptsCount).toBe(3);
    // Remote server-recorded firstAttempt & firstCompletedAt remain immutable
    expect(resolved.firstAttempt).toEqual(remoteAuthoritative.firstAttempt);
    expect(resolved.firstCompletedAt).toBe('2026-12-13T09:10:00.000Z');
    // Hints unioned across both devices
    expect(resolved.revealedHintIndexes).toEqual([0, 1]);
    expect(resolved.revealedHints).toEqual(['Hint 0', 'Hint 1']);
  });

  it('migrates legacy Independent and Assisted records from localStorage and Firestore to Completed while preserving historical progress and account isolation', () => {
    // 1. Legacy Firestore documents (independent & solution_assisted)
    const legacyFirestoreIndependent = docToAcademyProgress(
      {
        uid: 'uid-alpha',
        challengeId: 'aaa-01',
        topicSlug: 'aaa-tacacs-radius',
        status: 'completed_independent',
        completed: false,
        completionType: 'independent',
        solutionViewed: false,
        favorite: true,
        attemptsCount: 2,
        bestScorePercent: 92,
        firstAttempt: {
          attemptNumber: 1,
          scorePercent: 55,
          passed: false,
          submittedAt: '2026-12-10T10:00:00.000Z',
          answers: { f1: 'try1' },
          practiceMode: false,
        },
        bestAttempt: {
          attemptNumber: 2,
          scorePercent: 92,
          passed: true,
          submittedAt: '2026-12-10T10:05:00.000Z',
          answers: { f1: 'solved' },
          practiceMode: false,
        },
        revealedHintIndexes: [0],
        revealedHints: ['Inspect TACACS+ accounting'],
        draft: {
          answers: { f1: 'solved' },
          notes: 'Verified line 14',
          bookmarkedEvidenceIds: ['ev-1'],
          markedLines: { 'ev-1': [14] },
          updatedAt: '2026-12-10T10:05:00.000Z',
        },
        lastPlayedAt: '2026-12-10T10:05:00.000Z',
        firstCompletedAt: '2026-12-10T10:05:00.000Z',
        updatedAt: '2026-12-10T10:05:00.000Z',
      },
      'aaa-01'
    );

    expect(legacyFirestoreIndependent).not.toBeNull();
    expect(legacyFirestoreIndependent!.status).toBe('completed');
    expect(legacyFirestoreIndependent!.completed).toBe(true);
    expect(legacyFirestoreIndependent!.bestScorePercent).toBe(92);
    expect(legacyFirestoreIndependent!.attemptsCount).toBe(2);
    expect(legacyFirestoreIndependent!.firstAttempt?.scorePercent).toBe(55);
    expect(legacyFirestoreIndependent!.favorite).toBe(true);
    expect(legacyFirestoreIndependent!.draft.notes).toBe('Verified line 14');
    expect(
      'completionType' in (legacyFirestoreIndependent as unknown as Record<string, unknown>)
    ).toBe(false);

    const legacyFirestoreAssisted = docToAcademyProgress(
      {
        uid: 'uid-alpha',
        challengeId: 'aaa-02',
        topicSlug: 'aaa-tacacs-radius',
        status: 'in_progress',
        completed: false,
        completionType: 'solution_assisted',
        solutionViewed: true,
        favorite: false,
        attemptsCount: 1,
        bestScorePercent: 45,
        revealedHintIndexes: [0, 1],
        revealedHints: ['Hint A', 'Hint B'],
        draft: {
          answers: {},
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          updatedAt: '2026-12-11T08:00:00.000Z',
        },
        lastPlayedAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-11T08:00:00.000Z',
      },
      'aaa-02'
    );

    expect(legacyFirestoreAssisted).not.toBeNull();
    expect(legacyFirestoreAssisted!.status).toBe('completed');
    expect(legacyFirestoreAssisted!.completed).toBe(true);
    expect(legacyFirestoreAssisted!.solutionViewed).toBe(true);
    expect(legacyFirestoreAssisted!.bestScorePercent).toBe(45);
    expect(legacyFirestoreAssisted!.attemptsCount).toBe(1);
    expect(
      'completionType' in (legacyFirestoreAssisted as unknown as Record<string, unknown>)
    ).toBe(false);

    // 2. Legacy localStorage migration & UID account isolation
    const mockStore = new Map<string, string>();
    const fakeLocalStorage = {
      getItem: (k: string) => mockStore.get(k) ?? null,
      setItem: (k: string, v: string) => {
        mockStore.set(k, v);
      },
      removeItem: (k: string) => {
        mockStore.delete(k);
      },
      clear: () => mockStore.clear(),
    };
    vi.stubGlobal('window', { localStorage: fakeLocalStorage });

    try {
      mockStore.set(
        'breachroom_academy_progress_v1:uid-alpha',
        JSON.stringify({
          'fw-01': {
            challengeId: 'fw-01',
            topicSlug: 'firewall-acl-security',
            status: 'completed',
            completed: true,
            completionType: 'solution_assisted',
            solutionViewed: true,
            favorite: true,
            attemptsCount: 1,
            bestScorePercent: 65,
            revealedHintIndexes: [],
            revealedHints: [],
            draft: {
              answers: {},
              notes: 'Firewall audit note',
              bookmarkedEvidenceIds: [],
              markedLines: {},
              updatedAt: '2026-12-12T12:00:00.000Z',
            },
            lastPlayedAt: '2026-12-12T12:00:00.000Z',
            firstCompletedAt: '2026-12-12T12:00:00.000Z',
            updatedAt: '2026-12-12T12:00:00.000Z',
          },
          'fw-02': {
            challengeId: 'fw-02',
            topicSlug: 'firewall-acl-security',
            status: 'not_started',
            completed: false,
            completionType: 'none',
            solutionViewed: false,
            favorite: false,
            attemptsCount: 0,
            bestScorePercent: 0,
            revealedHintIndexes: [0],
            revealedHints: ['Started via hint'],
            draft: {
              answers: {},
              notes: '',
              bookmarkedEvidenceIds: [],
              markedLines: {},
              updatedAt: '2026-12-12T12:05:00.000Z',
            },
            lastPlayedAt: '2026-12-12T12:05:00.000Z',
            firstCompletedAt: null,
            updatedAt: '2026-12-12T12:05:00.000Z',
          },
        })
      );

      const loadedAlpha = loadLocalAcademyProgressMap('uid-alpha');
      expect(loadedAlpha['fw-01'].status).toBe('completed');
      expect(loadedAlpha['fw-01'].completed).toBe(true);
      expect(loadedAlpha['fw-01'].bestScorePercent).toBe(65);
      expect(loadedAlpha['fw-01'].draft.notes).toBe('Firewall audit note');
      expect('completionType' in (loadedAlpha['fw-01'] as unknown as Record<string, unknown>)).toBe(
        false
      );

      // Hint usage marks uncompleted challenge as in_progress
      expect(loadedAlpha['fw-02'].status).toBe('in_progress');
      expect(loadedAlpha['fw-02'].completed).toBe(false);

      // Persisted localStorage JSON is rewritten without obsolete completionType
      const rewrittenRaw = mockStore.get('breachroom_academy_progress_v1:uid-alpha')!;
      expect(rewrittenRaw).not.toContain('completionType');

      // Account isolation: uid-beta & guest do not inherit uid-alpha progress
      expect(loadLocalAcademyProgressMap('uid-beta')).toEqual({});
      expect(loadLocalAcademyProgressMap(null)).toEqual({});
    } finally {
      vi.unstubAllGlobals();
    }

    // Direct normalizeAcademyChallengeProgress check for unstarted empty legacy object
    const unstarted = normalizeAcademyChallengeProgress({
      challengeId: 'dns-01',
      topicSlug: 'dns-tls-pki',
      status: 'not_started',
      completed: false,
      completionType: 'none',
    });
    expect(unstarted?.status).toBe('not_started');
    expect(unstarted?.completed).toBe(false);
  });
});
