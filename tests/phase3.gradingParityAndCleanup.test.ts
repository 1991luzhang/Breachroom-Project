import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAllAcademyChallenges } from '../server/academy';
import { gradeAcademySubmission } from '../server/academy/grader';
import { createApp } from '../server/app';
import { loadServerConfig } from '../server/config';
import {
  gradeDynamicSelectionSubmission,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from '../server/dynamicGrader';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  applyAcademySolutionReveal,
  applyAcademySubmissionResult,
  mergeAcademyProgress,
} from '../src/utils/academyStorage';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';
import {
  acceptGuestEligibilityInTest,
  wrapTokenVerifierWithTestEligibility,
} from './helpers/eligibilityBackendHelper';

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase3-parity-'));
}

describe('Phase 3: Academy & Dynamic grading parity, replay safety, and obsolete AI grading cleanup', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('produces identical deterministic single-select and multi-select partial-credit scores across Academy and Dynamic', () => {
    const allAcademy = getAllAcademyChallenges();
    const sharedOptions = [
      { id: 'opt_a', label: 'Primary root cause config flaw on core router' },
      { id: 'opt_b', label: 'Secondary missing egress validation control' },
      { id: 'opt_c', label: 'Benign NTP synchronization jitter event' },
      { id: 'opt_d', label: 'Routine SNMP polling interval mismatch' },
      { id: 'opt_e', label: 'Expected standby HSRP preemption state' },
      { id: 'opt_f', label: 'Scheduled nightly backup transfer window' },
    ];

    const dynamicFields: DynamicInvestigationField[] = [
      {
        id: 'task_single',
        label: 'Primary Cause',
        prompt: 'Select the primary cause.',
        type: 'single_select',
        weight: 40,
        required: true,
        expectedSelectionCount: 1,
        options: sharedOptions,
      },
      {
        id: 'task_multi',
        label: 'Remediation Controls',
        prompt: 'Select all 2 required remediation controls.',
        type: 'multi_select',
        weight: 60,
        required: true,
        expectedSelectionCount: 2,
        options: sharedOptions,
      },
    ];

    const dynamicRules: DynamicFieldGradingRule[] = [
      {
        fieldId: 'task_single',
        canonicalAnswer: 'opt_a',
        critical: true,
        optionExplanations: {},
        missedGuidance: 'Check the core router config.',
      },
      {
        fieldId: 'task_multi',
        canonicalAnswer: ['opt_a', 'opt_b'],
        critical: false,
        optionExplanations: {},
        missedGuidance: 'Review both required controls.',
      },
    ];

    const academyChallenge = {
      ...allAcademy[0],
      investigationFields: dynamicFields.map((f) => ({
        ...f,
        required: true,
      })),
      gradingRules: dynamicRules.map((r) => ({
        fieldId: r.fieldId,
        canonicalAnswer: r.canonicalAnswer,
        critical: r.critical,
        missedGuidance: r.missedGuidance,
        optionExplanations: r.optionExplanations,
      })),
    };

    const cases: Array<{ name: string; answers: Record<string, string | string[]> }> = [
      { name: 'all correct', answers: { task_single: 'opt_a', task_multi: ['opt_a', 'opt_b'] } },
      { name: 'partial multi (1/2 correct, 0 wrong)', answers: { task_single: 'opt_a', task_multi: ['opt_a'] } },
      { name: 'partial multi (1/2 correct, 1/4 wrong)', answers: { task_single: 'opt_a', task_multi: ['opt_a', 'opt_c'] } },
      { name: 'select all options earns 0 on multi', answers: { task_single: 'opt_a', task_multi: sharedOptions.map((o) => o.id) } },
      { name: '1 correct + 2 wrong clamps at 0', answers: { task_single: 'opt_a', task_multi: ['opt_a', 'opt_c', 'opt_d'] } },
      { name: 'empty submission', answers: {} },
      { name: 'all incorrect', answers: { task_single: 'opt_c', task_multi: ['opt_c', 'opt_d'] } },
    ];

    for (const tc of cases) {
      const dyn = gradeDynamicSelectionSubmission({
        investigationFields: dynamicFields,
        gradingRules: dynamicRules,
        submittedAnswers: tc.answers,
      });
      const acad = gradeAcademySubmission(academyChallenge, tc.answers);

      expect(dyn.scorePercent, tc.name).toBe(acad.scorePercent);
      expect(dyn.correct, tc.name).toBe(acad.correct);
      expect(dyn.scorePercent, tc.name).toBeGreaterThanOrEqual(0);
      expect(dyn.scorePercent, tc.name).toBeLessThanOrEqual(100);
      expect(dyn.fieldResults[1].earnedWeight, tc.name).toBe(acad.fieldResults[1].earnedWeight);

      if (tc.name === 'select all options earns 0 on multi') {
        expect(dyn.fieldResults[1].earnedWeight).toBe(0);
        expect(dyn.fieldResults[1].scorePercent).toBe(0);
        expect(acad.fieldResults[1].earnedWeight).toBe(0);
        expect(acad.fieldResults[1].scorePercent).toBe(0);
      }

      if (tc.name === 'partial multi (1/2 correct, 1/4 wrong)') {
        // (1/2 - 1/4) * 60 = 15 earnedWeight, 25% field score
        expect(dyn.fieldResults[1].earnedWeight).toBe(15);
        expect(dyn.fieldResults[1].scorePercent).toBe(25);
        expect(acad.fieldResults[1].earnedWeight).toBe(15);
      }

      // Identical submissions produce identical results
      const dynRepeat = gradeDynamicSelectionSubmission({
        investigationFields: dynamicFields,
        gradingRules: dynamicRules,
        submittedAnswers: tc.answers,
      });
      expect(dynRepeat.scorePercent).toBe(dyn.scorePercent);
      expect(dynRepeat.fieldResults.map((f) => f.earnedWeight)).toEqual(
        dyn.fieldResults.map((f) => f.earnedWeight)
      );
    }
  });

  it('never leaks canonical answers across all 100 Academy challenges and grades every challenge with selecting-all = 0', () => {
    const allAcademy = getAllAcademyChallenges();
    expect(allAcademy.length).toBe(100);
    for (const challenge of allAcademy) {
      const allOptionsAnswers: Record<string, string | string[]> = {};
      const canonicalAnswers: Record<string, string | string[]> = {};

      for (const field of challenge.investigationFields) {
        const rule = challenge.gradingRules.find((r) => r.fieldId === field.id);
        expect(rule, `${challenge.challengeId}:${field.id}`).toBeDefined();
        canonicalAnswers[field.id] = rule!.canonicalAnswer;
        if (field.type === 'multi_select') {
          allOptionsAnswers[field.id] = field.options.map((o) => o.id);
        } else {
          const correctId = String(rule!.canonicalAnswer).toLowerCase();
          const wrong = field.options.find((o) => o.id.toLowerCase() !== correctId);
          allOptionsAnswers[field.id] = wrong!.id;
        }
      }

      const perfect = gradeAcademySubmission(challenge, canonicalAnswers);
      expect(perfect.correct, challenge.challengeId).toBe(true);
      expect(perfect.scorePercent, challenge.challengeId).toBe(100);

      const allSelected = gradeAcademySubmission(challenge, allOptionsAnswers);
      expect(allSelected.correct, challenge.challengeId).toBe(false);
      expect(allSelected.scorePercent, challenge.challengeId).toBe(0);
    }
  });

  it('removes obsolete AI evaluation config, metrics stage, and counters while preserving review/tutor routing', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      metricsToken: 'phase3-metrics-token-1234',
    });

    expect('geminiModelEvaluate' in config).toBe(false);
    expect('geminiFallbackModelsEvaluate' in config).toBe(false);
    expect('geminiReserveTokensEvaluate' in config).toBe(false);

    const metrics = new MetricsRegistry();
    const snap = metrics.snapshot();
    expect('evaluation' in snap.gemini.stages).toBe(false);
    expect('evaluateSuccess' in snap.gemini).toBe(false);
    expect('evaluateFailure' in snap.gemini).toBe(false);

    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const { app } = await createApp({ config, store, logger, metrics });

    const res = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'phase3-metrics-token-1234');
    expect(res.status).toBe(200);
    expect('evaluate' in res.body.aiCostSummary.configuredModels).toBe(false);
    expect('evaluateFallbacks' in res.body.aiCostSummary.configuredModels).toBe(false);
    expect(res.body.aiCostSummary.configuredModels.generate).toBeTruthy();
    expect(res.body.aiCostSummary.configuredModels.review).toBeTruthy();
    expect(res.body.aiCostSummary.configuredModels.tutor).toBeTruthy();
  });

  it('consumes zero Gemini calls for Academy hints/submit/solution and preserves best score across lower replays', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({ dataDir, geminiApiKey: 'test-key' });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const mockTokenVerifier = vi.fn(async (token: string) => {
      if (token === 'phase3-user-token') {
        return {
          uid: 'phase3-user-uid',
          email: 'phase3@example.com',
          emailVerified: true,
          name: 'Phase 3 Tester',
        };
      }
      throw new Error('Invalid token');
    });

    const generateCalls = vi.fn(async () => ({
      difficulty: 'Medium' as const,
      domain: 'AAA, TACACS+ and RADIUS',
      title: 'Phase 3 Parity Test',
      briefing: 'Investigate the incident.',
      objective: 'Identify root cause and controls.',
      evidence: [{ id: 'ev-1', label: 'Config', category: 'config', content: 'aaa test' }],
      hints: ['Hint 1', 'Hint 2', 'Hint 3'] as [string, string, string],
      expectedAnswer: 'canonical',
      explanation: 'Full explanation grounded in ev-1.',
      investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
      gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
      evaluationCriteria: ['Verify root cause'],
      stepByStepExplanation: ['Step 1'],
      keyEvidenceSupportingSolution: ['ev-1'],
      defensiveRecommendations: ['Fix 1'],
    }));
    const tutorCalls = vi.fn();

    const { app } = await createApp({
      config: loadServerConfig({ dataDir, geminiApiKey: 'test-key', fallbackChallengePoolEnabled: false }),
      store,
      logger,
      metrics,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        mockTokenVerifier as unknown as NonNullable<NonNullable<Parameters<typeof createApp>[0]>['tokenVerifier']>,
        store
      ),
      gemini: {
        generateScenario: generateCalls,
        askTutorStream: tutorCalls,
        managesGlobalBudget: false,
      } as unknown as NonNullable<Parameters<typeof createApp>[0]>['gemini'],
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    const sampleChallenge = getAllAcademyChallenges()[0];
    const correctAnswers: Record<string, string | string[]> = {};
    for (const field of sampleChallenge.investigationFields) {
      const rule = sampleChallenge.gradingRules.find((r) => r.fieldId === field.id)!;
      correctAnswers[field.id] = rule.canonicalAnswer;
    }

    // Academy catalog, detail, hint, submit, retry, solution reveal = 0 Gemini calls
    const cat = await request(app).get('/api/academy/catalog').set(guestHeaders);
    expect(cat.status).toBe(200);
    const detail = await request(app)
      .get(`/api/academy/challenges/${sampleChallenge.challengeId}`)
      .set(guestHeaders);
    expect(detail.status).toBe(200);
    expect(JSON.stringify(detail.body)).not.toContain('canonicalAnswer');
    expect(JSON.stringify(detail.body)).not.toContain('gradingRules');
    expect(JSON.stringify(detail.body)).not.toContain('optionExplanations');

    const hintRes = await request(app)
      .post(`/api/academy/challenges/${sampleChallenge.challengeId}/hints`)
      .set(guestHeaders)
      .send({ hintIndex: 0 });
    expect(hintRes.status).toBe(200);

    const submitPass = await request(app)
      .post(`/api/academy/challenges/${sampleChallenge.challengeId}/submit`)
      .set(guestHeaders)
      .send({ answers: correctAnswers });
    expect(submitPass.status).toBe(200);
    expect(submitPass.body.scorePercent).toBe(100);

    const submitLow = await request(app)
      .post(`/api/academy/challenges/${sampleChallenge.challengeId}/submit`)
      .set(guestHeaders)
      .send({ answers: {} });
    expect(submitLow.status).toBe(200);
    expect(submitLow.body.scorePercent).toBe(0);

    const reveal = await request(app)
      .post(`/api/academy/challenges/${sampleChallenge.challengeId}/reveal-solution`)
      .set(guestHeaders)
      .send({});
    expect(reveal.status).toBe(200);

    expect(generateCalls).toHaveBeenCalledTimes(0);
    expect(tutorCalls).toHaveBeenCalledTimes(0);

    // Academy local/merge best-score invariant: lower replay never overwrites higher score
    const afterPass = applyAcademySubmissionResult(
      undefined,
      sampleChallenge.challengeId,
      sampleChallenge.topicSlug,
      correctAnswers,
      submitPass.body
    );
    const afterLowReplay = applyAcademySubmissionResult(
      afterPass,
      sampleChallenge.challengeId,
      sampleChallenge.topicSlug,
      {},
      submitLow.body,
      { practiceMode: true }
    );
    expect(afterLowReplay.completed).toBe(true);
    expect(afterLowReplay.bestScorePercent).toBe(100);
    expect(afterLowReplay.bestAttempt?.scorePercent).toBe(100);

    const afterSolution = applyAcademySolutionReveal(
      afterLowReplay,
      sampleChallenge.challengeId,
      sampleChallenge.topicSlug
    );
    expect(afterSolution.bestScorePercent).toBe(100);
    expect(afterSolution.solutionViewed).toBe(true);

    const merged = mergeAcademyProgress(afterLowReplay, afterPass);
    expect(merged.completed).toBe(true);
    expect(merged.bestScorePercent).toBe(100);

    // Dynamic deterministic submit + retry + hint + replay = 0 extra Gemini calls
    const authHeader = 'Bearer phase3-user-token';
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', authHeader)
      .send({ difficulty: 'Medium', domain: 'AAA, TACACS+ and RADIUS', forceFresh: true });
    expect(genRes.status).toBe(200);
    expect(generateCalls).toHaveBeenCalledTimes(1);

    const primarySessionId = genRes.body.sessionId as string;
    const challengeId = genRes.body.challengeId as string;

    // Reveal hint -> 0 Gemini calls
    const dynHint = await request(app)
      .post(`/api/dynamic-challenges/${primarySessionId}/hints`)
      .set('Authorization', authHeader)
      .send({ hintIndex: 0 });
    expect(dynHint.status).toBe(200);

    // Submit correct answers -> 0 Gemini calls
    const dynSubmit = await request(app)
      .post(`/api/dynamic-challenges/${primarySessionId}/submit`)
      .set('Authorization', authHeader)
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(dynSubmit.status).toBe(200);
    expect(dynSubmit.body.correct).toBe(true);
    expect(dynSubmit.body.scorePercent).toBe(100);
    expect(dynSubmit.body.dynamicStats.challengesSolved).toBe(1);
    const savedTotalPoints = dynSubmit.body.dynamicStats.totalPoints as number;
    expect(savedTotalPoints).toBeGreaterThan(0);

    // Duplicate submit returns cached completed evaluation without inflating stats
    const dynDup = await request(app)
      .post(`/api/dynamic-challenges/${primarySessionId}/submit`)
      .set('Authorization', authHeader)
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(dynDup.status).toBe(200);
    expect(dynDup.body.dynamicStats.challengesSolved).toBe(1);

    // Replay session scoring lower does NOT overwrite stats or award ranked points
    const replayStart = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/replay`)
      .set('Authorization', authHeader)
      .send({});
    expect(replayStart.status).toBe(200);
    const replaySessionId = replayStart.body.challenge.sessionId as string;
    expect(replaySessionId).toBeTruthy();

    const wrongOptionId = SAMPLE_DYNAMIC_SELECTION_FIELDS[0].options.find(
      (o) => o.id !== SAMPLE_DYNAMIC_SELECTION_RULES[0].canonicalAnswer
    )!.id;
    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/${replaySessionId}/submit`)
      .set('Authorization', authHeader)
      .send({ answers: { [SAMPLE_DYNAMIC_SELECTION_FIELDS[0].id]: wrongOptionId } });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.isReplay).toBe(true);
    expect(replayRes.body.pointsAwarded).toBe(0);
    expect(replayRes.body.dynamicStats.challengesSolved).toBe(1);
    expect(replayRes.body.dynamicStats.totalPoints).toBe(savedTotalPoints);
    expect(replayRes.body.dynamicStats.averageScorePercent).toBe(100);

    // Still ONLY the single initial generation call; zero AI calls for grading, hints, duplicate submit, or replay!
    expect(generateCalls).toHaveBeenCalledTimes(1);
    expect(tutorCalls).toHaveBeenCalledTimes(0);
  });
});
