import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import { verifyCampaignRoomSolution } from '../server/campaignSpecs';
import { loadServerConfig } from '../server/config';
import {
  ALLOWED_DYNAMIC_DOMAINS,
  createGeminiGateway,
  GeminiValidationError,
  validateRequestedDomain,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import {
  computeAuthoritativeRubricEvaluation,
  DETERMINISTIC_REFERENCE_SCENARIOS,
  DIFFICULTY_STANDARDS,
  DYNAMIC_DOMAIN_CATEGORIES as SERVER_DOMAIN_CATEGORIES,
  validateScenarioQuality,
} from '../server/scenarioQuality';
import { LocalAtomicStore } from '../server/store';
import {
  ALL_DYNAMIC_DOMAINS as SHARED_DOMAINS,
  LEGACY_DOMAIN_ALIASES,
  resolveCanonicalDynamicDomain,
} from '../shared/dynamicDomains';
import {
  ALL_DYNAMIC_DOMAINS as FRONTEND_DOMAINS,
  DYNAMIC_DOMAIN_CATEGORIES as FRONTEND_DOMAIN_CATEGORIES,
} from '../src/data/dynamicDomains';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-p4-stab-'));
}

describe('Phase 4 Stabilization — Mandatory Campaign Validation & Room 07 Strict MFA', () => {
  const malformedBooleans: unknown[] = [undefined, null, false, 'true', 1, 0, {}, []];

  it('Room 07: rejects omitted, null, false, and malformed values for validateClaims & rotateCredentials and rejects legacy fido2_number', () => {
    const validRoom7 = {
      revokedIds: ['sess-2', 'sess-3'],
      jwtPolicy: 'strict_rs256_es256',
      validateClaims: true,
      mfaPolicy: 'fido2_webauthn',
      rotateCredentials: true,
    };
    expect(verifyCampaignRoomSolution(7, validRoom7).valid).toBe(true);

    // Reject legacy ambiguous fido2_number strictly
    expect(
      verifyCampaignRoomSolution(7, { ...validRoom7, mfaPolicy: 'fido2_number' }).valid
    ).toBe(false);
    expect(
      verifyCampaignRoomSolution(7, { ...validRoom7, mfaPolicy: 'number_match' }).valid
    ).toBe(false);
    expect(
      verifyCampaignRoomSolution(7, { ...validRoom7, mfaPolicy: undefined }).valid
    ).toBe(false);

    // Omitted or malformed validateClaims / rotateCredentials must fail
    for (const badVal of malformedBooleans) {
      const noClaims: Record<string, unknown> = { ...validRoom7 };
      if (badVal === undefined) {
        delete noClaims.validateClaims;
      } else {
        noClaims.validateClaims = badVal;
      }
      expect(verifyCampaignRoomSolution(7, noClaims).valid).toBe(false);

      const noRotate: Record<string, unknown> = { ...validRoom7 };
      if (badVal === undefined) {
        delete noRotate.rotateCredentials;
      } else {
        noRotate.rotateCredentials = badVal;
      }
      expect(verifyCampaignRoomSolution(7, noRotate).valid).toBe(false);
    }
  });

  it('Room 08: rejects omitted, null, false, and malformed values for preserveEvidence & validateBackups', () => {
    const validRoom8 = {
      isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
      shadowCmd: 'vssadmin',
      preserveEvidence: true,
      validateBackups: true,
    };
    expect(verifyCampaignRoomSolution(8, validRoom8).valid).toBe(true);

    for (const badVal of malformedBooleans) {
      const noPreserve: Record<string, unknown> = { ...validRoom8 };
      if (badVal === undefined) {
        delete noPreserve.preserveEvidence;
      } else {
        noPreserve.preserveEvidence = badVal;
      }
      expect(verifyCampaignRoomSolution(8, noPreserve).valid).toBe(false);

      const noBackups: Record<string, unknown> = { ...validRoom8 };
      if (badVal === undefined) {
        delete noBackups.validateBackups;
      } else {
        noBackups.validateBackups = badVal;
      }
      expect(verifyCampaignRoomSolution(8, noBackups).valid).toBe(false);
    }
  });

  it('Room 09: rejects omitted, null, false, and malformed values for blockLinkLocal & revokeCompromisedCreds', () => {
    const validRoom9 = {
      blockLinkLocal: true,
      imdsVersion: 'v2',
      revokeCompromisedCreds: true,
      iamAction: 's3_get',
      iamResource: 'specific_bucket',
    };
    expect(verifyCampaignRoomSolution(9, validRoom9).valid).toBe(true);

    for (const badVal of malformedBooleans) {
      const noRevoke: Record<string, unknown> = { ...validRoom9 };
      if (badVal === undefined) {
        delete noRevoke.revokeCompromisedCreds;
      } else {
        noRevoke.revokeCompromisedCreds = badVal;
      }
      expect(verifyCampaignRoomSolution(9, noRevoke).valid).toBe(false);

      const noBlock: Record<string, unknown> = { ...validRoom9 };
      if (badVal === undefined) {
        delete noBlock.blockLinkLocal;
      } else {
        noBlock.blockLinkLocal = badVal;
      }
      expect(verifyCampaignRoomSolution(9, noBlock).valid).toBe(false);
    }
  });

  it('Room 10: rejects omitted, null, false, and malformed values for sinkholeEnabled, rotatePipelineSecrets & rebuildAffectedDeployments', () => {
    const validRoom10 = {
      selectedArtifact: 'auth-helper-2.4.1.tgz',
      hashPrefix: '9f8e7d',
      c2Domain: 'exfil-vault.badc2.net',
      sinkholeEnabled: true,
      rotatePipelineSecrets: true,
      rebuildAffectedDeployments: true,
    };
    expect(verifyCampaignRoomSolution(10, validRoom10).valid).toBe(true);

    for (const badVal of malformedBooleans) {
      for (const field of ['sinkholeEnabled', 'rotatePipelineSecrets', 'rebuildAffectedDeployments'] as const) {
        const candidate: Record<string, unknown> = { ...validRoom10 };
        if (badVal === undefined) {
          delete candidate[field];
        } else {
          candidate[field] = badVal;
        }
        expect(verifyCampaignRoomSolution(10, candidate).valid).toBe(false);
      }
    }
  });
});

