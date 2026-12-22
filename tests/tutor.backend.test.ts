import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { CAMPAIGN_TUTOR_SPECS } from '../server/campaignSpecs';
import { loadServerConfig } from '../server/config';
import {
  buildTutorSystemPrompt,
  buildTutorUserParts,
  createGeminiGateway,
  ModelHealthTracker,
  type GeminiGateway,
  type TutorQuestionParams,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import crypto from 'crypto';
import { createGuestSampleDynamicSession } from '../server/guestSampleChallenge';
import { ROOMS } from '../src/data/levels';
import { withSelectionTasks } from './helpers/dynamicSelectionFixture';
import {
  acceptGuestEligibilityInTest,
  wrapTokenVerifierWithTestEligibility,
} from './helpers/eligibilityBackendHelper';

function makeAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'signed-in-token') {
      return {
        uid: 'tutor-user-1',
        email: 'analyst@example.com',
        emailVerified: true,
        name: 'Analyst One',
      };
    }
    throw new Error('Invalid token');
  };
}

function makeFakeDynamicGateway(capturedTutorParams: TutorQuestionParams[] = []): GeminiGateway {
  return {
    async generateScenario({ difficulty, domain }) {
      return withSelectionTasks(
        {
          title: `DHCP Snooping Incident (${difficulty})`,
          domain: domain || 'Switch Security',
          briefing: 'Access switch SW-02 shows rogue DHCP offers on Gi1/0/14.',
          objective: 'Find the rogue DHCP port and harden the switchport.',
          evidence: [
            {
              id: 'ev-1',
              label: 'Switch Config',
              category: 'Cisco IOS-XE Config',
              formatHint: 'config',
              content: 'interface GigabitEthernet1/0/14\n switchport mode access\n!',
            },
          ],
          hints: ['Check ip dhcp snooping trust settings.', 'Untrusted secret hint 2', 'Untrusted secret hint 3'],
          expectedAnswer: 'SECRET_EXPECTED_ANSWER_ENABLE_DHCP_SNOOPING_ON_UPLINK_ONLY',
          evaluationCriteria: [
            'SECRET_CRITERION_IDENTIFY_UNTRUSTED_GI1_0_14_ACCESS_PORT',
            'SECRET_CRITERION_KEEP_TRUST_ONLY_ON_AUTHORIZED_UPLINK',
          ],
          explanation: 'Rogue DHCP server attached to access port Gi1/0/14 without snooping.',
          stepByStepExplanation: ['Inspect snooping bindings.', 'Confirm Gi1/0/14 is untrusted.'],
          defensiveRecommendations: ['Enable ip dhcp snooping and DAI.'],
          tokensUsed: 120,
        },
        difficulty
      );
    },
    async askTutorStream(params, onDelta) {
      capturedTutorParams.push(params);
      const chunks =
        params.mode === 'post_completion'
          ? ['Debrief: ', 'the rogue server was on [ev-1:L1].']
          : ['Inspect ', '[ev-1:L1] to check whether snooping trust belongs on an access port.'];
      for (const ch of chunks) {
        onDelta?.(ch);
      }
      return {
        reply: chunks.join(''),
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 42,
        promptTokens: 30,
        candidateTokens: 12,
      };
    },
  };
}

function parseSseEvents(rawBody: string): Array<{ event: string; data: Record<string, unknown> }> {
  const events: Array<{ event: string; data: Record<string, unknown> }> = [];
  for (const block of rawBody.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length > 0) {
      events.push({
        event: eventName,
        data: JSON.parse(dataLines.join('\n')) as Record<string, unknown>,
      });
    }
  }
  return events;
}

