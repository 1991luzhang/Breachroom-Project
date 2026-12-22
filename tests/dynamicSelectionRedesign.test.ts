import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { validateChallengeConsistency } from '../server/challengeConsistencyValidator';
import { loadServerConfig } from '../server/config';
import {
  buildDynamicUnlockedOptionAnalysis,
  DYNAMIC_PASSING_SCORE_PERCENT,
  gradeDynamicSelectionSubmission,
  validateDynamicSelectionTasks,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from '../server/dynamicGrader';
import { validateEvidenceGrounding } from '../server/evidenceGroundingValidator';
import { SEED_FALLBACK_POOL_SCENARIOS } from '../server/fallbackPool';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { runDeterministicQualityChecks } from '../server/scenarioPipeline';
import { sealScenarioRecord, unsealScenarioRecord } from '../server/sealedScenario';
import { LocalAtomicStore, type SavedScenarioRecord } from '../server/store';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'user-token-a') {
      return {
        uid: 'uid-phase2-a',
        email: 'phase2-a@example.com',
        emailVerified: true,
        name: 'Analyst A',
      };
    }
    throw new Error('Invalid token');
  };
}

const SAMPLE_FIELDS: DynamicInvestigationField[] = [
  {
    id: 'root_cause',
    label: 'Primary Root Cause',
    prompt: 'Which misconfiguration allowed unauthenticated administrative access to EDGE-R1?',
    type: 'single_select',
    weight: 40,
    required: true,
    expectedSelectionCount: 1,
    options: [
      { id: 'opt_a', label: 'VTY AAA fallback method uses none when TACACS+ is unreachable' },
      { id: 'opt_b', label: 'OSPF hello timer mismatch on GigabitEthernet0/1' },
      { id: 'opt_c', label: 'Expired TLS leaf certificate on the internal syslog collector' },
      { id: 'opt_d', label: 'Missing jumbo frame MTU configuration on the management VLAN' },
    ],
  },
  {
    id: 'remediation',
    label: 'Remediation Controls',
    prompt: 'Select the two changes that close the access bypass and restrict VTY exposure.',
    type: 'multi_select',
    weight: 60,
    required: true,
    expectedSelectionCount: 2,
    options: [
      { id: 'opt_a', label: 'Replace aaa authentication login fallback none with local credentials' },
      { id: 'opt_b', label: 'Apply an inbound access-class ACL on line vty 0 4 permitting only the management subnet' },
      { id: 'opt_c', label: 'Enable Telnet alongside SSH on line vty 0 4 for emergency fallback' },
      { id: 'opt_d', label: 'Disable AAA accounting so TACACS+ outages cannot slow VTY logins' },
      { id: 'opt_e', label: 'Increase TCP keepalive interval on loopback interfaces' },
    ],
  },
];

