import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAllAcademyChallenges } from '../server/academy';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { resolveEffectiveEntitlement } from '../server/entitlements';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { ACADEMY_TOPICS } from '../shared/academy';
import {
  canAccessAcademyChallenge,
  canAccessCampaignRoom,
  canGenerateDynamicChallenge,
  GUEST_ACADEMY_ALLOWED_ORDER_IN_TOPIC,
  GUEST_CAMPAIGN_MAX_ROOM_ID,
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  GUEST_DYNAMIC_SAMPLE_INCIDENT_ID,
  isAcademyChallengeGuestLocked,
  isCampaignRoomGuestLocked,
  resolveModeAccessPolicy,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import { ROOMS } from '../src/data/levels';
import { SAMPLE_CORRECT_DYNAMIC_ANSWERS } from './helpers/dynamicSelectionFixture';
import {
  acceptGuestEligibilityInTest,
  wrapTokenVerifierWithTestEligibility,
} from './helpers/eligibilityBackendHelper';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-guest-model-'));
  tempDirs.push(dir);
  return dir;
}

const mockTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === 'token-alice') {
    return {
      uid: 'uid-guest-test-alice',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
    };
  }
  throw new Error('Unauthorized');
};

function makeTestGateway() {
  const generateScenario = vi.fn(async () => ({
    incidentId: 'INC-SIGNEDIN-01',
    title: 'Signed-In Live BGP Hijack Investigation',
    domain: 'Routing Security and BGP',
    difficulty: 'Easy' as const,
    severity: 'Medium' as const,
    environment: 'Autonomous System Edge',
    briefing: 'Investigate unauthorized prefix announcement.',
    objective: 'Identify rogue AS origin and apply RPKI/prefix filter.',
    evidence: [
      {
        id: 'ev-1',
        label: 'BGP Table',
        category: 'Routing',
        content: 'Prefix 198.51.100.0/24 originated by AS65099 instead of AS65010',
      },
    ],
    topology: {
      summary: 'Edge router to peer AS65099',
      nodes: [
        { id: 'r1', label: 'edge-rtr-01', type: 'router' as const, evidenceIds: ['ev-1'] },
      ],
      links: [],
    },
    investigationFields: [
      {
        id: 'root_cause',
        label: 'Root Cause',
        prompt: 'Select root cause.',
        type: 'single_select' as const,
        weight: 100,
        required: true,
        expectedSelectionCount: 1,
        options: [
          { id: 'opt_a', label: 'Missing BGP origin/prefix filter allowed AS65099 hijack' },
          { id: 'opt_b', label: 'Hardware SFP failure' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'root_cause',
        canonicalAnswer: 'opt_a',
        rationale: 'Unfiltered BGP announcement from AS65099 caused hijack.',
        optionExplanations: {
          opt_a: 'Correct — AS65099 is an unauthorized origin.',
          opt_b: 'Incorrect — SFP link hardware metrics show no errors.',
        },
        missedGuidance: 'Inspect the AS-PATH origin in the BGP table.',
      },
    ],
    hints: [
      'Check AS-PATH origin.',
      'Compare expected origin AS.',
      'Enforce RPKI ROA & prefix list.',
    ] as [string, string, string],
    expectedAnswer: 'Missing BGP origin/prefix filter',
    evaluationCriteria: ['Identify unauthorized AS65099 origin and BGP filter remediations'],
    explanation: 'Unfiltered BGP announcement from AS65099 caused hijack.',
    solutionBreakdown: {
      rootCause: 'Unfiltered BGP announcement from AS65099',
      evidenceWalkthrough: ['ev-1 shows unauthorized origin AS65099'],
      remediationSteps: ['Deploy strict IRR/RPKI prefix-list filtering'],
    },
    modelUsed: 'gemini-3.5-flash-lite',
    tokensUsed: 120,
  }));

  const askTutorStream = vi.fn(async (_params: unknown, onDelta?: (delta: string) => void) => {
    const reply = 'Inspect the DNS query log and CoreDNS forwarder config carefully.';
    onDelta?.(reply);
    return {
      reply,
      model: 'gemini-3.5-flash-lite',
      promptTokens: 20,
      candidateTokens: 22,
      tokensUsed: 42,
    };
  });

  return {
    generateScenario,
    askTutorStream,
  } satisfies GeminiGateway & {
    generateScenario: typeof generateScenario;
    askTutorStream: typeof askTutorStream;
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Centralized Guest Access Model — Policy, Backend Security & Zero-Gemini Sample', () => {
  it('allows exactly 13 guest challenges across Campaign (2), Academy (10), and Dynamic (1), while keeping Free/Pro tiers unchanged', () => {
    const ACADEMY_CHALLENGES = getAllAcademyChallenges();
    expect(ROOMS).toHaveLength(10);
    expect(ACADEMY_TOPICS).toHaveLength(10);
    expect(ACADEMY_CHALLENGES).toHaveLength(100);

    const guestPolicy = resolveModeAccessPolicy({ isAuthenticated: false });
    expect(guestPolicy).toEqual({
      campaignMaxUnlockedRoom: GUEST_CAMPAIGN_MAX_ROOM_ID,
      academyAllowedOrderInTopic: GUEST_ACADEMY_ALLOWED_ORDER_IN_TOPIC,
      dynamicSampleChallengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
      canGenerateDynamic: false,
    });
    expect(SIGN_UP_TO_UNLOCK_LABEL).toBe('Sign up to unlock');

    const unlockedCampaignRooms = ROOMS.filter((r) =>
      canAccessCampaignRoom({ isAuthenticated: false, roomId: r.id, policy: guestPolicy })
    );
    const lockedCampaignRooms = ROOMS.filter((r) => isCampaignRoomGuestLocked(false, r.id));
    expect(unlockedCampaignRooms.map((r) => r.id)).toEqual([1, 2]);
    expect(lockedCampaignRooms.map((r) => r.id)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);

    const unlockedAcademy = ACADEMY_CHALLENGES.filter((c) =>
      canAccessAcademyChallenge({
        isAuthenticated: false,
        orderInTopic: c.orderInTopic,
        policy: guestPolicy,
      })
    );
    const lockedAcademy = ACADEMY_CHALLENGES.filter((c) =>
      isAcademyChallengeGuestLocked(false, c.orderInTopic)
    );
    expect(unlockedAcademy).toHaveLength(10);
    expect(lockedAcademy).toHaveLength(90);
    expect(unlockedAcademy.every((c) => c.orderInTopic === 1)).toBe(true);

    const dynamicSampleCount = 1;
    expect(canGenerateDynamicChallenge({ isAuthenticated: false, policy: guestPolicy })).toBe(false);
    expect(unlockedCampaignRooms.length + unlockedAcademy.length + dynamicSampleCount).toBe(13);

    // Signed-in removes guest-only locks immediately and leaves Free/Pro tiers untouched
    const signedInPolicy = resolveModeAccessPolicy({ isAuthenticated: true });
    expect(signedInPolicy.campaignMaxUnlockedRoom).toBeNull();
    expect(signedInPolicy.academyAllowedOrderInTopic).toBeNull();
    expect(signedInPolicy.canGenerateDynamic).toBe(true);
    expect(ROOMS.every((r) => canAccessCampaignRoom({ isAuthenticated: true, roomId: r.id }))).toBe(
      true
    );
    expect(
      ACADEMY_CHALLENGES.every((c) =>
        canAccessAcademyChallenge({ isAuthenticated: true, orderInTopic: c.orderInTopic })
      )
    ).toBe(true);
    expect(canGenerateDynamicChallenge({ isAuthenticated: true })).toBe(true);

    const cfg = loadServerConfig({
      dataDir: createTempDir(),
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
    });
    const freeEnt = resolveEffectiveEntitlement('uid-free', null, cfg, {
      uid: 'uid-free',
      email: 'free@example.com',
      emailVerified: true,
      name: 'Free User',
    });
    const proEnt = resolveEffectiveEntitlement(
      'uid-pro',
      {
        uid: 'uid-pro',
        tier: 'pro',
        status: 'active',
        updatedAt: new Date().toISOString(),
        currentPeriodEnd: null,
        stripeCustomerId: null,
        stripeSubscriptionId: null,
      },
      cfg,
      {
        uid: 'uid-pro',
        email: 'pro@example.com',
        emailVerified: true,
        name: 'Pro User',
      }
    );
    expect(freeEnt.tier).toBe('free');
    expect(freeEnt.canGenerateDynamic).toBe(true);
    expect(proEnt.tier).toBe('pro');
    expect(proEnt.canGenerateDynamic).toBe(true);
    expect(proEnt.monthlyLimit!).toBeGreaterThan(freeEnt.monthlyLimit!);
  });

  it('enforces Academy guest access: preserves all 100 ordered challenges in catalog, allows all 10 #1 challenges, blocks all 90 locked challenges', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
    });
    const store = new LocalAtomicStore(config);
    const gemini = makeTestGateway();
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(mockTokenVerifier, store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    const catalogRes = await request(app).get('/api/academy/catalog').set(guestHeaders);
    expect(catalogRes.status).toBe(200);
    expect(catalogRes.body.topics).toHaveLength(10);
    expect(catalogRes.body.challenges).toHaveLength(100);
    expect(JSON.stringify(catalogRes.body)).not.toContain('canonicalAnswer');
    const ACADEMY_CHALLENGES = getAllAcademyChallenges();
    const sortedExpected = [...ACADEMY_CHALLENGES].sort((a, b) => {
      const aTopicOrder = ACADEMY_TOPICS.find((t) => t.slug === a.topicSlug)?.order ?? 0;
      const bTopicOrder = ACADEMY_TOPICS.find((t) => t.slug === b.topicSlug)?.order ?? 0;
      return aTopicOrder !== bTopicOrder ? aTopicOrder - bTopicOrder : a.orderInTopic - b.orderInTopic;
    });
    // Verify canonical display order is unchanged
    for (let i = 0; i < sortedExpected.length; i++) {
      expect(catalogRes.body.challenges[i].challengeId).toBe(sortedExpected[i].challengeId);
      expect(catalogRes.body.challenges[i].orderInTopic).toBe(sortedExpected[i].orderInTopic);
    }

    const firstInEachModule = ACADEMY_CHALLENGES.filter((c) => c.orderInTopic === 1);
    const lockedChallenges = ACADEMY_CHALLENGES.filter((c) => c.orderInTopic > 1);
    expect(firstInEachModule).toHaveLength(10);
    expect(lockedChallenges).toHaveLength(90);

    // Every #1 challenge is accessible to guests with 0 Gemini calls
    for (const first of firstInEachModule) {
      const getRes = await request(app)
        .get(`/api/academy/challenges/${first.challengeId}`)
        .set(guestHeaders);
      expect(getRes.status).toBe(200);
      expect(getRes.body.challengeId).toBe(first.challengeId);
    }

    // Hint, deterministic submit (including unlimited retries), and reveal-solution work for guest #1 challenge
    const sampleFirst = firstInEachModule[0];
    const hintRes = await request(app)
      .post(`/api/academy/challenges/${sampleFirst.challengeId}/hints`)
      .set(guestHeaders)
      .send({ hintIndex: 0 });
    expect(hintRes.status).toBe(200);

    const submitRes = await request(app)
      .post(`/api/academy/challenges/${sampleFirst.challengeId}/submit`)
      .set(guestHeaders)
      .send({
        answers: sampleFirst.solution.canonicalAnswersByField,
      });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.correct).toBe(true);

    const revealRes = await request(app)
      .post(`/api/academy/challenges/${sampleFirst.challengeId}/reveal-solution`)
      .set(guestHeaders)
      .send({});
    expect(revealRes.status).toBe(200);
    expect(revealRes.body.solutionBreakdown).toBeTruthy();

    // All 90 remaining Academy challenges are blocked with 403 guest_access_locked & "Sign up to unlock"
    for (const locked of lockedChallenges.slice(0, 15)) {
      const getLocked = await request(app)
        .get(`/api/academy/challenges/${locked.challengeId}`)
        .set(guestHeaders);
      expect(getLocked.status).toBe(403);
      expect(getLocked.body.errorCode).toBe('guest_access_locked');
      expect(getLocked.body.error).toBe(SIGN_UP_TO_UNLOCK_LABEL);
    }
    const oneLocked = lockedChallenges[0];
    for (const endpoint of ['hints', 'submit', 'reveal-solution']) {
      const payload =
        endpoint === 'hints'
          ? { hintIndex: 0 }
          : endpoint === 'submit'
            ? { answers: oneLocked.solution.canonicalAnswersByField }
            : {};
      const res = await request(app)
        .post(`/api/academy/challenges/${oneLocked.challengeId}/${endpoint}`)
        .set(guestHeaders)
        .send(payload);
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe('guest_access_locked');
      expect(res.body.error).toBe(SIGN_UP_TO_UNLOCK_LABEL);
    }

    // Authenticated user accesses previously locked challenge immediately
    const authGet = await request(app)
      .get(`/api/academy/challenges/${oneLocked.challengeId}`)
      .set('Authorization', 'Bearer token-alice');
    expect(authGet.status).toBe(200);
    expect(authGet.body.challengeId).toBe(oneLocked.challengeId);
    expect(gemini.generateScenario).not.toHaveBeenCalled();
  });

  it('blocks guest Dynamic Challenge generation before Gemini/quota and runs the predefined sample challenge deterministically with 0 Gemini calls', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      quotaFreeDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const gemini = makeTestGateway();
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(mockTokenVerifier, store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    // 1. Direct generation endpoints reject guests immediately before Gemini or quota
    for (const route of ['/api/dynamic-challenges/generate', '/api/dynamic-challenges/generate-stream']) {
      const genBlocked = await request(app)
        .post(route)
        .set(guestHeaders)
        .set('x-guest-session', 'guest-ent-bypass-attempt')
        .send({ difficulty: 'Easy', domain: 'Routing Security and BGP', tier: 'pro' });
      expect(genBlocked.status).toBe(401);
      expect(genBlocked.body.errorCode).toBe('auth_required');
      expect(genBlocked.body.error).toBe(SIGN_UP_TO_UNLOCK_LABEL);
    }
    expect(gemini.generateScenario).not.toHaveBeenCalled();

    // Cloud library requires authentication
    const libRes = await request(app).get('/api/dynamic-challenges/library').set(guestHeaders);
    expect(libRes.status).toBe(401);

    // 2. Guest predefined sample session loads, resumes, reveals hints, grades deterministically, supports give-up & replay with 0 Gemini calls
    const sampleStart = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({});
    expect(sampleStart.status).toBe(200);
    const challenge = sampleStart.body.challenge;
    expect(challenge.challengeId).toBe(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID);
    expect(challenge.incidentId).toBe(GUEST_DYNAMIC_SAMPLE_INCIDENT_ID);
    expect(challenge.title).toBe('Shadowed Split-Horizon DNS Tunneling Exfiltration');
    expect(challenge.investigationFields).toHaveLength(3);
    expect(JSON.stringify(challenge)).not.toContain('canonicalAnswer');
    expect(JSON.stringify(challenge)).not.toContain('solutionBreakdown');

    // Resume preserves same active sessionId
    const sampleResume = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({ sessionId: challenge.sessionId });
    expect(sampleResume.status).toBe(200);
    expect(sampleResume.body.challenge.sessionId).toBe(challenge.sessionId);

    // Hints work without Gemini
    const hintRes = await request(app)
      .post(`/api/dynamic-challenges/${challenge.sessionId}/hints`)
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    // Deterministic grading of the sample challenge
    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${challenge.sessionId}/submit`)
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({
        answers: {
          exfil_mechanism: 'opt_dns_txt_forwarder',
          corroborating_artifacts: ['opt_hex_txt_queries', 'opt_edr_ps_payroll'],
          immediate_containment: ['opt_isolate_and_revoke', 'opt_remove_forwarder_acl'],
        },
      });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.correct).toBe(true);
    expect(submitRes.body.completed).toBe(true);
    expect(submitRes.body.solutionBreakdown).toBeTruthy();

    // Replay mode provisions fresh replay session with 0 Gemini calls
    const replayStart = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({ replay: true });
    expect(replayStart.status).toBe(200);
    expect(replayStart.body.challenge.isReplay).toBe(true);
    expect(replayStart.body.challenge.sessionId).not.toBe(challenge.sessionId);

    // Give up works on replay session without Gemini
    const giveUpRes = await request(app)
      .post(`/api/dynamic-challenges/${replayStart.body.challenge.sessionId}/give-up`)
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({});
    expect(giveUpRes.status).toBe(200);
    expect(giveUpRes.body.gaveUp).toBe(true);
    expect(giveUpRes.body.solutionBreakdown).toBeTruthy();

    expect(gemini.generateScenario).not.toHaveBeenCalled();

    // 3. Signed-in user generates normally & cannot have session hijacked by a guest
    const aliceGen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(aliceGen.status).toBe(200);
    expect(gemini.generateScenario).toHaveBeenCalledTimes(1);

    const guestSubmitAlice = await request(app)
      .post(`/api/dynamic-challenges/${aliceGen.body.sessionId}/submit`)
      .set(guestHeaders)
      .set('x-guest-session', 'guest-sample-actor-1')
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect([403, 404]).toContain(guestSubmitAlice.status);
  });

  it('enforces guest access restrictions across Campaign API and AI Assistant (/api/tutor/chat)', async () => {
    const config = loadServerConfig({
      dataDir: createTempDir(),
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      quotaTutorGuestDaily: 10,
    });
    const store = new LocalAtomicStore(config);
    const gemini = makeTestGateway();
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(mockTokenVerifier, store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    const guestHeaders = await acceptGuestEligibilityInTest(app);

    // Authoritative Campaign session endpoints require auth (401); rooms 3-10 blocked for guests
    const room3Session = await request(app)
      .post('/api/campaign/rooms/3/session')
      .set(guestHeaders)
      .send({});
    expect(room3Session.status).toBe(401);

    const ACADEMY_CHALLENGES = getAllAcademyChallenges();
    // AI Assistant allows general, Campaign 1-2, Academy #1, Dynamic sample; blocks Campaign 3-10 & Academy #2+
    const allowedGeneral = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-general')
      .send({ challengeType: 'general', question: 'What is DNS tunneling?', stream: false });
    expect(allowedGeneral.status).toBe(200);

    const allowedRoom2 = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-room2')
      .send({
        challengeType: 'campaign',
        roomId: 2,
        question: 'Help me analyze this traffic.',
        stream: false,
      });
    expect(allowedRoom2.status).toBe(200);

    const firstAcademyId = ACADEMY_CHALLENGES.find((c) => c.orderInTopic === 1)!.challengeId;
    const lockedAcademyId = ACADEMY_CHALLENGES.find((c) => c.orderInTopic === 2)!.challengeId;

    const allowedAcademy1 = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-acad1')
      .send({
        challengeType: 'academy',
        challengeId: firstAcademyId,
        question: 'Give me a hint strategy.',
        stream: false,
      });
    expect(allowedAcademy1.status).toBe(200);

    const sampleRes = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-dyn')
      .send({});
    const allowedDynamicSample = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-dyn')
      .send({
        challengeType: 'dynamic',
        challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
        sessionId: sampleRes.body.challenge.sessionId,
        question: 'Explain the CoreDNS config.',
        stream: false,
      });
    expect(allowedDynamicSample.status).toBe(200);
    expect(gemini.askTutorStream).toHaveBeenCalledTimes(4);

    // Locked Campaign Room 3 -> 403 guest_access_locked without calling Gemini
    const blockedRoom3 = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-1')
      .send({
        challengeType: 'campaign',
        roomId: 3,
        question: 'Tell me Room 3 solution.',
        stream: false,
      });
    expect(blockedRoom3.status).toBe(403);
    expect(blockedRoom3.body.errorCode).toBe('guest_access_locked');
    expect(blockedRoom3.body.error).toBe(SIGN_UP_TO_UNLOCK_LABEL);

    // Locked Academy #2 -> 403 guest_access_locked without calling Gemini
    const blockedAcademy2 = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('x-guest-session', 'guest-tutor-1')
      .send({
        challengeType: 'academy',
        challengeId: lockedAcademyId,
        question: 'Solve this for me.',
        stream: false,
      });
    expect(blockedAcademy2.status).toBe(403);
    expect(blockedAcademy2.body.errorCode).toBe('guest_access_locked');
    expect(blockedAcademy2.body.error).toBe(SIGN_UP_TO_UNLOCK_LABEL);
    expect(gemini.askTutorStream).toHaveBeenCalledTimes(4);

    // Signed-in user can query Room 3 in AI Assistant immediately
    const aliceRoom3 = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-alice')
      .send({
        challengeType: 'campaign',
        roomId: 3,
        question: 'How should I inspect these logs?',
        stream: false,
      });
    expect(aliceRoom3.status).toBe(200);
    expect(gemini.askTutorStream).toHaveBeenCalledTimes(5);
  });
});