describe('Ask Gemini Cybersecurity Tutor Backend', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('keeps CAMPAIGN_TUTOR_SPECS aligned with all 10 campaign rooms without spoiler leak in active_learning', () => {
    expect(Object.keys(CAMPAIGN_TUTOR_SPECS)).toHaveLength(ROOMS.length);
    for (const room of ROOMS) {
      const spec = CAMPAIGN_TUTOR_SPECS[room.id];
      expect(spec).toBeDefined();
      expect(spec.roomId).toBe(room.id);
      expect(spec.title).toBe(room.title);
      expect(spec.visibleArtifacts.length).toBeGreaterThanOrEqual(1);
    }

    const activePrompt = buildTutorSystemPrompt({
      challengeType: 'dynamic',
      challengeTitle: 'DHCP Test',
      domain: 'Switch Security',
      difficulty: 'Easy',
      mode: 'active_learning',
      briefing: 'Users cannot reach DHCP.',
      objective: 'Find the misconfigured port.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Switch Config',
          category: 'Config',
          content: 'ip dhcp snooping',
        },
      ],
      revealedHints: ['Hint 1 only'],
      question: 'What does this config mean?',
      history: [],
    });
    expect(activePrompt).toContain("You are Breachroom's general-purpose AI Assistant.");
    expect(activePrompt).toContain('You are not a coach, tutor, evaluator, or hint generator.');
    expect(activePrompt).toContain('Do not claim access to information that has not been provided.');

    const userParts = buildTutorUserParts({
      challengeType: 'dynamic',
      challengeTitle: 'DHCP Test',
      domain: 'Switch Security',
      difficulty: 'Easy',
      mode: 'active_learning',
      briefing: 'Users cannot reach DHCP.',
      objective: 'Find the misconfigured port.',
      evidence: [{ id: 'ev-1', label: 'Switch Config', category: 'Config', content: 'ip dhcp snooping' }],
      revealedHints: ['Hint 1 only'],
      question: 'Help me read line 1.',
      history: [],
    });
    const combinedUserPrompt = JSON.stringify(userParts);
    expect(combinedUserPrompt).toContain('Hint 1 only');
    expect(combinedUserPrompt).not.toContain('SECRET_EXPECTED_ANSWER');
    expect(combinedUserPrompt).not.toContain('Untrusted secret hint 2');
  });

  it('excludes privateExpectedAnswer and privateEvaluationCriteria from model payloads while streaming direct reasoning from visible evidence', async () => {
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const config = loadServerConfig({
      geminiApiKey: 'test-key-not-used-by-override',
      geminiModelTutor: 'gemini-3.1-flash-lite-preview',
      geminiFallbackModelsTutor: [],
    });

    let capturedModelRequest = '';
    const gateway = createGeminiGateway(config, logger, metrics, undefined, undefined, {
      generateContentStreamOverride: (async (req: unknown) => {
        capturedModelRequest = JSON.stringify(req);
        return (async function* () {
          yield {
            text: 'Based on the visible port config, Gi1/0/14 lacks dhcp snooping trust.',
            usageMetadata: { totalTokenCount: 25 },
          };
        })();
      }) as NonNullable<Parameters<typeof createGeminiGateway>[5]>['generateContentStreamOverride'],
    });

    let streamedText = '';
    const result = await gateway.askTutorStream!(
      {
        challengeType: 'dynamic',
        challengeTitle: 'DHCP Test',
        domain: 'Switch Security',
        difficulty: 'Easy',
        mode: 'active_learning',
        briefing: 'Brief',
        objective: 'Objective',
        evidence: [
          {
            id: 'ev-1',
            label: 'Switch Config',
            category: 'Config',
            content: 'interface Gi1/0/14\n switchport mode access',
          },
        ],
        revealedHints: ['Hint 1 visible'],
        question: 'Explain the issue in the switch config.',
        history: [],
        privateExpectedAnswer: 'SECRET_EXPECTED_ANSWER_ENABLE_DHCP_SNOOPING_ON_UPLINK_ONLY',
        privateEvaluationCriteria: ['SECRET_CRITERION_IDENTIFY_UNTRUSTED_GI1_0_14_ACCESS_PORT'],
      },
      (d) => {
        streamedText += d;
      }
    );

    expect(capturedModelRequest).not.toContain('SECRET_EXPECTED_ANSWER_ENABLE_DHCP_SNOOPING_ON_UPLINK_ONLY');
    expect(capturedModelRequest).not.toContain('SECRET_CRITERION_IDENTIFY_UNTRUSTED_GI1_0_14_ACCESS_PORT');
    expect(streamedText).toBe('Based on the visible port config, Gi1/0/14 lacks dhcp snooping trust.');
    expect(result.reply).toBe('Based on the visible port config, Gi1/0/14 lacks dhcp snooping trust.');
  });

  it('streams SSE tutor answers, excludes private criteria while active, and unlocks post_completion debrief after completion', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-tutor-sse-'));
    dirs.push(dataDir);
    const capturedParams: TutorQuestionParams[] = [];
    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 5,
      quotaTutorFreeDaily: 10,
      quotaTutorFreeMonthly: 50,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeDynamicGateway(capturedParams),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ difficulty: 'Easy' });
    expect(genRes.status).toBe(200);
    const sessionId = genRes.body.sessionId as string;

    // 1. Active learning SSE ask
    const sseRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer signed-in-token')
      .buffer(true)
      .parse((res, cb) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk.toString();
        });
        res.on('end', () => cb(null, data));
      })
      .send({
        challengeType: 'dynamic',
        sessionId,
        playMode: 'learning',
        question: 'How does ip dhcp snooping trust work here?',
        history: [],
        selectedEvidence: {
          artifactId: 'ev-1',
          label: 'Switch Config',
          lineNumber: 1,
          excerpt: 'interface GigabitEthernet1/0/14',
        },
        clientProgress: { notes: 'Checking Gi1/0/14' },
        stream: true,
      });

    expect(sseRes.status).toBe(200);
    const events = parseSseEvents(sseRes.body as unknown as string);
    expect(events.map((e) => e.event)).toContain('meta');
    expect(events.map((e) => e.event)).toContain('delta');
    expect(events.map((e) => e.event)).toContain('done');
    const doneEvent = events.find((e) => e.event === 'done');
    expect(doneEvent?.data.mode).toBe('active_learning');
    expect(doneEvent?.data.reply).toContain('[ev-1:L1]');

    // Confirm active_learning omitted private solutions, unrevealed hints, and client-supplied notes (Phase 1.4)
    expect(capturedParams[0].mode).toBe('active_learning');
    expect(capturedParams[0].postCompletionSolution).toBeUndefined();
    expect(capturedParams[0].revealedHints).toEqual([]);
    expect(JSON.stringify(capturedParams[0])).not.toContain('Checking Gi1/0/14');

    // 2. Complete challenge via give-up, then verify post_completion unlocks
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/give-up`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({});
    expect(giveUpRes.status).toBe(200);

    const debriefRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer signed-in-token')
      .send({
        challengeType: 'dynamic',
        sessionId,
        playMode: 'learning',
        question: 'Walk me through why my answer worked.',
        history: [{ role: 'user', text: 'Earlier Q' }],
        stream: false,
      });

    expect(debriefRes.status).toBe(200);
    expect(debriefRes.body.mode).toBe('post_completion');
    expect(capturedParams[1].mode).toBe('post_completion');
    expect(capturedParams[1].postCompletionSolution).toContain('SECRET_EXPECTED_ANSWER');
  });

  it('allows active guided tutoring in unified untimed mode, unlocks after Campaign solvedProof, and keeps tutor quotas separate with refund on failure', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-tutor-quota-'));
    dirs.push(dataDir);
    let shouldFailTutor = false;
    const baseGateway = makeFakeDynamicGateway();
    const gateway: GeminiGateway = {
      ...baseGateway,
      async askTutorStream(params, onDelta) {
        if (shouldFailTutor) {
          const err = new Error('Provider temporary outage') as Error & {
            status?: number;
            retryable?: boolean;
          };
          err.status = 502;
          err.retryable = true;
          throw err;
        }
        return baseGateway.askTutorStream!(params, onDelta);
      },
    };

    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 2,
      quotaTutorGuestDaily: 3,
      rateLimitTutorPerMin: 20,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    // 1. Active Campaign Room 1 tutoring succeeds in active_learning mode even if a legacy playMode field is sent
    const activeRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'campaign',
        roomId: 1,
        playMode: 'timed',
        question: 'How should I inspect email headers for spoofing?',
        history: [],
        stream: false,
      });
    expect(activeRes.status).toBe(200);
    expect(activeRes.body.mode).toBe('active_learning');
    expect(activeRes.body.tutorQuota.dailyUsed).toBe(1);
    expect(activeRes.body.tutorQuota.dailyLimit).toBe(3);

    // 2. Pre-stream upstream failure returns 502 and refunds tutor quota
    shouldFailTutor = true;
    const failRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Trigger failure',
        history: [],
        stream: false,
      });
    expect(failRes.status).toBe(502);

    // Confirm tutor quota stayed at 1/2 AND challenge quota dailyUsed remained 0
    const entRes = await request(app).get('/api/account/entitlements');
    expect(entRes.status).toBe(200);
    expect(entRes.body.dailyUsed).toBe(0);
    expect(entRes.body.tutorQuota.dailyUsed).toBe(1);
    expect(entRes.body.tutorQuota.dailyLimit).toBe(3);

    // 3. Server-verified Room 1 solutionProof unlocks post_completion debrief (and raw client solvedProof is ignored)
    shouldFailTutor = false;
    const forgedProofRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Can I bypass with unverified solvedProof?',
        history: [],
        clientProgress: {
          solvedProof: {
            verdicts: {
              'mail-1': 'phishing',
              'mail-2': 'safe',
              'mail-3': 'phishing',
              'mail-4': 'phishing',
            },
            isolatedDomain: 'rnicrosoft-sso.com',
          },
        },
        stream: false,
      });
    // Note: without server verification, raw client solvedProof stays in active_learning (or test verifies server proof next)
    expect(forgedProofRes.status).toBe(200);
    expect(forgedProofRes.body.mode).toBe('active_learning');

    const guestVerifyRes = await request(app)
      .post('/api/campaign/guest/rooms/1/verify')
      .set(guestHeaders)
      .set('X-Guest-Session', 'tutor-guest-client-1')
      .send({
        solution: {
          verdicts: {
            'mail-1': 'phishing',
            'mail-2': 'safe',
            'mail-3': 'phishing',
            'mail-4': 'phishing',
          },
          isolatedDomain: 'rnicrosoft-sso.com',
        },
      });
    expect(guestVerifyRes.status).toBe(200);
    expect(guestVerifyRes.body.solutionProof).toBeTruthy();

    const room1ProofRes = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('X-Guest-Session', 'tutor-guest-client-1')
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Explain the domain lookalike indicators now that I solved Room 1.',
        history: [],
        completionProof: guestVerifyRes.body.solutionProof,
        stream: false,
      });
    expect(room1ProofRes.status).toBe(200);
    expect(room1ProofRes.body.mode).toBe('post_completion');
    expect(room1ProofRes.body.tutorQuota.dailyUsed).toBe(3);

    // 4. Exhausted tutor quota returns 429 tutor_quota_exceeded
    const quotaBlocked = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .send({
        challengeType: 'campaign',
        roomId: 2,
        question: 'One more question',
        history: [],
        stream: false,
      });
    expect(quotaBlocked.status).toBe(429);
    expect(quotaBlocked.body.errorCode).toBe('tutor_quota_exceeded');
  });

  it('handles provider_daily_quota on Academy aaa-04 streaming tutor without emitting stderr ERROR logs, unwraps nested streaming ApiError metadata, refunds user tutor quota, and caps in-memory model cooldowns', async () => {
    let nowMs = 1_700_000_000_000;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-tutor-quota-'));
    dirs.push(dataDir);

    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-free-tier-key',
      geminiModelTutor: 'gemini-4-hydrogen',
      geminiFallbackModelsTutor: ['gemini-3.5-flash-lite'],
      geminiDailyQuotaCooldownMs: 15 * 60 * 1000, // 15m bounded probe cooldown
      quotaTutorFreeDaily: 15,
      rateLimitTutorPerMin: 20,
    });
    const metrics = new MetricsRegistry();
    const logger = new StructuredLogger(true);
    const errorSpy = vi.spyOn(logger, 'error');
    const warnSpy = vi.spyOn(logger, 'warn');

    const modelHealth = new ModelHealthTracker({
      dailyQuotaCooldownMs: config.geminiDailyQuotaCooldownMs,
      transientCooldownMs: config.geminiTransientCooldownMs,
      outageCooldownMs: config.geminiOutageCooldownMs,
      nowFn: () => nowMs,
      metrics,
    });

    // Primary model already hit Free Tier daily quota earlier (retryAfterSeconds = 21369 -> capped at 15m in-memory probe window)
    const primaryCooldown = modelHealth.markUnavailable(
      'gemini-4-hydrogen',
      'provider_daily_quota',
      21369
    );
    expect(primaryCooldown.durationMs).toBe(15 * 60 * 1000);

    let fallbackHealthy = false;
    const streamMock = vi.fn(async (params: { model: string }) => {
      if (fallbackHealthy) {
        return (async function* () {
          yield {
            text: 'Inspect the RADIUS attribute mapping in [ev-1:L1] to verify group assignment.',
            usageMetadata: { promptTokenCount: 180, candidatesTokenCount: 42 },
          };
        })();
      }
      // Exact @google/genai streaming ApiError shape: outer HTTP phrase "Too Many Requests" wrapping stringified JSON array
      const innerArrayPayload = JSON.stringify([
        {
          error: {
            code: 429,
            message:
              'You exceeded your current quota, please check your plan and billing details. Please retry in 4h50m44.8s.',
            status: 'RESOURCE_EXHAUSTED',
            details: [
              {
                '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
                violations: [
                  {
                    quotaMetric:
                      'generativelanguage.googleapis.com/generate_content_free_tier_requests',
                    quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
                    quotaDimensions: { location: 'global', model: params.model },
                    quotaValue: '500',
                  },
                ],
              },
              {
                '@type': 'type.googleapis.com/google.rpc.RetryInfo',
                retryDelay: '17445s',
              },
            ],
          },
        },
      ]);
      const wrappedSdkMessage = JSON.stringify({
        error: {
          message: innerArrayPayload,
          code: 429,
          status: 'Too Many Requests',
        },
      });
      throw Object.assign(new Error(wrappedSdkMessage), { status: 429 });
    });

    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      undefined,
      undefined,
      {
        modelHealth,
        nowFn: () => nowMs,
        generateContentStreamOverride: streamMock as never,
      }
    );

    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });

    const res = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer signed-in-token')
      .send({
        challengeType: 'academy',
        challengeId: 'aaa-04',
        question: 'Which RADIUS attribute controls privilege assignment here?',
        history: [],
        stream: true,
      });

    expect(res.status).toBe(503);
    expect(res.body.errorCode).toBe('provider_daily_quota');
    expect(res.body.retryable).toBe(false);
    expect(res.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(res.body.error).toMatch(/daily AI model limit/i);
    expect(res.body.error).toMatch(/progressive hints, deterministic grading, and the official solution/i);
    expect(res.body.error).not.toMatch(/API_KEY|GEMINI_API_KEY|Secrets/i);

    // Zero ERROR logs emitted to stderr — both events logged as structured WARN telemetry
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      'gemini_tutor_failed',
      expect.objectContaining({
        model: 'gemini-3.5-flash-lite',
        category: 'provider_daily_quota',
        providerCode: 429,
        providerStatus: 'RESOURCE_EXHAUSTED',
        quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier',
        quotaModel: 'gemini-3.5-flash-lite',
        attemptedModels: ['gemini-3.5-flash-lite'],
        skippedModels: ['gemini-4-hydrogen'],
      })
    );
    expect(warnSpy).toHaveBeenCalledWith(
      'tutor_chat_route_error',
      expect.objectContaining({
        status: 503,
        category: 'provider_daily_quota',
        challengeType: 'academy',
        threadKey: 'academy:aaa-04',
        actorType: 'user',
        streamHeadersSent: false,
      })
    );

    // User tutor quota was refunded (0 used)
    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer signed-in-token');
    expect(entRes.status).toBe(200);
    expect(entRes.body.tutorQuota.dailyUsed).toBe(0);

    // Advance clock past the bounded 15-minute probe cooldown (instead of waiting 5 hours) -> recovers automatically
    nowMs += 15 * 60 * 1000 + 1000;
    fallbackHealthy = true;

    const recoveredRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer signed-in-token')
      .send({
        challengeType: 'academy',
        challengeId: 'aaa-04',
        question: 'Which RADIUS attribute controls privilege assignment here?',
        history: [],
        stream: false,
      });
    expect(recoveredRes.status).toBe(200);
    expect(recoveredRes.body.reply).toContain('RADIUS attribute');
  });

  it('Phase 1.4 AI Data Minimization: ignores client-supplied notes and answer drafts across all modes, excludes them from outgoing Gemini prompts, and confirms Hints never transmit them', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-tutor-p14-'));
    dirs.push(dataDir);

    const capturedOutgoingGeminiRequests: string[] = [];
    const config = loadServerConfig({
      dataDir,
      geminiApiKey: 'test-key-p14',
      geminiModelTutor: 'gemini-3.1-flash-lite-preview',
      geminiFallbackModelsTutor: [],
      quotaTutorFreeDaily: 25,
      quotaTutorFreeMonthly: 100,
      quotaTutorGuestDaily: 25,
    });
    const logger = new StructuredLogger(true);
    const metrics = new MetricsRegistry();
    const gateway = createGeminiGateway(config, logger, metrics, undefined, undefined, {
      generateContentStreamOverride: (async (req: unknown) => {
        capturedOutgoingGeminiRequests.push(JSON.stringify(req));
        return (async function* () {
          yield {
            text: 'Analysis grounded only in challenge evidence and user question.',
            usageMetadata: { totalTokenCount: 20 },
          };
        })();
      }) as NonNullable<Parameters<typeof createGeminiGateway>[5]>['generateContentStreamOverride'],
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeAuth(), store),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });

    const PRIVATE_NOTE = 'PRIVATE_PLAYER_NOTE_DO_NOT_SHARE_12345';
    const PRIVATE_DRAFT = 'PRIVATE_ANSWER_DRAFT_DO_NOT_SHARE_67890';
    const LEGACY_DRAFT = 'LEGACY_CURRENT_ANSWER_DRAFT_99999';

    // 1. Direct prompt-builder verification even if legacy runtime fields are injected
    const directParts = buildTutorUserParts({
      challengeType: 'campaign',
      challengeTitle: 'Room 01',
      domain: 'Email Security',
      difficulty: 'Easy',
      mode: 'active_learning',
      briefing: 'Suspicious inbound email.',
      objective: 'Classify email.',
      evidence: [{ id: 'mail-1', label: 'Inbox', category: 'Email', content: 'From: spoof@rnicrosoft-sso.com' }],
      revealedHints: [],
      question: 'What is SPF?',
      history: [],
      playerNotes: PRIVATE_NOTE,
      playerAnswerDraft: PRIVATE_DRAFT,
    } as TutorQuestionParams);
    const directPromptJson = JSON.stringify(directParts);
    expect(directPromptJson).not.toContain(PRIVATE_NOTE);
    expect(directPromptJson).not.toContain(PRIVATE_DRAFT);
    expect(directPromptJson).not.toContain('UNTRUSTED_PLAYER_NOTES');
    expect(directPromptJson).not.toContain('UNTRUSTED_PLAYER_DRAFT');

    // 2. Seed a Campaign draft with saved notes and puzzle state in the store
    const campSessionRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer signed-in-token');
    expect(campSessionRes.status).toBe(200);
    const campSaveDraftRes = await request(app)
      .put('/api/campaign/rooms/1/draft')
      .set('Authorization', 'Bearer signed-in-token')
      .send({
        puzzleState: { verdicts: { 'mail-1': 'phishing' } },
        notes: 'STORED_SERVER_CAMPAIGN_NOTE_SECRET',
      });
    expect(campSaveDraftRes.status).toBe(200);

    // 3. Seed a user-owned Dynamic Challenge session in the store
    const dynSessionId = crypto.randomUUID();
    const seededDynSession = {
      ...createGuestSampleDynamicSession({
        sessionId: dynSessionId,
        actorSubjectKey: 'tutor-user-1',
        sessionTtlMs: 60_000,
      }),
      ownerType: 'user' as const,
      ownerId: 'tutor-user-1',
    };
    await store.createDynamicSession(seededDynSession);

    // 4. Outdated/modified client explicitly sends notes, answerDraft, and currentAnswerDraft across all 4 modes
    const requests = [
      {
        label: 'general',
        body: {
          challengeType: 'general',
          question: 'User manual question in general mode.',
          history: [{ role: 'user', text: 'Prior general turn' }],
          notes: PRIVATE_NOTE,
          answerDraft: PRIVATE_DRAFT,
          currentAnswerDraft: LEGACY_DRAFT,
          clientProgress: { notes: PRIVATE_NOTE, answerDraft: PRIVATE_DRAFT },
          stream: false,
        },
      },
      {
        label: 'campaign',
        body: {
          challengeType: 'campaign',
          roomId: 1,
          question: 'User manual question in campaign mode.',
          history: [],
          selectedEvidence: { artifactId: 'mail-1', label: 'Mail 1', excerpt: 'rnicrosoft-sso.com' },
          notes: PRIVATE_NOTE,
          answerDraft: PRIVATE_DRAFT,
          currentAnswerDraft: LEGACY_DRAFT,
          clientProgress: { notes: PRIVATE_NOTE, answerDraft: PRIVATE_DRAFT },
          stream: false,
        },
      },
      {
        label: 'academy',
        body: {
          challengeType: 'academy',
          challengeId: 'aaa-04',
          question: 'User manual question in academy mode.',
          history: [],
          notes: PRIVATE_NOTE,
          answerDraft: PRIVATE_DRAFT,
          currentAnswerDraft: LEGACY_DRAFT,
          clientProgress: { notes: PRIVATE_NOTE, answerDraft: PRIVATE_DRAFT },
          stream: false,
        },
      },
      {
        label: 'dynamic',
        body: {
          challengeType: 'dynamic',
          sessionId: dynSessionId,
          question: 'User manual question in dynamic mode.',
          history: [],
          notes: PRIVATE_NOTE,
          answerDraft: PRIVATE_DRAFT,
          currentAnswerDraft: LEGACY_DRAFT,
          clientProgress: { notes: PRIVATE_NOTE, answerDraft: PRIVATE_DRAFT },
          stream: false,
        },
      },
    ];

    for (const tc of requests) {
      const res = await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer signed-in-token')
        .send(tc.body);
      expect(res.status, `Mode ${tc.label} failed`).toBe(200);
    }

    expect(capturedOutgoingGeminiRequests).toHaveLength(4);
    capturedOutgoingGeminiRequests.forEach((reqJson, idx) => {
      expect(reqJson).not.toContain(PRIVATE_NOTE);
      expect(reqJson).not.toContain(PRIVATE_DRAFT);
      expect(reqJson).not.toContain(LEGACY_DRAFT);
      expect(reqJson).not.toContain('STORED_SERVER_CAMPAIGN_NOTE_SECRET');
      expect(reqJson).not.toContain('STORED_SERVER_DYNAMIC_NOTE_SECRET');
      expect(reqJson).not.toContain('UNTRUSTED_PLAYER_NOTES');
      expect(reqJson).not.toContain('UNTRUSTED_PLAYER_DRAFT');
      expect(reqJson).toContain(requests[idx].body.question);
    });
    expect(capturedOutgoingGeminiRequests[0]).toContain('Prior general turn');
    expect(capturedOutgoingGeminiRequests[1]).toContain('rnicrosoft-sso.com');

    // 5. Hints across Campaign, Academy, and Dynamic never call Gemini or transmit notes/drafts
    const beforeHintsGeminiCount = capturedOutgoingGeminiRequests.length;
    const campHintRes = await request(app)
      .post(`/api/campaign/sessions/${campSessionRes.body.sessionId}/hints`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({});
    expect(campHintRes.status).toBe(200);

    const acadHintRes = await request(app)
      .post('/api/academy/challenges/aaa-04/hints')
      .set('Authorization', 'Bearer signed-in-token')
      .send({ hintIndex: 0 });
    expect(acadHintRes.status).toBe(200);

    const dynHintRes = await request(app)
      .post(`/api/dynamic-challenges/${dynSessionId}/hints`)
      .set('Authorization', 'Bearer signed-in-token')
      .send({});
    expect(dynHintRes.status).toBe(200);

    expect(capturedOutgoingGeminiRequests).toHaveLength(beforeHintsGeminiCount);
  });
});
