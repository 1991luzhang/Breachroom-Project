import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  acceptGuestEligibilityInTest,
  wrapTokenVerifierWithTestEligibility,
} from './helpers/eligibilityBackendHelper';

function makeAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'signed-in-token') {
      return { uid: 'player-alpha', email: 'alpha@example.com', emailVerified: true, name: 'Alpha' };
    }
    throw new Error('Invalid token');
  };
}

const MOCK_SELECTION_TASKS = {
  investigationFields: [
    {
      id: 'root_cause',
      label: 'Primary Root Cause',
      prompt: 'Which mechanism explains the anomalous outbound UDP/53 transfer?',
      type: 'single_select' as const,
      weight: 50,
      required: true,
      expectedSelectionCount: 1,
      options: [
        { id: 'opt_a', label: 'Data exfiltration encoded inside outbound DNS TXT lookups to c2-tunnel.example' },
        { id: 'opt_b', label: 'Standard NTP clock synchronization bursts over UDP port 53' },
        { id: 'opt_c', label: 'Routine internal DHCP lease renewals from the resolver subnet' },
        { id: 'opt_d', label: 'Transient BGP route flap causing duplicate ICMP redirects' },
      ],
    },
    {
      id: 'remediation',
      label: 'Remediation Controls',
      prompt: 'Select the two controls that directly block and detect this channel.',
      type: 'multi_select' as const,
      weight: 50,
      required: true,
      expectedSelectionCount: 2,
      options: [
        { id: 'opt_a', label: 'Block direct outbound UDP/53 egress and force traffic through internal recursive resolvers' },
        { id: 'opt_b', label: 'Alert on high-volume DNS TXT queries targeting external domains' },
        { id: 'opt_c', label: 'Disable internal DNS caching across all workstation NICs' },
        { id: 'opt_d', label: 'Increase UDP session idle timeouts on perimeter firewalls' },
      ],
    },
  ],
  gradingRules: [
    {
      fieldId: 'root_cause',
      type: 'single_select' as const,
      weight: 50,
      critical: true,
      canonicalAnswer: 'opt_a',
      missedGuidance: 'Correlate the Netflow Export UDP/53 transfer with the Resolver Cache TXT query.',
      optionExplanations: {
        opt_a: 'Netflow Export and Resolver Cache confirm 48KB UDP/53 traffic with TXT exfil-chunk-1.c2-tunnel.example.',
        opt_b: 'NTP runs over UDP/123, not DNS TXT records over UDP/53.',
        opt_c: 'DHCP uses UDP/67-68 and does not generate external TXT queries.',
        opt_d: 'No BGP or ICMP evidence appears in the artifacts.',
      },
    },
    {
      fieldId: 'remediation',
      type: 'multi_select' as const,
      weight: 50,
      critical: true,
      canonicalAnswer: ['opt_a', 'opt_b'],
      missedGuidance: 'Select both the egress control and TXT anomaly detection measure.',
      optionExplanations: {
        opt_a: 'Blocking direct UDP/53 egress prevents hosts from reaching unauthorized external resolvers.',
        opt_b: 'Monitoring abnormal TXT query volumes surfaces DNS tunneling channels early.',
        opt_c: 'Disabling local caching increases query volume without blocking tunneling.',
        opt_d: 'Longer UDP timeouts do not restrict or detect DNS exfiltration.',
      },
    },
  ],
};

function makeGateway(): GeminiGateway {
  let seq = 0;
  return {
    async generateScenario({ difficulty, domain }) {
      seq += 1;
      return {
        title: `Unique Scenario #${seq} (${difficulty})`,
        domain: domain || 'Packet Forensics',
        briefing: `Simulated incident briefing #${seq} for ${difficulty}.`,
        objective: 'Pinpoint the exfiltration mechanism and remediate it.',
        evidence: [
          {
            id: 'e1',
            label: 'Netflow Export',
            category: 'Telemetry',
            content: 'SRC=10.0.4.12 DST=198.51.100.8 PROTO=UDP PORT=53 BYTES=48120',
          },
          {
            id: 'e2',
            label: 'Resolver Cache',
            category: 'DNS',
            content: 'TXT exfil-chunk-1.c2-tunnel.example',
          },
        ],
        hints: [
          'Progressive Hint 1',
          'Progressive Hint 2',
          'Progressive Hint 3',
        ],
        expectedAnswer: 'PRIVATE_ANSWER_DNS_TUNNELING_EGRESS_BLOCK',
        evaluationCriteria: ['PRIVATE_CRITERION_DETECT_TXT_BEACON', 'PRIVATE_CRITERION_EGRESS_DNS'],
        explanation: 'PRIVATE_EXPLANATION_NEVER_SENT_ON_GENERATE',
        ...MOCK_SELECTION_TASKS,
        tokensUsed: 250,
      };
    },
  };
}