const SAMPLE_RULES: DynamicFieldGradingRule[] = [
  {
    fieldId: 'root_cause',
    critical: true,
    canonicalAnswer: 'opt_a',
    missedGuidance: 'Inspect the aaa authentication login default method list in EDGE-R1 config.',
    optionExplanations: {
      opt_a: 'The EDGE-R1 configuration explicitly defines aaa authentication login default group tacacs+ none, allowing passwordless login during TACACS+ outages.',
      opt_b: 'No OSPF timer mismatch appears in the logs or interface configuration.',
      opt_c: 'Syslog TLS certificates do not grant interactive VTY login access.',
      opt_d: 'MTU settings affect frame fragmentation, not AAA authentication enforcement.',
    },
  },
  {
    fieldId: 'remediation',
    critical: true,
    canonicalAnswer: ['opt_a', 'opt_b'],
    missedGuidance: 'Ensure both the AAA fallback flaw and unrestricted VTY exposure are addressed.',
    optionExplanations: {
      opt_a: 'Replacing none with local enforces valid local credentials when TACACS+ cannot be reached.',
      opt_b: 'Applying an inbound access-class ACL restricts SSH/VTY connections to trusted management hosts.',
      opt_c: 'Enabling Telnet introduces cleartext credential exposure and weakens security.',
      opt_d: 'Disabling AAA accounting removes audit visibility without fixing authentication bypass.',
      opt_e: 'Loopback TCP keepalive tuning does not control VTY authentication or access lists.',
    },
  },
];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 2: Dynamic Challenge Selection-Based Redesign', () => {
  it('validates all fallback/seed pool scenarios across all 23 domains and 4 difficulties with selection tasks and option explanations', () => {
    expect(SEED_FALLBACK_POOL_SCENARIOS.length).toBeGreaterThanOrEqual(92);

    for (const scenario of SEED_FALLBACK_POOL_SCENARIOS) {
      expect(scenario.investigationFields?.length).toBeGreaterThanOrEqual(2);
      expect(scenario.gradingRules?.length).toBe(scenario.investigationFields?.length);

      const selValidation = validateDynamicSelectionTasks({
        difficulty: scenario.difficulty,
        investigationFields: scenario.investigationFields ?? [],
        gradingRules: scenario.gradingRules ?? [],
        evidenceTexts: scenario.evidence.map((e) => `${e.label}\n${e.content}`),
      });
      expect(
        selValidation.valid,
        `Selection validation failed for "${scenario.title}" (${scenario.domain} / ${scenario.difficulty}): ${selValidation.issues.map((i) => i.message).join('; ')}`
      ).toBe(true);

      const deterministicQuality = runDeterministicQualityChecks(
        {
          title: scenario.title,
          domain: scenario.domain,
          difficulty: scenario.difficulty,
          severity: scenario.severity,
          environment: scenario.environment,
          briefing: scenario.briefing,
          objective: scenario.objective,
          evidence: scenario.evidence,
          topology: scenario.topology,
          hints: scenario.hints,
          rubric: scenario.rubric,
          expectedAnswer: scenario.expectedAnswer,
          evaluationCriteria: scenario.evaluationCriteria,
          explanation: scenario.explanation,
          stepByStepExplanation: scenario.stepByStepExplanation,
          keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
          defensiveRecommendations: scenario.defensiveRecommendations,
          rootCause: scenario.rootCause,
          supportingEvidence: scenario.supportingEvidence,
          containmentSteps: scenario.containmentSteps,
          remediationSteps: scenario.remediationSteps,
          verificationSteps: scenario.verificationSteps,
          investigationFields: scenario.investigationFields,
          gradingRules: scenario.gradingRules,
        },
        undefined,
        { requireSelectionTasks: true }
      );
      const criticalQualityIssues = deterministicQuality.issues.filter(
        (issue) => issue.severity === 'critical'
      );
      expect(
        criticalQualityIssues,
        `Deterministic quality failed for "${scenario.title}": ${criticalQualityIssues.map((i) => i.description).join('; ')}`
      ).toHaveLength(0);

      const grounding = validateEvidenceGrounding({
        mode: 'dynamic',
        title: scenario.title,
        domain: scenario.domain,
        briefing: scenario.briefing,
        objective: scenario.objective,
        evidence: scenario.evidence,
        topology: scenario.topology,
        hints: scenario.hints,
        expectedAnswer: scenario.expectedAnswer,
        explanation: scenario.explanation,
        stepByStepExplanation: scenario.stepByStepExplanation,
        keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
        defensiveRecommendations: scenario.defensiveRecommendations,
        rootCause: scenario.rootCause,
        supportingEvidence: scenario.supportingEvidence,
        containmentSteps: scenario.containmentSteps,
        remediationSteps: scenario.remediationSteps,
        verificationSteps: scenario.verificationSteps,
      });
      expect(
        grounding.valid,
        `Evidence grounding failed for "${scenario.title}": ${grounding.issues.map((i) => i.description).join('; ')}`
      ).toBe(true);

      const consistency = validateChallengeConsistency({
        mode: 'dynamic',
        title: scenario.title,
        domain: scenario.domain,
        difficulty: scenario.difficulty,
        briefing: scenario.briefing,
        objective: scenario.objective,
        evidence: scenario.evidence,
        topology: scenario.topology,
        hints: scenario.hints,
        expectedAnswer: scenario.expectedAnswer,
        explanation: scenario.explanation,
        stepByStepExplanation: scenario.stepByStepExplanation,
        keyEvidenceSupportingSolution: scenario.keyEvidenceSupportingSolution,
        defensiveRecommendations: scenario.defensiveRecommendations,
        rootCause: scenario.rootCause,
        supportingEvidence: scenario.supportingEvidence,
        containmentSteps: scenario.containmentSteps,
        remediationSteps: scenario.remediationSteps,
        verificationSteps: scenario.verificationSteps,
      });
      expect(
        consistency.valid,
        `Consistency check failed for "${scenario.title}": ${consistency.issues.map((i) => i.description).join('; ')}`
      ).toBe(true);

      // Every option has a pregenerated technical explanation in unlocked analysis
      const unlocked = buildDynamicUnlockedOptionAnalysis(
        scenario.investigationFields ?? [],
        scenario.gradingRules ?? []
      );
      expect(unlocked).not.toBeNull();
      for (const field of scenario.investigationFields ?? []) {
        const expList = unlocked!.optionExplanationsByField[field.id];
        expect(expList).toHaveLength(field.options.length);
        for (const item of expList) {
          expect(item.explanation.trim().length).toBeGreaterThanOrEqual(15);
        }
      }
    }
  });

  it('computes exact deterministic single-select and multi-select partial credit scores and enforces critical gate', () => {
    // 1. All correct -> 100% pass
    const perfect = gradeDynamicSelectionSubmission({
      investigationFields: SAMPLE_FIELDS,
      gradingRules: SAMPLE_RULES,
      submittedAnswers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] },
    });
    expect(perfect.correct).toBe(true);
    expect(perfect.scorePercent).toBe(100);
    expect(perfect.resultStatus).toBe('correct');
    expect(perfect.criticalGateFailed).toBe(false);
    expect(perfect.fieldResults.map((r) => r.status)).toEqual(['correct', 'correct']);

    // 2. Multi-select partial credit formula:
    // totalCorrect = 2, totalIncorrect = 3, weight = 60
    // Pick 1 correct + 0 incorrect -> max(0, 1/2 - 0/3) * 60 = 30 -> total 40 + 30 = 70%
    const partialOneCorrect = gradeDynamicSelectionSubmission({
      investigationFields: SAMPLE_FIELDS,
      gradingRules: SAMPLE_RULES,
      submittedAnswers: { root_cause: 'opt_a', remediation: ['opt_a'] },
    });
    expect(partialOneCorrect.scorePercent).toBe(70);
    expect(partialOneCorrect.correct).toBe(false);
    expect(partialOneCorrect.resultStatus).toBe('partially_correct');
    expect(partialOneCorrect.fieldResults[1]?.status).toBe('partial');
    expect(partialOneCorrect.fieldResults[1]?.scorePercent).toBe(50);

    // 3. Pick 2 correct + 1 incorrect -> max(0, 2/2 - 1/3) * 60 = 40 -> total 40 + 40 = 80%
    // When remediation is non-critical, overall 80% passes cleanly.
    const partialPassRules: DynamicFieldGradingRule[] = [
      SAMPLE_RULES[0],
      { ...SAMPLE_RULES[1], critical: false },
    ];
    const twoCorrectOneWrong = gradeDynamicSelectionSubmission({
      investigationFields: SAMPLE_FIELDS,
      gradingRules: partialPassRules,
      submittedAnswers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b', 'opt_c'] },
    });
    expect(twoCorrectOneWrong.scorePercent).toBe(80);
    expect(twoCorrectOneWrong.fieldResults[1]?.scorePercent).toBe(67);
    expect(twoCorrectOneWrong.correct).toBe(true);
    expect(twoCorrectOneWrong.passingScorePercent).toBe(DYNAMIC_PASSING_SCORE_PERCENT);

    // 4. Selecting ALL options on multi-select scores strictly 0: max(0, 2/2 - 3/3) * 60 = 0
    const selectAll = gradeDynamicSelectionSubmission({
      investigationFields: SAMPLE_FIELDS,
      gradingRules: SAMPLE_RULES,
      submittedAnswers: {
        root_cause: 'opt_a',
        remediation: ['opt_a', 'opt_b', 'opt_c', 'opt_d', 'opt_e'],
      },
    });
    expect(selectAll.fieldResults[1]?.scorePercent).toBe(0);
    expect(selectAll.fieldResults[1]?.status).toBe('incorrect');
    expect(selectAll.scorePercent).toBe(40);
    expect(selectAll.correct).toBe(false);

    // 5. Wrong critical single-select blocks pass even if non-critical tasks score high (score capped at 79%)
    const nonCriticalRules: DynamicFieldGradingRule[] = [
      { ...SAMPLE_RULES[0], critical: true },
      { ...SAMPLE_RULES[1], critical: false },
    ];
    const nonCriticalFields: DynamicInvestigationField[] = [
      { ...SAMPLE_FIELDS[0], weight: 15 },
      { ...SAMPLE_FIELDS[1], weight: 85 },
    ];
    const criticalGateFail = gradeDynamicSelectionSubmission({
      investigationFields: nonCriticalFields,
      gradingRules: nonCriticalRules,
      submittedAnswers: { root_cause: 'opt_b', remediation: ['opt_a', 'opt_b'] },
    });
    expect(criticalGateFail.scorePercent).toBe(79);
    expect(criticalGateFail.criticalGateFailed).toBe(true);
    expect(criticalGateFail.correct).toBe(false);
  });

  it('rejects malformed selection tasks, leaky option IDs/labels, wrong counts, and missing option explanations', () => {
    const validCheck = validateDynamicSelectionTasks({
      difficulty: 'Easy',
      investigationFields: SAMPLE_FIELDS,
      gradingRules: SAMPLE_RULES,
    });
    expect(validCheck.valid).toBe(true);

    // Multi-select with only 1 correct option -> rejected
    const badMultiCount = validateDynamicSelectionTasks({
      difficulty: 'Easy',
      investigationFields: SAMPLE_FIELDS,
      gradingRules: [
        SAMPLE_RULES[0],
        { ...SAMPLE_RULES[1], canonicalAnswer: ['opt_a'] },
      ],
    });
    expect(badMultiCount.valid).toBe(false);

    // Leaky option ID ('correct_answer') -> rejected
    const leakyIdFields: DynamicInvestigationField[] = [
      {
        ...SAMPLE_FIELDS[0],
        options: [
          { id: 'correct_answer', label: SAMPLE_FIELDS[0].options[0].label },
          ...SAMPLE_FIELDS[0].options.slice(1),
        ],
      },
      SAMPLE_FIELDS[1],
    ];
    const leakyIdRules: DynamicFieldGradingRule[] = [
      {
        ...SAMPLE_RULES[0],
        canonicalAnswer: 'correct_answer',
        optionExplanations: {
          ...SAMPLE_RULES[0].optionExplanations,
          correct_answer: SAMPLE_RULES[0].optionExplanations.opt_a,
        },
      },
      SAMPLE_RULES[1],
    ];
    const leakyCheck = validateDynamicSelectionTasks({
      difficulty: 'Easy',
      investigationFields: leakyIdFields,
      gradingRules: leakyIdRules,
    });
    expect(leakyCheck.valid).toBe(false);

    // Missing option explanation -> rejected
    const missingExplanationRules: DynamicFieldGradingRule[] = [
      {
        ...SAMPLE_RULES[0],
        optionExplanations: {
          opt_a: SAMPLE_RULES[0].optionExplanations.opt_a,
          opt_b: SAMPLE_RULES[0].optionExplanations.opt_b,
          opt_c: SAMPLE_RULES[0].optionExplanations.opt_c,
        },
      },
      SAMPLE_RULES[1],
    ];
    const missingExpCheck = validateDynamicSelectionTasks({
      difficulty: 'Easy',
      investigationFields: SAMPLE_FIELDS,
      gradingRules: missingExplanationRules,
    });
    expect(missingExpCheck.valid).toBe(false);
  });

  it('consumes zero Gemini calls across grading, retries, hints, view-solution, resume, review, and replay, and refunds quota on failed generation', async () => {
    const dataDir = makeTempDir('breachroom-phase2-zero-ai-');
    const config = loadServerConfig({ dataDir, quotaFreeDaily: 5, quotaFreeMonthly: 50 });
    const store = new LocalAtomicStore(config);

    let failNextGen = true;
    const generateSpy = vi.fn(async () => {
      if (failNextGen) {
        failNextGen = false;
        throw new Error('Simulated generation failure');
      }
      return {
        title: 'EDGE-R1 AAA Fallback Bypass',
        domain: 'AAA, TACACS+ and RADIUS' as const,
        briefing: 'Operations logged into EDGE-R1 without credentials during a TACACS+ maintenance window.',
        objective: 'Identify the AAA misconfiguration and lock down VTY access.',
        evidence: [
          {
            id: 'ev-1',
            label: 'EDGE-R1 Running Config',
            category: 'Config' as const,
            content: 'aaa authentication login default group tacacs+ none\nline vty 0 4\n transport input ssh',
          },
          {
            id: 'ev-2',
            label: 'EDGE-R1 Syslog',
            category: 'Log' as const,
            content: 'TACACS+ server 10.10.20.5 unreachable; fallback login succeeded for VTY0 from 198.51.100.44',
          },
        ],
        hints: [
          'Check aaa authentication login default',
          'Check line vty 0 4 ACL',
          'Replace none with local',
        ] as [string, string, string],
        expectedAnswer: 'SECRET_EXPECTED_ANSWER_REPLACE_NONE_WITH_LOCAL_AND_VTY_ACL',
        evaluationCriteria: ['Identify none fallback', 'Apply VTY ACL'],
        explanation: 'SECRET_EXPLANATION_AAA_FALLBACK_NONE',
        stepByStepExplanation: ['Inspect EDGE-R1 Running Config', 'Correlate Syslog VTY0 login'],
        keyEvidenceSupportingSolution: ['ev-1 shows group tacacs+ none', 'ev-2 shows fallback login from 198.51.100.44'],
        cybersecurityConcepts: ['AAA Fallback Hardening', 'VTY Access Control'],
        defensiveRecommendations: ['Replace none with local', 'Bind access-class ACL on VTY lines'],
        investigationFields: SAMPLE_FIELDS,
        gradingRules: SAMPLE_RULES,
        tokensUsed: 400,
      };
    });

    const gateway: GeminiGateway = {
      generateScenario: generateSpy,
    };

    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    // Failed generation must NOT consume user quota
    const failedGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-token-a')
      .send({ difficulty: 'Easy' });
    expect(failedGen.status).toBeGreaterThanOrEqual(400);

    const entAfterFail = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer user-token-a');
    expect(entAfterFail.body.dailyUsed).toBe(0);

    // Succeeding generation consumes exactly 1 quota and NEVER exposes gradingRules or explanations
    const okGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-token-a')
      .send({ difficulty: 'Easy' });
    expect(okGen.status).toBe(200);
    expect(okGen.body.investigationFields).toHaveLength(2);
    expect(okGen.body.gradingRules).toBeUndefined();
    expect(JSON.stringify(okGen.body)).not.toContain('SECRET_EXPECTED_ANSWER');
    expect(JSON.stringify(okGen.body)).not.toContain('SECRET_EXPLANATION');
    expect(JSON.stringify(okGen.body)).not.toContain('canonicalAnswer');
    expect(JSON.stringify(okGen.body)).not.toContain('optionExplanations');

    const sid = okGen.body.sessionId as string;
    const cid = okGen.body.challengeId as string;
    const genCallsAfterCreate = generateSpy.mock.calls.length;

    // Partial submission -> retryable, zero AI calls, solution hidden
    const sub1 = await request(app)
      .post(`/api/dynamic-challenges/${sid}/submit`)
      .set('Authorization', 'Bearer user-token-a')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a'] } });
    expect(sub1.status).toBe(200);
    expect(sub1.body.scorePercent).toBe(70);
    expect(sub1.body.correct).toBe(false);
    expect(sub1.body.canRetry).toBe(true);
    expect(sub1.body.solutionBreakdown).toBeNull();
    expect(JSON.stringify(sub1.body)).not.toContain('canonicalAnswersByField');
    expect(JSON.stringify(sub1.body)).not.toContain('optionExplanationsByField');

    // Hint reveal -> zero AI calls
    const hintRes = await request(app)
      .post(`/api/dynamic-challenges/${sid}/hints`)
      .set('Authorization', 'Bearer user-token-a')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    // Resume saved unfinished challenge -> zero AI calls, preserves investigationFields without gradingRules
    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${cid}/resume`)
      .set('Authorization', 'Bearer user-token-a')
      .send({});
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.challenge.investigationFields).toHaveLength(2);
    expect(resumeRes.body.challenge.gradingRules).toBeUndefined();
    const resumedSid = resumeRes.body.challenge.sessionId as string;

    // Solve on resumed session -> unlocks canonical answers & per-option explanations with zero AI calls
    const sub2 = await request(app)
      .post(`/api/dynamic-challenges/${resumedSid}/submit`)
      .set('Authorization', 'Bearer user-token-a')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] } });
    expect(sub2.status).toBe(200);
    expect(sub2.body.correct).toBe(true);
    expect(sub2.body.scorePercent).toBe(100);
    expect(sub2.body.solutionBreakdown.canonicalAnswersByField).toEqual({
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    });
    expect(sub2.body.solutionBreakdown.optionExplanationsByField.root_cause).toHaveLength(4);
    expect(sub2.body.solutionBreakdown.optionExplanationsByField.remediation).toHaveLength(5);

    // Review & Replay -> zero AI calls
    const reviewRes = await request(app)
      .get(`/api/dynamic-challenges/library/${cid}/review`)
      .set('Authorization', 'Bearer user-token-a');
    expect(reviewRes.status).toBe(200);
    expect(reviewRes.body.solutionBreakdown.optionExplanationsByField.root_cause).toHaveLength(4);

    const replayRes = await request(app)
      .post(`/api/dynamic-challenges/library/${cid}/replay`)
      .set('Authorization', 'Bearer user-token-a')
      .send({});
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.challenge.investigationFields).toHaveLength(2);
    expect(replayRes.body.challenge.gradingRules).toBeUndefined();

    // Zero additional Gemini calls
    expect(generateSpy).toHaveBeenCalledTimes(genCallsAfterCreate);
  });

  it('seals and unseals selection challenges cleanly and rejects legacy free-text submissions safely in read-only mode', async () => {
    const dataDir = makeTempDir('breachroom-phase2-seal-legacy-');
    const config = loadServerConfig({ dataDir, quotaFreeDaily: 10 });
    const store = new LocalAtomicStore(config);

    // 1. Seal & unseal round-trip for selection challenge
    const selectionRecord: SavedScenarioRecord = {
      challengeId: 'ch-seal-selection-1',
      ownerUid: 'uid-phase2-a',
      incidentId: 'INC-SEAL01',
      environment: 'Enterprise WAN',
      severity: 'High',
      title: 'Sealed Selection Scenario',
      domain: 'AAA, TACACS+ and RADIUS',
      difficulty: 'Easy',
      briefing: 'Briefing text.',
      objective: 'Objective text.',
      evidence: [
        { id: 'ev-1', label: 'Config', category: 'Config', content: 'aaa authentication login default group tacacs+ none' },
      ],
      topology: null,
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Replace none with local.',
      evaluationCriteria: ['Fix AAA fallback'],
      explanation: 'AAA fallback none bypasses auth.',
      stepByStepExplanation: ['Step 1'],
      keyEvidenceSupportingSolution: ['ev-1'],
      cybersecurityConcepts: ['AAA'],
      defensiveRecommendations: ['Use local fallback'],
      investigationFields: SAMPLE_FIELDS,
      gradingRules: SAMPLE_RULES,
      maxScore: 1000,
      source: 'live_generated',
      version: 2,
      generatedAt: new Date().toISOString(),
    };

    const sealed = sealScenarioRecord(selectionRecord, config);
    const unsealed = unsealScenarioRecord(sealed, 'uid-phase2-a', 'ch-seal-selection-1', config);
    expect(unsealed.investigationFields).toHaveLength(2);
    expect(unsealed.gradingRules).toHaveLength(2);
    expect(unsealed.gradingRules?.[0]?.canonicalAnswer).toBe('opt_a');

    // 2. Non-selection Gemini output (no investigationFields/gradingRules) never leaks as a free-text challenge
    const legacyGateway: GeminiGateway = {
      generateScenario: vi.fn(async () => ({
        title: 'Legacy Free-Text Scenario',
        domain: 'Firewall and ACL Security' as const,
        briefing: 'Legacy incident briefing.',
        objective: 'Legacy objective.',
        evidence: [{ id: 'ev-1', label: 'FW Config', category: 'Config' as const, content: 'permit ip any any' }],
        hints: ['H1', 'H2', 'H3'] as [string, string, string],
        expectedAnswer: 'Legacy expected answer.',
        evaluationCriteria: ['Legacy criterion'],
        explanation: 'Legacy explanation.',
        tokensUsed: 100,
      })),
    };

    const { app } = await createApp({
      config,
      store,
      gemini: legacyGateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const genLegacy = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer user-token-a')
      .send({ difficulty: 'Easy', preferValidatedPool: true });
    expect(genLegacy.status).toBe(200);
    // Quality gate discards non-selection Gemini draft and serves a verified selection-based scenario
    expect(Array.isArray(genLegacy.body.investigationFields)).toBe(true);
    expect(genLegacy.body.investigationFields.length).toBeGreaterThan(0);
    expect(genLegacy.body.isLegacyFreeText).toBeUndefined();

    // Even if a non-selection session is injected directly into storage, /submit rejects it with selection_tasks_required
    const injectedNonSelectionSessionId = '55555555-5555-4555-8555-555555555555';
    await store.createDynamicSession({
      sessionId: injectedNonSelectionSessionId,
      ownerType: 'user',
      ownerId: 'uid-phase2-a',
      title: 'Injected Non-Selection Session',
      domain: 'Firewall and ACL Security',
      difficulty: 'Easy',
      briefing: 'Briefing',
      objective: 'Objective',
      evidence: [{ id: 'ev-1', label: 'FW Config', category: 'Config', content: 'permit ip any any' }],
      hints: ['H1', 'H2', 'H3'],
      expectedAnswer: 'Expected answer',
      evaluationCriteria: ['Criterion'],
      explanation: 'Explanation',
      createdAt: Date.now(),
      expiresAt: Date.now() + 3600_000,
      attemptsUsed: 0,
      maxAttempts: 3,
      maxScore: 1000,
      hintsRevealed: 0,
      gaveUp: false,
      status: 'active',
      gradingStartedAt: null,
      gradingLockExpiresAt: null,
      gradingLockId: null,
      retryCount: 0,
      cachedEvaluation: null,
    });

    const blockedSubmit = await request(app)
      .post(`/api/dynamic-challenges/${injectedNonSelectionSessionId}/submit`)
      .set('Authorization', 'Bearer user-token-a')
      .send({ answer: 'Legacy free text attempt' });
    expect(blockedSubmit.status).toBe(400);
    expect(blockedSubmit.body.errorCode).toBe('selection_tasks_required');
  });
});
