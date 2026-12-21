import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import {
  buildTutorUserParts,
  type GeminiGateway,
  type TutorQuestionParams,
} from '../server/gemini';
import { signEligibilityToken } from '../server/eligibility';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { redactSensitiveUserContent } from '../server/sensitiveRedaction';
import { LocalAtomicStore } from '../server/store';
import {
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_POLICY_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
} from '../shared/eligibility';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

function makeAuthVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-alice') {
      return {
        uid: 'uid-alice',
        email: 'alice@example.com',
        emailVerified: true,
        name: 'Alice',
      };
    }
    if (token === 'token-bob') {
      return {
        uid: 'uid-bob',
        email: 'bob@example.com',
        emailVerified: true,
        name: 'Bob',
      };
    }
    if (token === 'token-admin') {
      return {
        uid: 'uid-admin',
        email: '1991luzhang@gmail.com',
        emailVerified: true,
        name: 'Admin',
      };
    }
    throw new Error('Invalid token');
  };
}

function makeCapturingGateway(capturedTutorParams: TutorQuestionParams[]): GeminiGateway {
  return {
    async generateScenario({ difficulty, domain }) {
      return {
        title: `Phase1 Minimization Scenario (${difficulty})`,
        domain: domain || 'Network Security',
        briefing: 'Investigate suspicious outbound DNS beacons on fw-edge-01.',
        objective: 'Identify the misconfigured firewall rule.',
        evidence: [
          {
            id: 'ev-1',
            label: 'Firewall Policy',
            category: 'Config',
            formatHint: 'config' as const,
            content: 'permit udp 10.10.0.0/24 any eq 53',
          },
        ],
        hints: ['Check rule order', 'Hidden hint 2', 'Hidden hint 3'] as [string, string, string],
        expectedAnswer: 'SECRET_EXPECTED_ANSWER_NEVER_TRANSMIT',
        evaluationCriteria: ['SECRET_EVAL_CRITERION_NEVER_TRANSMIT'],
        explanation: 'Rule allows unrestricted DNS egress.',
        stepByStepExplanation: ['Inspect egress ACL.'],
        defensiveRecommendations: ['Restrict DNS egress to internal resolver.'],
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
        tokensUsed: 100,
      };
    },
    async askTutorStream(params, onDelta) {
      capturedTutorParams.push(params);
      const reply = 'Here is a helpful analysis of the visible configuration.';
      onDelta?.(reply);
      return {
        reply,
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 50,
        promptTokens: 35,
        candidateTokens: 15,
      };
    },
  };
}