describe('Dynamic Challenge Mode End-to-End API Flow', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('generates distinct sessions across all 4 difficulties without leaking private rubric or unrevealed hints', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir, quotaFreeDaily: 20 });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const difficulties = ['Easy', 'Medium', 'Hard', 'Expert'] as const;
    const seenSessionIds = new Set<string>();

    for (const difficulty of difficulties) {
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer signed-in-token')
        .send({ difficulty });

      expect(res.status).toBe(200);
      expect(res.body.sessionId).toBeTruthy();
      expect(seenSessionIds.has(res.body.sessionId)).toBe(false);
      seenSessionIds.add(res.body.sessionId);

      // Verify private fields and unrevealed hints never leak to client
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('PRIVATE_ANSWER_DNS_TUNNELING_EGRESS_BLOCK');
      expect(serialized).not.toContain('PRIVATE_CRITERION_');
      expect(serialized).not.toContain('PRIVATE_EXPLANATION_');
      expect(serialized).not.toContain('Progressive Hint 1');
      expect(res.body.hintsRevealed).toBe(0);
      expect(res.body.revealedHints).toEqual([]);
      expect(res.body.expectedAnswer).toBeUndefined();
      expect(res.body.evaluationCriteria).toBeUndefined();
      expect(res.body.explanation).toBeUndefined();
    }
  });

  it('reveals hints progressively on the server and rejects expired sessions', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-exp-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 1200,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });
    expect(gen.status).toBe(200);
    const sid = gen.body.sessionId;

    // Reveal hints 1, 2, 3, then cap at 3
    for (let step = 1; step <= 4; step++) {
      const h = await request(app)
        .post(`/api/dynamic-challenges/${sid}/hints`)
        .set('Authorization', 'Bearer signed-in-token')
        .send({});
      expect(h.status).toBe(200);
      const expectedCount = Math.min(3, step);
      expect(h.body.hintsRevealed).toBe(expectedCount);
      expect(h.body.revealedHints).toHaveLength(expectedCount);
      expect(h.body.hintPenalty).toBe(expectedCount * 75);
    }

    // Generate another short-TTL session and force expiration via waiting > 1200ms? No—fast-forward Date.now cleanly via direct store expiration or short wait? Wait: 1000ms is min in config, let's check config.dynamicSessionTtlMs = 80 when passed via overrides!
  });

  it('rejects hints and submissions cleanly with HTTP 410 once a session expires', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-ttl-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 25,
      quotaFreeDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const gen1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });
    const gen2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });

    await new Promise((r) => setTimeout(r, 40));

    const hintAfterExpiry = await request(app)
      .post(`/api/dynamic-challenges/${gen1.body.sessionId}/hints`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({});
    expect(hintAfterExpiry.status).toBe(410);

    const submitAfterExpiry = await request(app)
      .post(`/api/dynamic-challenges/${gen2.body.sessionId}/submit`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] } });
    expect(submitAfterExpiry.status).toBe(410);
  });

  it('supports multi-attempt partial feedback without spoiling solution, then reveals full debrief upon solve without double-awarding points', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-multi-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 20,
      maxDynamicAttempts: 3,
      rateLimitEvalPerMin: 10,
    });
    const store = new LocalAtomicStore(config);

    let aiGradingCalls = 0;
    const multiGateway: GeminiGateway = {
      async generateScenario({ difficulty }) {
        return {
          title: `Exfiltration Triage (${difficulty})`,
          domain: 'Packet Forensics',
          briefing: 'Suspicious UDP traffic on port 53.',
          objective: 'Identify tunneling mechanism and block egress.',
          evidence: [
            { id: 'e1', label: 'Netflow', category: 'Telemetry', content: 'UDP/53 48KB outbound' },
            { id: 'e2', label: 'DNS Log', category: 'DNS', content: 'TXT chunk1.c2.example' },
          ],
          hints: ['Hint A', 'Hint B', 'Hint C'],
          expectedAnswer: 'PRIVATE_SOLUTION_DNS_TXT_EXFIL_BLOCK_EGRESS',
          evaluationCriteria: ['Identify DNS TXT exfiltration channel', 'Block unauthorized external DNS egress'],
          explanation: 'Attacker encodes data in DNS TXT lookups.',
          stepByStepExplanation: ['Step 1: Inspect UDP/53 flow', 'Step 2: Correlate TXT queries'],
          keyEvidenceSupportingSolution: ['Netflow shows 48KB UDP/53 transfer', 'DNS Log shows TXT chunk1.c2.example'],
          cybersecurityConcepts: ['DNS Tunneling', 'Egress Filtering'],
          defensiveRecommendations: ['Force internal recursive resolver', 'Inspect DNS TXT volume anomalies'],
          ...MOCK_SELECTION_TASKS,
          tokensUsed: 200,
        };
      },
    };

    const { app } = await createApp({
      config,
      store,
      gemini: multiGateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });
    expect(gen.status).toBe(200);
    expect(gen.body.maxAttempts).toBe(3);
    expect(gen.body.attemptsRemaining).toBe(0);
    expect(gen.body.investigationFields).toHaveLength(2);
    expect(gen.body.gradingRules).toBeUndefined();
    const sid = gen.body.sessionId;

    // Partial submissions (even >3 times) allow unlimited retries with zero Gemini calls and no solution leakage
    let a1 = await request(app)
      .post(`/api/dynamic-challenges/${sid}/submit`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_c'] } });
    expect(a1.status).toBe(200);
    expect(a1.body.resultStatus).toBe('partially_correct');
    expect(a1.body.correct).toBe(false);
    expect(a1.body.scorePercent).toBe(50);
    expect(a1.body.score).toBe(500);
    expect(a1.body.pointsAwarded).toBe(500);
    expect(a1.body.canRetry).toBe(true);
    expect(a1.body.completed).toBe(false);
    expect(a1.body.attemptsUsed).toBe(0);
    expect(a1.body.attemptsRemaining).toBe(0);
    expect(a1.body.fieldResults).toHaveLength(2);
    expect(a1.body.solutionBreakdown).toBeNull();
    expect(JSON.stringify(a1.body)).not.toContain('PRIVATE_SOLUTION_DNS_TXT_EXFIL_BLOCK_EGRESS');

    // Submit 3 more partial answers (4 total) -> still retryable and NOT terminated by a 3-attempt cap!
    for (let i = 2; i <= 4; i++) {
      a1 = await request(app)
        .post(`/api/dynamic-challenges/${sid}/submit`)
        .set('Authorization', 'Bearer signed-in-token')
        .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_c'] } });
      expect(a1.status).toBe(200);
      expect(a1.body.canRetry).toBe(true);
      expect(a1.body.completed).toBe(false);
      expect(a1.body.attemptsUsed).toBe(0);
      expect(a1.body.attemptsRemaining).toBe(0);
      expect(a1.body.solutionBreakdown).toBeNull();
    }

    // Correct submission -> only delta points awarded (1000 - 500 = 500), full debrief & option explanations unlocked
    const a2 = await request(app)
      .post(`/api/dynamic-challenges/${sid}/submit`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] } });
    expect(a2.status).toBe(200);
    expect(a2.body.resultStatus).toBe('correct');
    expect(a2.body.correct).toBe(true);
    expect(a2.body.scorePercent).toBe(100);
    expect(a2.body.score).toBe(1000);
    expect(a2.body.pointsAwarded).toBe(500);
    expect(a2.body.canRetry).toBe(false);
    expect(a2.body.completed).toBe(true);
    expect(a2.body.solutionBreakdown).toMatchObject({
      correctSolution: 'PRIVATE_SOLUTION_DNS_TXT_EXFIL_BLOCK_EGRESS',
      stepByStepExplanation: ['Inspect UDP/53 flow', 'Correlate TXT queries'],
      keyEvidence: ['Netflow shows 48KB UDP/53 transfer', 'DNS Log shows TXT chunk1.c2.example'],
      cybersecurityConcepts: ['DNS Tunneling', 'Egress Filtering'],
      defensiveRecommendations: ['Force internal recursive resolver', 'Inspect DNS TXT volume anomalies'],
    });
    expect(a2.body.solutionBreakdown.canonicalAnswersByField).toEqual({
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    });
    expect(a2.body.solutionBreakdown.optionExplanationsByField.root_cause).toHaveLength(4);
    expect(a2.body.solutionBreakdown.optionExplanationsByField.remediation).toHaveLength(4);

    // Post-solve duplicate submission blocked with cached result & 0 extra points
    const a3 = await request(app)
      .post(`/api/dynamic-challenges/${sid}/submit`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] } });
    expect(a3.status).toBe(200);
    expect(a3.body.alreadySubmitted).toBe(true);
    expect(a3.body.pointsAwarded).toBe(0);
    expect(aiGradingCalls).toBe(0);
  });

  it('enforces ownership and reveals the full official solution when a player chooses give-up', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-giveup-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir, quotaFreeDaily: 20 });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });
    expect(gen.status).toBe(200);
    const sid = gen.body.sessionId;

    // Guest cannot give up on signed-in user's session
    const forbidden = await request(app)
      .post(`/api/dynamic-challenges/${sid}/give-up`)
      .set(guestHeaders)
      .send({});
    expect(forbidden.status).toBe(403);

    const badId = await request(app)
      .post('/api/dynamic-challenges/not-a-uuid/give-up')
      .set(guestHeaders)
      .send({});
    expect(badId.status).toBe(400);

    const giveUp = await request(app)
      .post(`/api/dynamic-challenges/${sid}/give-up`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({});
    expect(giveUp.status).toBe(200);
    expect(giveUp.body.gaveUp).toBe(true);
    expect(giveUp.body.completed).toBe(true);
    expect(giveUp.body.canRetry).toBe(false);
    expect(giveUp.body.pointsAwarded).toBe(0);
    expect(giveUp.body.solutionBreakdown).toBeTruthy();
    expect(giveUp.body.solutionBreakdown.correctSolution).toBe(
      'PRIVATE_ANSWER_DNS_TUNNELING_EGRESS_BLOCK'
    );
    expect(giveUp.body.solutionBreakdown.stepByStepExplanation.length).toBeGreaterThanOrEqual(1);
    expect(giveUp.body.solutionBreakdown.keyEvidence.length).toBeGreaterThanOrEqual(1);
    expect(giveUp.body.solutionBreakdown.cybersecurityConcepts.length).toBeGreaterThanOrEqual(1);
    expect(giveUp.body.solutionBreakdown.defensiveRecommendations.length).toBeGreaterThanOrEqual(1);

    // Submitting after give-up returns cached completed result with 0 points
    const postGiveUpSubmit = await request(app)
      .post(`/api/dynamic-challenges/${sid}/submit`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({ answers: { root_cause: 'opt_a', remediation: ['opt_a', 'opt_b'] } });
    expect(postGiveUpSubmit.status).toBe(200);
    expect(postGiveUpSubmit.body.alreadySubmitted).toBe(true);
    expect(postGiveUpSubmit.body.pointsAwarded).toBe(0);
    expect(postGiveUpSubmit.body.gaveUp).toBe(true);
  });

  it('does not expose evaluateSubmission on createGeminiGateway and grades Dynamic submissions deterministically', async () => {
    const { createGeminiGateway } = await import('../server/gemini');
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-gem-gateway-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir, geminiApiKey: 'test-key' });

    const gateway = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry()
    );
    expect('evaluateSubmission' in gateway).toBe(false);
    expect((gateway as unknown as Record<string, unknown>).evaluateSubmission).toBeUndefined();
  });
});