describe('Phase 4 Stabilization — Authoritative Rubric Scoring & Strict Difficulty Artifact Bounds', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects generated scenarios with missing rubric, duplicate categories, non-100% weights, or missing evidenceRefs', () => {
    const base = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    // Missing rubric
    const noRubric = { ...base, rubric: undefined };
    expect(validateScenarioQuality(noRubric).valid).toBe(false);
    expect(validateScenarioQuality(noRubric).errors.some((e) => e.includes('structured rubric'))).toBe(true);

    // Duplicate category (case-insensitive)
    const dupCat = {
      ...base,
      rubric: [
        { category: 'Root Cause', weight: 50, criteria: 'A', evidenceRefs: ['ev-1'] },
        { category: 'root cause', weight: 50, criteria: 'B', evidenceRefs: ['ev-2'] },
      ],
    };
    expect(validateScenarioQuality(dupCat).valid).toBe(false);
    expect(validateScenarioQuality(dupCat).errors.some((e) => e.includes('Duplicate rubric category'))).toBe(true);

    // Weights not summing to 100 (must be error, not warning)
    const badTotal = {
      ...base,
      rubric: [
        { category: 'Root Cause', weight: 40, criteria: 'A', evidenceRefs: ['ev-1'] },
        { category: 'Remediation', weight: 45, criteria: 'B', evidenceRefs: ['ev-2'] },
      ],
    };
    const badTotalQc = validateScenarioQuality(badTotal);
    expect(badTotalQc.valid).toBe(false);
    expect(badTotalQc.errors.some((e) => e.includes('total exactly 100%'))).toBe(true);

    // Missing evidenceRefs
    const noRefs = {
      ...base,
      rubric: [
        { category: 'Root Cause', weight: 40, criteria: 'A', evidenceRefs: [] },
        { category: 'Remediation', weight: 60, criteria: 'B', evidenceRefs: ['ev-1'] },
      ],
    };
    expect(validateScenarioQuality(noRefs).valid).toBe(false);
    expect(validateScenarioQuality(noRefs).errors.some((e) => e.includes('at least one evidence artifact'))).toBe(true);

    // Non-positive or float weight
    const floatWeight = {
      ...base,
      rubric: [
        { category: 'Root Cause', weight: 40.5, criteria: 'A', evidenceRefs: ['ev-1'] },
        { category: 'Remediation', weight: 59.5, criteria: 'B', evidenceRefs: ['ev-2'] },
      ],
    };
    expect(validateScenarioQuality(floatWeight).valid).toBe(false);
  });

  it('enforces difficulty artifact bounds consistently across ALL 4 difficulties (Easy, Medium, Hard, Expert)', async () => {
    for (const difficulty of ['Easy', 'Medium', 'Hard', 'Expert'] as const) {
      const ref = DETERMINISTIC_REFERENCE_SCENARIOS[difficulty];
      const spec = DIFFICULTY_STANDARDS[difficulty];

      // Below minArtifacts must fail by default (no opt-in needed)
      const tooFew = {
        ...ref,
        evidence: ref.evidence.slice(0, spec.minArtifacts - 1),
      };
      const qcFew = validateScenarioQuality(tooFew);
      expect(qcFew.valid).toBe(false);
      expect(qcFew.errors.some((e) => e.includes(`${difficulty} scenarios require`))).toBe(true);

      // Above maxArtifacts must fail by default
      const extraArtifacts = Array.from({ length: spec.maxArtifacts + 1 }, (_, idx) => ({
        id: `ev-${idx + 1}`,
        label: `Artifact ${idx + 1}`,
        category: 'Syslog',
        content: `2026-12-10T10:0${idx % 10}:00Z host-01 kernel: routine event ${idx + 1}`,
      }));
      const tooMany = {
        ...ref,
        evidence: extraArtifacts,
      };
      const qcMany = validateScenarioQuality(tooMany);
      expect(qcMany.valid).toBe(false);
      expect(qcMany.errors.some((e) => e.includes(`${difficulty} scenarios require`))).toBe(true);
    }

    // Verify gateway.generateScenario rejects Easy scenario with only 1 artifact (no bypass!)
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      aiReviewMode: 'off',
      maxScenarioQcAttempts: 1,
    });
    const badEasy = {
      ...DETERMINISTIC_REFERENCE_SCENARIOS.Easy,
      evidence: [DETERMINISTIC_REFERENCE_SCENARIOS.Easy.evidence[0]],
      rubric: [
        { category: 'Root Cause', weight: 40, criteria: 'A', evidenceRefs: ['ev-1'] },
        { category: 'Remediation', weight: 60, criteria: 'B', evidenceRefs: ['ev-1'] },
      ],
    };
    const gw = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      async () =>
        ({
          text: JSON.stringify(badEasy),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 100 },
        }) as never
    );
    await expect(gw.generateScenario({ difficulty: 'Easy', avoidTitles: [] })).rejects.toThrow(
      GeminiValidationError
    );
  });

  it('computes authoritative weighted score server-side, overrides contradictory AI top-level scorePercent, preserves hint/delta scoring, and rejects mismatched categories', async () => {
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy; // Rubric weights: 40% + 60% = 100%

    // Unit test: contradictory AI scorePercent (99) overridden by rubric weighted average: (100*40 + 50*60)/100 = 70%
    const auth = computeAuthoritativeRubricEvaluation({
      storedRubric: easyRef.rubric,
      rawBreakdown: [
        {
          category: 'remediation & hardening', // case-insensitive match
          scorePercent: 50,
          maxWeight: 99, // tampered maxWeight ignored
          assessment: 'strong', // inconsistent label corrected to 'partial'
          rationale: 'Partial fix proposed.',
        },
        {
          category: 'Root-cause identification',
          scorePercent: 100,
          maxWeight: 1,
          assessment: 'strong',
          rationale: 'Exact fallback flaw identified.',
        },
      ],
      fallbackScorePercent: 99,
    });
    expect(auth.valid).toBe(true);
    expect(auth.scorePercent).toBe(70);
    expect(auth.resultStatus).toBe('partially_correct');
    expect(auth.correct).toBe(false);
    // Ordered & canonicalized to stored rubric
    expect(auth.rubricBreakdown?.[0]).toMatchObject({
      category: 'Root-cause identification',
      maxWeight: 40,
      scorePercent: 100,
      assessment: 'strong',
    });
    expect(auth.rubricBreakdown?.[1]).toMatchObject({
      category: 'Remediation & hardening',
      maxWeight: 60,
      scorePercent: 50,
      assessment: 'partial',
    });

    // Missing or invented category must fail validation
    const missingCat = computeAuthoritativeRubricEvaluation({
      storedRubric: easyRef.rubric,
      rawBreakdown: [
        {
          category: 'Root-cause identification',
          scorePercent: 100,
          maxWeight: 40,
          assessment: 'strong',
          rationale: 'Only one category returned.',
        },
      ],
      fallbackScorePercent: 100,
    });
    expect(missingCat.valid).toBe(false);

    const inventedCat = computeAuthoritativeRubricEvaluation({
      storedRubric: easyRef.rubric,
      rawBreakdown: [
        {
          category: 'Root-cause identification',
          scorePercent: 100,
          maxWeight: 40,
          assessment: 'strong',
          rationale: 'Good.',
        },
        {
          category: 'Hallucinated Category',
          scorePercent: 100,
          maxWeight: 60,
          assessment: 'strong',
          rationale: 'Invented.',
        },
      ],
      fallbackScorePercent: 100,
    });
    expect(inventedCat.valid).toBe(false);

    // End-to-end HTTP test: contradictory AI scorePercent overridden + hint penalty + delta scoring preserved
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      aiReviewMode: 'off',
      quotaGuestDaily: 10,
      rateLimitGenPerMin: 50,
      rateLimitEvalPerMin: 50,
      maxDynamicAttempts: 3,
    });
    const store = new LocalAtomicStore(config);
    let evalCall = 0;

    const sdkMock = vi.fn(async (params: { contents?: unknown; config?: { responseSchema?: { required?: string[] } } }) => {
      const req = params.config?.responseSchema?.required ?? [];
      if (req.includes('evidence')) {
        return {
          text: JSON.stringify(easyRef),
          usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 200 },
        };
      }
      evalCall += 1;
      if (evalCall === 1) {
        // Attempt 1: AI falsely claims 95% / correct=true, while rubric scores yield (50*40 + 50*60)/100 = 50%
        return {
          text: JSON.stringify({
            resultStatus: 'correct',
            correct: true,
            scorePercent: 95,
            feedback: 'Partial answer.',
            whatYouGotRight: ['Noticed AAA issue'],
            whatYouMissed: ['Missing local fallback recommendation'],
            rubricBreakdown: [
              {
                category: 'Root-cause identification',
                scorePercent: 50,
                maxWeight: 40,
                assessment: 'partial',
                rationale: 'Mentioned AAA but not method none.',
              },
              {
                category: 'Remediation & hardening',
                scorePercent: 50,
                maxWeight: 60,
                assessment: 'partial',
                rationale: 'Needs explicit local fallback and VTY ACL.',
              },
            ],
            recommendedNextSteps: ['Inspect aaa authentication line.'],
          }),
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 100 },
        };
      }
      if (JSON.stringify(params.contents ?? '').includes('Second try.')) {
        // Attempt 2 (internal retries across primary + fallbacks): Evaluator omits a rubric category -> must fail cleanly with 502 and unlock session!
        return {
          text: JSON.stringify({
            resultStatus: 'correct',
            correct: true,
            scorePercent: 100,
            feedback: 'Broken evaluator response.',
            whatYouGotRight: ['Something'],
            whatYouMissed: [],
            rubricBreakdown: [
              {
                category: 'Root-cause identification',
                scorePercent: 100,
                maxWeight: 40,
                assessment: 'strong',
                rationale: 'Good.',
              },
            ],
            recommendedNextSteps: [],
          }),
          usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 80 },
        };
      }
      // Attempt 3: Full weighted solve: (100*40 + 90*60)/100 = 94%
      return {
        text: JSON.stringify({
          resultStatus: 'partially_correct', // contradictory status overridden to 'correct'
          correct: false,
          scorePercent: 60, // contradictory percentage overridden to 94
          feedback: 'Thorough analysis and hardening.',
          whatYouGotRight: ['Identified none fallback', 'Replaced with local + VTY ACL'],
          whatYouMissed: [],
          rubricBreakdown: [
            {
              category: 'Root-cause identification',
              scorePercent: 100,
              maxWeight: 40,
              assessment: 'strong',
              rationale: 'Exact root cause identified.',
            },
            {
              category: 'Remediation & hardening',
              scorePercent: 90,
              maxWeight: 60,
              assessment: 'strong',
              rationale: 'Strong remediation with VTY ACL.',
            },
          ],
          recommendedNextSteps: ['Verify break-glass login.'],
        }),
        usageMetadata: { promptTokenCount: 130, candidatesTokenCount: 110 },
      };
    });

    const gemini = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    const { app } = await createApp({ config, store, gemini, enableFrontendMiddleware: false });

    const gen = await request(app).post('/api/dynamic-challenges/generate').send({ difficulty: 'Easy' });
    expect(gen.status).toBe(200);
    const cookie = gen.headers['set-cookie'];
    const sid = gen.body.sessionId as string;
    const withCookie = (req: request.Test) => (cookie ? req.set('Cookie', cookie) : req);

    // Reveal 1 hint (-75 pts penalty)
    const hintRes = await withCookie(
      request(app).post(`/api/dynamic-challenges/${sid}/hints`)
    ).send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintPenalty).toBe(75);

    // Attempt 1: authoritative 50% of 1000 = 500 - 75 hint penalty = 425 pts, partially_correct, retryable
    const sub1 = await withCookie(
      request(app).post(`/api/dynamic-challenges/${sid}/submit`)
    ).send({ answer: 'AAA fallback failed.' });
    expect(sub1.status).toBe(200);
    expect(sub1.body.scorePercent).toBe(50);
    expect(sub1.body.resultStatus).toBe('partially_correct');
    expect(sub1.body.correct).toBe(false);
    expect(sub1.body.score).toBe(425);
    expect(sub1.body.pointsAwarded).toBe(425);
    expect(sub1.body.canRetry).toBe(true);

    // Attempt 2: invalid evaluator breakdown fails with 502 and does not lock or award points
    const sub2 = await withCookie(
      request(app).post(`/api/dynamic-challenges/${sid}/submit`)
    ).send({ answer: 'Second try.' });
    expect(sub2.status).toBe(502);

    // Attempt 3: authoritative 94% of 1000 = 940 - 75 = 865; delta = 865 - 425 = 440 pts!
    const sub3 = await withCookie(
      request(app).post(`/api/dynamic-challenges/${sid}/submit`)
    ).send({ answer: 'Replace none fallback with local encrypted secret and restrict VTY ACL.' });
    expect(sub3.status).toBe(200);
    expect(sub3.body.scorePercent).toBe(94);
    expect(sub3.body.resultStatus).toBe('correct');
    expect(sub3.body.correct).toBe(true);
    expect(sub3.body.score).toBe(865);
    expect(sub3.body.pointsAwarded).toBe(440);
    expect(sub3.body.completed).toBe(true);
  });

  it('maintains backward compatibility for legacy sessions stored without a structured rubric', () => {
    const legacy = computeAuthoritativeRubricEvaluation({
      storedRubric: undefined,
      rawBreakdown: undefined,
      fallbackScorePercent: 84,
    });
    expect(legacy.valid).toBe(true);
    expect(legacy.usedStoredRubric).toBe(false);
    expect(legacy.scorePercent).toBe(84);
    expect(legacy.resultStatus).toBe('correct');
    expect(legacy.correct).toBe(true);
  });
});