describe('Phase 1 Pre-Beta Privacy & Compliance Backend Enforcement', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function setupBackend(capturedTutorParams: TutorQuestionParams[] = []) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase1-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      scenarioSealSecret: 'phase1-test-seal-secret-do-not-use-in-prod',
      quotaFreeDaily: 10,
      quotaTutorFreeDaily: 30,
      quotaTutorGuestDaily: 30,
      adminEmails: ['1991luzhang@gmail.com'],
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger(true);
    const { app } = await createApp({
      config,
      store,
      gemini: makeCapturingGateway(capturedTutorParams),
      tokenVerifier: makeAuthVerifier(),
      feedbackMailer: {
        providerName: 'custom',
        isConfigured: () => true,
        send: async () => ({
          accepted: true as const,
          delivered: true,
          provider: 'custom' as const,
          messageId: 'phase1-support-msg-1',
        }),
      },
      logger,
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    return { app, config, store, dataDir, logger };
  }

  it('blocks unconfirmed guests and unconfirmed authenticated users on direct API requests while allowing health, eligibility, and support endpoints', async () => {
    const { app } = await setupBackend();

    // Public endpoints work pre-confirmation
    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);

    const guestStatus = await request(app).get('/api/eligibility/status');
    expect(guestStatus.status).toBe(200);
    expect(guestStatus.body.eligible).toBe(false);
    expect(guestStatus.body.scope).toBe('guest');
    expect(guestStatus.body.requiredPolicyVersion).toBe(ELIGIBILITY_POLICY_VERSION);

    const userStatus = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-alice');
    expect(userStatus.status).toBe(200);
    expect(userStatus.body.eligible).toBe(false);
    expect(userStatus.body.scope).toBe('user');

    const feedbackStatus = await request(app).get('/api/feedback/status');
    expect(feedbackStatus.status).toBe(200);

    const supportRes = await request(app).post('/api/feedback').send({
      kind: 'feature',
      title: 'Eligibility support inquiry',
      description: 'Contacting support before confirming eligibility must be allowed without blocking.',
      usefulness: 'Allows users to reach support before confirming age eligibility.',
      formElapsedMs: 3600,
    });
    expect(supportRes.status).toBe(200);
    expect(supportRes.body.ok).toBe(true);

    // Direct API bypass attempts by unconfirmed guest -> 403 eligibility_required
    const unconfirmedGuestChecks = await Promise.all([
      request(app).get('/api/academy/catalog'),
      request(app).get('/api/leaderboard'),
      request(app).get('/api/account/entitlements'),
      request(app).post('/api/dynamic-challenges/guest-sample/session').send({}),
      request(app).post('/api/dynamic-challenges/generate').send({ difficulty: 'Easy' }),
      request(app).post('/api/campaign/guest/rooms/1/verify').send({ solution: {} }),
      request(app)
        .post('/api/tutor/chat')
        .send({ challengeType: 'general', question: 'Hello', history: [], stream: false }),
    ]);
    for (const res of unconfirmedGuestChecks) {
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    }

    // Direct API bypass attempts by unconfirmed authenticated user -> 403 eligibility_required
    const unconfirmedUserChecks = await Promise.all([
      request(app).get('/api/account/progress').set('Authorization', 'Bearer token-alice'),
      request(app).get('/api/academy/catalog').set('Authorization', 'Bearer token-alice'),
      request(app).get('/api/leaderboard').set('Authorization', 'Bearer token-alice'),
      request(app)
        .post('/api/campaign/rooms/1/session')
        .set('Authorization', 'Bearer token-alice')
        .send({}),
      request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy' }),
      request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .send({ challengeType: 'general', question: 'Hello', history: [], stream: false }),
    ]);
    for (const res of unconfirmedUserChecks) {
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    }
  });

  it('rejects tampered, expired, and cross-scope eligibility tokens, and persists minimal confirmation metadata without altering existing progress', async () => {
    const { app, config, store, dataDir } = await setupBackend();

    // Seed pre-existing Campaign progress for Alice before she confirms 18+ eligibility
    await store.updateCallsignAndPublish('uid-alice', 'AliceDefender');
    await store.markIntelRead('uid-alice', 'intel-01');

    // 1. Confirm guest eligibility -> guest token must NOT unlock authenticated user Alice
    const guestConfirm = await request(app)
      .post('/api/eligibility/confirm')
      .send({ confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION });
    expect(guestConfirm.status).toBe(200);
    expect(guestConfirm.body.eligible).toBe(true);
    expect(guestConfirm.body.scope).toBe('guest');
    const guestToken = guestConfirm.body.token as string;
    expect(guestToken.startsWith('bre1.')).toBe(true);

    // Guest token works for guest requests
    const guestAcademy = await request(app)
      .get('/api/academy/catalog')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(guestAcademy.status).toBe(200);

    // Guest token MUST NOT grant eligibility to signed-in user Alice
    const guestTokenAsAlice = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-alice')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(guestTokenAsAlice.status).toBe(403);
    expect(guestTokenAsAlice.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Tampered token rejected
    const tamperedToken = `${guestToken.slice(0, -4)}AAAA`;
    const tamperedRes = await request(app)
      .get('/api/academy/catalog')
      .set(ELIGIBILITY_TOKEN_HEADER, tamperedToken);
    expect(tamperedRes.status).toBe(403);
    expect(tamperedRes.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Expired token rejected
    const expiredToken = signEligibilityToken(config, {
      subType: 'guest',
      confirmedAt: new Date(Date.now() - 10_000).toISOString(),
      policyVersion: ELIGIBILITY_POLICY_VERSION,
      nowMs: Date.now() - 200 * 24 * 60 * 60 * 1000,
    });
    const expiredRes = await request(app)
      .get('/api/academy/catalog')
      .set(ELIGIBILITY_TOKEN_HEADER, expiredToken);
    expect(expiredRes.status).toBe(403);

    // Confirming with confirmed !== true rejected with 400
    const badConfirm = await request(app)
      .post('/api/eligibility/confirm')
      .set('Authorization', 'Bearer token-alice')
      .send({ confirmed: false });
    expect(badConfirm.status).toBe(400);

    // 2. Alice confirms eligibility -> persisted cleanly with ONLY minimal fields
    const aliceConfirm = await request(app)
      .post('/api/eligibility/confirm')
      .set('Authorization', 'Bearer token-alice')
      .send({
        confirmed: true,
        policyVersion: ELIGIBILITY_POLICY_VERSION,
        dateOfBirth: '1990-01-01', // Extra PII must be ignored and never persisted
      });
    expect(aliceConfirm.status).toBe(200);
    expect(aliceConfirm.body.eligible).toBe(true);
    expect(aliceConfirm.body.scope).toBe('user');
    const aliceToken = aliceConfirm.body.token as string;

    const storedRecord = await store.getUserEligibility('uid-alice');
    expect(storedRecord).toBeTruthy();
    expect(Object.keys(storedRecord!).sort()).toEqual([
      'confirmed',
      'confirmedAt',
      'policyVersion',
      'uid',
      'updatedAt',
    ]);
    expect(storedRecord?.confirmed).toBe(true);
    expect(storedRecord?.policyVersion).toBe(ELIGIBILITY_POLICY_VERSION);

    // Verify raw file on disk contains no DOB
    const eligibilityFileRaw = fs.readFileSync(
      path.join(dataDir, 'user-eligibility.json'),
      'utf-8'
    );
    expect(eligibilityFileRaw).not.toContain('1990-01-01');
    expect(eligibilityFileRaw).not.toContain('dateOfBirth');

    // Alice's token MUST NOT unlock Bob
    const aliceTokenAsBob = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-bob')
      .set(ELIGIBILITY_TOKEN_HEADER, aliceToken);
    expect(aliceTokenAsBob.status).toBe(403);
    expect(aliceTokenAsBob.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Returning user Alice is recognized server-side even WITHOUT sending X-Eligibility-Token
    const aliceReturnStatus = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-alice');
    expect(aliceReturnStatus.status).toBe(200);
    expect(aliceReturnStatus.body.eligible).toBe(true);

    // Alice's pre-existing account progress is 100% intact after eligibility confirmation
    const aliceProgress = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-alice');
    expect(aliceProgress.status).toBe(200);
    expect(aliceProgress.body.progress.callsign).toBe('AliceDefender');
    expect(aliceProgress.body.progress.readIntelIds).toContain('intel-01');
  });

  it('enforces strict Gemini data minimization, opt-in notes/drafts, 10-turn history cap, sensitive redaction, and safe logging across all modes', async () => {
    const capturedParams: TutorQuestionParams[] = [];
    const { app, logger } = await setupBackend(capturedParams);
    const logSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);

    try {
      const confirmRes = await request(app)
        .post('/api/eligibility/confirm')
        .set('Authorization', 'Bearer token-alice')
        .send({ confirmed: true, policyVersion: ELIGIBILITY_POLICY_VERSION });
      expect(confirmRes.status).toBe(200);
      const token = confirmRes.body.token as string;

      // Generate a dynamic session for dynamic-mode test
      const genRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .set(ELIGIBILITY_TOKEN_HEADER, token)
        .send({ difficulty: 'Easy', forceFresh: true });
      expect(genRes.status).toBe(200);
      const sessionId = genRes.body.sessionId as string;

      // Build 14 history messages to verify backend caps to last 10 turns
      const longHistory = Array.from({ length: 14 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        text:
          i === 12
            ? 'Earlier I pasted my key sk-proj-secret1234567890abcdef and alice.personal@corp.example'
            : `Turn ${i + 1}`,
      }));

      // 1. Default Dynamic request WITH notes & answerDraft in raw body but WITHOUT includeNotes/includeAnswerDraft -> MUST NOT transmit notes/drafts or hidden keys
      const defaultDynRes = await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .set(ELIGIBILITY_TOKEN_HEADER, token)
        .send({
          challengeType: 'dynamic',
          sessionId,
          question:
            'Explain this rule. My key is AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567 and password=SuperSecretPass99! contact me at jane.doe@privatecorp.com',
          history: longHistory,
          clientProgress: {
            notes: 'PRIVATE_NOTES_MUST_NOT_LEAVE_BY_DEFAULT',
            answerDraft: 'PRIVATE_DRAFT_MUST_NOT_LEAVE_BY_DEFAULT',
          },
          stream: false,
        });
      expect(defaultDynRes.status).toBe(200);
      const call0 = capturedParams[0];
      expect(call0.playerNotes).toBeUndefined();
      expect(call0.playerAnswerDraft).toBeUndefined();
      expect(call0.privateExpectedAnswer).toBeUndefined();
      expect(call0.privateEvaluationCriteria).toBeUndefined();
      expect(call0.history).toHaveLength(10);

      // Verify sensitive data was redacted in question & history
      expect(call0.question).not.toContain('AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567');
      expect(call0.question).not.toContain('SuperSecretPass99!');
      expect(call0.question).not.toContain('jane.doe@privatecorp.com');
      const serializedParts0 = JSON.stringify(buildTutorUserParts(call0));
      expect(serializedParts0).not.toContain('PRIVATE_NOTES_MUST_NOT_LEAVE_BY_DEFAULT');
      expect(serializedParts0).not.toContain('PRIVATE_DRAFT_MUST_NOT_LEAVE_BY_DEFAULT');
      expect(serializedParts0).not.toContain('SECRET_EXPECTED_ANSWER_NEVER_TRANSMIT');
      expect(serializedParts0).not.toContain('SECRET_EVAL_CRITERION_NEVER_TRANSMIT');
      expect(serializedParts0).not.toContain('sk-proj-secret1234567890abcdef');
      expect(serializedParts0).not.toContain('alice.personal@corp.example');

      // 2. Opt-in ONLY includeNotes: true (still excludes answerDraft, and redacts secrets in notes!)
      const notesOnlyRes = await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .set(ELIGIBILITY_TOKEN_HEADER, token)
        .send({
          challengeType: 'campaign',
          roomId: 1,
          question: 'Check my notes.',
          history: [],
          includeNotes: true,
          includeAnswerDraft: false,
          clientProgress: {
            notes: 'Suspected phishing domain; token ghp_1234567890abcdef1234567890abcdef1234',
            answerDraft: 'DRAFT_STILL_EXCLUDED',
          },
          stream: false,
        });
      expect(notesOnlyRes.status).toBe(200);
      const call1 = capturedParams[1];
      expect(call1.playerNotes).toContain('Suspected phishing domain');
      expect(call1.playerNotes).not.toContain('ghp_1234567890abcdef1234567890abcdef1234');
      expect(call1.playerAnswerDraft).toBeUndefined();

      // 3. Opt-in ONLY includeAnswerDraft: true on Academy mode (still excludes notes, redacts secrets in draft)
      const draftOnlyRes = await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .set(ELIGIBILITY_TOKEN_HEADER, token)
        .send({
          challengeType: 'academy',
          challengeId: 'aaa-01',
          question: 'Review my draft.',
          history: [],
          includeNotes: false,
          includeAnswerDraft: true,
          clientProgress: {
            notes: 'NOTES_STILL_EXCLUDED',
            answerDraft: 'Root cause draft with AWS key AKIAIOSFODNN7EXAMPLE',
          },
          stream: false,
        });
      expect(draftOnlyRes.status).toBe(200);
      const call2 = capturedParams[2];
      expect(call2.playerNotes).toBeUndefined();
      expect(call2.playerAnswerDraft).toContain('Root cause draft');
      expect(call2.playerAnswerDraft).not.toContain('AKIAIOSFODNN7EXAMPLE');

      // 4. General mode ignores notes/drafts even if flags are set
      const generalRes = await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .set(ELIGIBILITY_TOKEN_HEADER, token)
        .send({
          challengeType: 'general',
          question: 'Explain TLS 1.3 handshake.',
          history: [],
          includeNotes: true,
          includeAnswerDraft: true,
          clientProgress: {
            notes: 'SHOULD_NOT_APPEAR_IN_GENERAL',
            answerDraft: 'SHOULD_NOT_APPEAR_IN_GENERAL',
          },
          stream: false,
        });
      expect(generalRes.status).toBe(200);
      const call3 = capturedParams[3];
      expect(call3.playerNotes).toBeUndefined();
      expect(call3.playerAnswerDraft).toBeUndefined();

      // 5. Verify sensitive redaction utility handles PEM keys, Bearer tokens, JWTs, and credentials
      const redactionResult = redactSensitiveUserContent(
        [
          'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
          '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7\n-----END PRIVATE KEY-----',
          'db_url=postgres://admin:TopSecretDbPass@db.internal:5432/prod',
          'email=security.officer@company.org',
        ].join('\n')
      );
      expect(redactionResult.redactionCount).toBeGreaterThanOrEqual(4);
      expect(redactionResult.redacted).toContain('[REDACTED');
      expect(redactionResult.redacted).not.toContain('eyJhbGciOiJIUzI1Ni');
      expect(redactionResult.redacted).not.toContain('MIIEvQIBADANBgkqhkiG9w0');
      expect(redactionResult.redacted).not.toContain('TopSecretDbPass');
      expect(redactionResult.redacted).not.toContain('security.officer@company.org');

      // 6. Verify logger redacts sensitive request fields and never records user prompts/notes/drafts/tokens
      logger.info('phase1_log_safety_check', {
        question: 'My private prompt text',
        notes: 'My private note text',
        answerDraft: 'My private draft text',
        eligibilityToken: token,
        token: 'bre1.secretpayload.secretsig',
      });
      const loggedOutput = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
      expect(loggedOutput).not.toContain('My private prompt text');
      expect(loggedOutput).not.toContain('My private note text');
      expect(loggedOutput).not.toContain('My private draft text');
      expect(loggedOutput).not.toContain(token);
      expect(loggedOutput).not.toContain('AIzaSyAbCdEfGhIjKlMnOpQrStUvWxYz1234567');
    } finally {
      logSpy.mockRestore();
    }
  });
});