describe('Phase 4 Stabilization — Separate Stage AI Models & Consolidated Canonical Domains', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults stage-specific models to geminiModel and routes generate/review/evaluate to their configured models with global budget tracking', async () => {
    // 1. Default inheritance from GEMINI_MODEL
    const inherited = loadServerConfig({ geminiModel: 'gemini-2.5-flash' });
    expect(inherited.geminiModelGenerate).toBe('gemini-2.5-flash');
    expect(inherited.geminiModelReview).toBe('gemini-2.5-flash');
    expect(inherited.geminiModelEvaluate).toBe('gemini-2.5-flash');

    // 2. Distinct per-stage model routing + global budget reservation/reconciliation
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key',
      geminiModel: 'gemini-3.5-flash-lite',
      geminiModelGenerate: 'gemini-2.5-flash',
      geminiModelReview: 'gemini-3-flash-preview',
      geminiModelEvaluate: 'gemini-2.5-pro',
      aiReviewMode: 'always',
      maxScenarioQcAttempts: 1,
    });
    const store = new LocalAtomicStore(config);
    const observedCalls: Array<{ model: string; hasThinkingConfig: boolean }> = [];
    const easyRef = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;

    const sdkMock = vi.fn(
      async (params: {
        model: string;
        config?: { thinkingConfig?: unknown; responseSchema?: { required?: string[] } };
      }) => {
        observedCalls.push({
          model: params.model,
          hasThinkingConfig: Boolean(params.config?.thinkingConfig),
        });
        const req = params.config?.responseSchema?.required ?? [];
        if (req.includes('technicalEnvironment') && req.includes('rootCause')) {
          return {
            text: JSON.stringify({
              incidentId: 'INC-REF-E01',
              domain: easyRef.domain,
              difficulty: 'Easy',
              severity: 'Medium',
              title: easyRef.title,
              technicalEnvironment: {
                organizationType: 'Enterprise branch network',
                vendorPlatforms: ['Cisco IOS-XE 17.x'],
                architectureSummary: 'Branch router BR-RTR-01 authenticating VTY users via CORP-ISE-01.',
                networkSegments: [
                  { name: 'AAA Corp', cidr: '10.10.50.0/24', zone: 'corp', purpose: 'TACACS+ servers' },
                ],
              },
              networkTopology: null,
              intendedSecurityRequirements: ['Require TACACS+ authentication with local secret fallback'],
              actualDeviceState: [
                {
                  deviceName: 'BR-RTR-01',
                  platform: 'Cisco IOS-XE 17.x',
                  role: 'Branch router',
                  interfacesOrEndpoints: ['GigabitEthernet0/0'],
                  actualConfigurationState: 'aaa authentication login default group tacacs+ none',
                  deviationFromPolicy: 'Fallback method set to none instead of local',
                },
              ],
              incidentTimeline: [
                {
                  timestamp: '2026-12-10T09:14:02Z',
                  actorOrDevice: 'BR-RTR-01',
                  event: 'TACACS+ server 10.10.50.10 unreachable',
                  evidenceId: 'ev-2',
                },
              ],
              rootCause: {
                summary: 'AAA fallback method none permits unauthenticated logins during TACACS+ outage.',
                mechanism: 'group tacacs+ none bypasses authentication on server unreachable',
                primaryDeviceOrComponent: 'BR-RTR-01',
                exploitedOrBrokenControl: 'AAA fallback authentication list',
              },
              evidenceRelationships: [
                {
                  evidenceId: 'ev-1',
                  artifactType: 'Cisco IOS-XE Config',
                  sourceDevice: 'BR-RTR-01',
                  provesWhat: 'Shows aaa authentication login default group tacacs+ none',
                  correlatesWithIds: ['ev-2'],
                },
                {
                  evidenceId: 'ev-2',
                  artifactType: 'Syslog',
                  sourceDevice: 'BR-RTR-01',
                  provesWhat: 'Shows unreachable TACACS+ followed by method: none login',
                  correlatesWithIds: ['ev-1'],
                },
              ],
              expectedAnswers: {
                primaryAnswer: easyRef.expectedAnswer,
                requiredFindings: ['aaa fallback none', 'BR-RTR-01'],
                acceptableAlternativeAnswers: [
                  'Configure group tacacs+ local and apply an inbound VTY access-class ACL.',
                ],
              },
              remediationSteps: [
                {
                  stepOrder: 1,
                  targetDeviceOrControl: 'BR-RTR-01',
                  action: 'Replace fallback none with local',
                  vendorCommandsOrControls: ['aaa authentication login default group tacacs+ local'],
                  operationalImpactNote: 'Requires valid local break-glass secret before removal.',
                },
              ],
              expectedPostRemediationBehavior: ['Unauthenticated VTY logins fail when TACACS+ is down.'],
            }),
            usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 80 },
          };
        }
        if (req.includes('evidence')) {
          return {
            text: JSON.stringify(easyRef),
            usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 150 },
          };
        }
        if (req.includes('derivedRootCause') && req.includes('solvableFromEvidenceAlone')) {
          return {
            text: JSON.stringify({
              derivedRootCause:
                'BR-RTR-01 AAA authentication uses fallback method none during TACACS+ 10.10.50.10 outage.',
              supportingEvidenceCitations: ['ev-1', 'ev-2'],
              proposedRemediation: 'Replace fallback none with local and restrict VTY access.',
              competingHypotheses: [],
              missingInformationGaps: [],
              solvableFromEvidenceAlone: true,
              confidence: 'high',
            }),
            usageMetadata: { promptTokenCount: 70, candidatesTokenCount: 30 },
          };
        }
        if (req.includes('blindSolveAligned') && req.includes('criteriaScores')) {
          return {
            text: JSON.stringify({
              approved: true,
              blindSolveAligned: true,
              confidenceLevel: 'high',
              discoveredValidAlternatives: [],
              criteriaScores: [
                { criterion: 'technical_accuracy', status: 'pass', rationale: 'Valid IOS-XE syntax.' },
                { criterion: 'evidence_consistency', status: 'pass', rationale: 'Consistent.' },
                { criterion: 'logical_reasoning', status: 'pass', rationale: 'Sound.' },
                { criterion: 'question_clarity', status: 'pass', rationale: 'Clear.' },
                { criterion: 'answer_correctness', status: 'pass', rationale: 'Accurate.' },
                { criterion: 'challenge_solvability', status: 'pass', rationale: 'Solvable.' },
                { criterion: 'operational_realism', status: 'pass', rationale: 'Realistic.' },
                { criterion: 'difficulty_alignment', status: 'pass', rationale: 'Easy.' },
                { criterion: 'remediation_effectiveness', status: 'pass', rationale: 'Safe.' },
              ],
              issues: [],
            }),
            usageMetadata: { promptTokenCount: 90, candidatesTokenCount: 30 },
          };
        }
        return {
          text: JSON.stringify({
            resultStatus: 'correct',
            correct: true,
            scorePercent: 90,
            feedback: 'Solid findings.',
            whatYouGotRight: ['Root cause found'],
            whatYouMissed: [],
            rubricBreakdown: [
              {
                category: 'Root-cause identification',
                scorePercent: 90,
                maxWeight: 40,
                assessment: 'strong',
                rationale: 'Accurate.',
              },
              {
                category: 'Remediation & hardening',
                scorePercent: 90,
                maxWeight: 60,
                assessment: 'strong',
                rationale: 'Accurate.',
              },
            ],
            recommendedNextSteps: [],
          }),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 80 },
        };
      }
    );

    const budgetGuard = {
      reserveAttempt: (reserveTokens: number) =>
        store.reserveGlobalGeminiAttemptBudget(
          {
            dailyRequestLimit: config.globalGeminiDailyRequests,
            monthlyRequestLimit: config.globalGeminiMonthlyRequests,
            dailyTokenLimit: config.globalGeminiDailyTokens,
            monthlyTokenLimit: config.globalGeminiMonthlyTokens,
          },
          reserveTokens
        ),
      reconcileAttempt: (p: { reservedDailyTokens: number; reservedMonthlyTokens: number; chargedTokens: number }) =>
        store.reconcileGlobalGeminiAttemptBudget(p),
    };

    const gw = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3],
      budgetGuard
    );

    const generated = await gw.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    const evaluated = await gw.evaluateSubmission({
      title: generated.title,
      difficulty: 'Easy',
      domain: generated.domain,
      briefing: generated.briefing,
      objective: generated.objective,
      evidence: generated.evidence,
      expectedAnswer: generated.expectedAnswer,
      acceptableAlternativeAnswers: generated.acceptableAlternativeAnswers,
      evaluationCriteria: generated.evaluationCriteria,
      rubric: generated.rubric,
      playerAnswer: 'Replace none fallback with local and apply VTY ACL.',
    });

    expect(evaluated.scorePercent).toBe(90);
    expect(observedCalls).toEqual([
      { model: 'gemini-2.5-flash', hasThinkingConfig: false },
      { model: 'gemini-2.5-flash', hasThinkingConfig: false },
      { model: 'gemini-3-flash-preview', hasThinkingConfig: true },
      { model: 'gemini-3-flash-preview', hasThinkingConfig: true },
      { model: 'gemini-2.5-pro', hasThinkingConfig: false },
    ]);

    const globalUsage = await store.getGlobalGeminiUsage();
    expect(globalUsage.dailyRequests).toBe(5);
    expect(globalUsage.dailyTokens).toBe(180 + 300 + 100 + 120 + 180);
  });

  it('consolidates frontend & backend Dynamic Challenge domains to a single canonical source while preserving legacy domain aliases', async () => {
    // Frontend, backend, and shared catalogs are strictly identical and free of duplicate legacy names
    expect(FRONTEND_DOMAINS).toEqual(SHARED_DOMAINS);
    expect(ALLOWED_DYNAMIC_DOMAINS).toEqual(SHARED_DOMAINS);
    expect(FRONTEND_DOMAIN_CATEGORIES).toEqual(SERVER_DOMAIN_CATEGORIES);
    expect(new Set(SHARED_DOMAINS).size).toBe(SHARED_DOMAINS.length);
    expect(SHARED_DOMAINS.length).toBe(23);

    for (const legacyName of Object.keys(LEGACY_DOMAIN_ALIASES)) {
      expect(SHARED_DOMAINS).not.toContain(legacyName);
      const canonical = LEGACY_DOMAIN_ALIASES[legacyName];
      expect(SHARED_DOMAINS).toContain(canonical);
      expect(resolveCanonicalDynamicDomain(legacyName)).toBe(canonical);
      expect(validateRequestedDomain(legacyName)).toBe(canonical);
    }

    expect(() => validateRequestedDomain('Nonexistent Injection Domain')).toThrow(GeminiValidationError);
  });

  it('automatically fails over to gemini-3.1-flash-lite and gemini-4-hydrogen when gemini-3.5-flash-lite returns transient 503 high-demand errors', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiModel: 'gemini-3.5-flash-lite',
      aiReviewMode: 'off',
    });

    const attemptedModels: Array<{ model: string; hasThinkingConfig: boolean }> = [];
    const refScenario = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const sdkMock = vi.fn(async (params: { model: string; config?: Record<string, unknown> }) => {
      attemptedModels.push({
        model: params.model,
        hasThinkingConfig: Boolean(params.config?.thinkingConfig),
      });
      if (attemptedModels.length <= 2) {
        const err = new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
        ) as Error & { status: number };
        err.status = 503;
        throw err;
      }
      return {
        text: JSON.stringify(refScenario),
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 200 },
      };
    });

    const gw = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const generated = await gw.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(generated.title).toBe(refScenario.title);
    expect(attemptedModels).toEqual([
      { model: 'gemini-3.5-flash-lite', hasThinkingConfig: false },
      { model: 'gemini-3.1-flash-lite', hasThinkingConfig: false },
      { model: 'gemini-4-hydrogen', hasThinkingConfig: true },
    ]);
  });

  it('recovers from transient 503 spikes by failing over from gemini-4-hydrogen through gemini-3.5-flash-lite to gemini-3.1-flash-lite without re-hitting cooled-down models', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      geminiModel: 'gemini-4-hydrogen',
      geminiTimeoutMs: 2_000,
      aiReviewMode: 'off',
    });

    const attemptedModels: string[] = [];
    const refScenario = DETERMINISTIC_REFERENCE_SCENARIOS.Easy;
    const sdkMock = vi.fn(async (params: { model: string }) => {
      attemptedModels.push(params.model);
      if (attemptedModels.length <= 2) {
        const err = new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
        ) as Error & { status: number };
        err.status = 503;
        throw err;
      }
      return {
        text: JSON.stringify(refScenario),
        usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 200 },
      };
    });

    const gw = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );

    const generated = await gw.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
    expect(generated.title).toBe(refScenario.title);
    expect(attemptedModels).toEqual([
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
    ]);
  });
});
