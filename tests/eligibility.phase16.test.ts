import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import {
  mintGuestEligibilityToken,
  verifyGuestEligibilityToken,
} from '../server/eligibility';
import type { GeminiGateway } from '../server/gemini';
import { LocalAtomicStore } from '../server/store';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
} from '../shared/eligibility';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase16-test-'));
}

function makeFakeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-user-a') {
      return {
        uid: 'phase16-user-a',
        email: 'usera@breachroom.test',
        emailVerified: true,
        name: 'Operator Alpha',
      };
    }
    if (token === 'token-user-b') {
      return {
        uid: 'phase16-user-b',
        email: 'userb@breachroom.test',
        emailVerified: true,
        name: 'Operator Beta',
      };
    }
    throw new Error('Invalid Firebase ID token');
  };
}

function makeFakeGemini(): GeminiGateway {
  return {
    async generateScenario({ domain }) {
      return {
        title: 'Phase 1.6 Dynamic Containment Test',
        domain: domain || 'Network Defense',
        briefing: 'Telemetry indicates suspicious outbound C2 traffic from an internal subnet.',
        objective: 'Identify the compromised host and select containment steps.',
        evidence: [
          {
            id: 'ev-1',
            label: 'Firewall Log',
            category: 'Log',
            content: 'SRC=10.10.20.44 DST=198.51.100.99 DPT=443 ACTION=ALLOW',
          },
        ],
        hints: ['Check internal host.', 'Inspect destination IP.', 'Isolate host.'],
        expectedAnswer: 'Isolate 10.10.20.44 and block 198.51.100.99',
        evaluationCriteria: ['Identify compromised host', 'Specify containment'],
        explanation: 'Host 10.10.20.44 communicated with external C2.',
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
        tokensUsed: 150,
      };
    },
    async askTutorStream(_params, onDelta) {
      onDelta?.('Review the source IP in the firewall artifact.');
      return {
        reply: 'Review the source IP in the firewall artifact.',
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 25,
        promptTokens: 15,
        candidateTokens: 10,
      };
    },
  };
}

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function buildTestConfig(dataDir: string) {
  return loadServerConfig({
    dataDir,
    nodeEnv: 'test',
    scenarioSealSecret: 'phase16-unrelated-scenario-seal-secret-9999',
    eligibilityTokenSecret: 'phase16-test-eligibility-secret-0123456789abcdef',
    eligibilityTokenPreviousSecrets: ['phase16-previous-eligibility-secret-0123456789'],
    geminiApiKey: 'test-gemini-key',
    firebaseProjectId: '',
    poolAutoReplenishEnabled: false,
  });
}

describe('Phase 1.6 — Persistent Acceptance & Server-Side Eligibility Enforcement', () => {
  it('mints and verifies guest HMAC eligibility tokens with expiry, tampering, version mismatch, rotation, and prod secret checks', () => {
    const nowMs = 1_800_000_000_000;
    const config = buildTestConfig(os.tmpdir());

    const minted = mintGuestEligibilityToken({
      config,
      ttlMs: 120_000,
      nowMs,
    });
    expect(minted.token.startsWith('bre1.')).toBe(true);
    expect(minted.token.split('.')).toHaveLength(3);

    const valid = verifyGuestEligibilityToken(minted.token, {
      config,
      nowMs: nowMs + 30_000,
    });
    expect(valid.valid).toBe(true);
    expect(valid.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(valid.privacyVersion).toBe(CURRENT_PRIVACY_VERSION);

    // Expired token rejected
    const expired = verifyGuestEligibilityToken(minted.token, {
      config,
      nowMs: nowMs + 120_001,
    });
    expect(expired.valid).toBe(false);

    // Tampered payload rejected
    const parts = minted.token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        v: 1,
        scope: 'guest',
        tv: CURRENT_TERMS_VERSION,
        pv: CURRENT_PRIVACY_VERSION,
        minAge: MINIMUM_AGE_REQUIREMENT,
        iat: nowMs,
        exp: nowMs + 999_999,
        jti: 'tampered',
      }),
      'utf8'
    ).toString('base64url');
    expect(
      verifyGuestEligibilityToken(`bre1.${tamperedPayload}.${parts[2]}`, { config, nowMs })
        .valid
    ).toBe(false);

    // Tampered signature, wrong prefix, malformed, oversized (>1024 chars)
    expect(
      verifyGuestEligibilityToken(`${parts[0]}.${parts[1]}.invalidSig`, { config, nowMs }).valid
    ).toBe(false);
    expect(
      verifyGuestEligibilityToken(`bre2.${parts[1]}.${parts[2]}`, { config, nowMs }).valid
    ).toBe(false);
    expect(verifyGuestEligibilityToken('not-a-token', { config, nowMs }).valid).toBe(false);
    expect(
      verifyGuestEligibilityToken(`bre1.${'a'.repeat(1030)}.sig`, { config, nowMs }).valid
    ).toBe(false);

    // Version mismatch rejected
    expect(
      verifyGuestEligibilityToken(minted.token, {
        config,
        requiredTermsVersion: '2027-01-01-v2',
        nowMs,
      }).valid
    ).toBe(false);

    // Key rotation: token signed with previous secret validates when rotated into eligibilityTokenPreviousSecrets
    const oldMinted = mintGuestEligibilityToken({
      config: {
        ...config,
        eligibilityTokenSecret: 'phase16-previous-eligibility-secret-0123456789',
      },
      nowMs,
    });
    expect(verifyGuestEligibilityToken(oldMinted.token, { config, nowMs }).valid).toBe(true);

    // Secret separation: tokens signed with SCENARIO_SEAL_SECRET or GEMINI_API_KEY are rejected
    const wrongSecretMinted = mintGuestEligibilityToken({
      config: {
        ...config,
        eligibilityTokenSecret: config.scenarioSealSecret,
      },
      nowMs,
    });
    expect(verifyGuestEligibilityToken(wrongSecretMinted.token, { config, nowMs }).valid).toBe(
      false
    );
    const geminiSecretMinted = mintGuestEligibilityToken({
      config: {
        ...config,
        eligibilityTokenSecret: config.geminiApiKey,
      },
      nowMs,
    });
    expect(verifyGuestEligibilityToken(geminiSecretMinted.token, { config, nowMs }).valid).toBe(
      false
    );

    // Production without ELIGIBILITY_TOKEN_SECRET throws loudly even if SCENARIO_SEAL_SECRET is set
    expect(() =>
      mintGuestEligibilityToken({
        config: { eligibilityTokenSecret: '', isProduction: true },
        nowMs,
      })
    ).toThrow(/ELIGIBILITY_TOKEN_SECRET/i);
  });

  it('handles /api/eligibility/status and /api/eligibility/accept validation, guest tokens, and open vs gated guest routes', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const config = buildTestConfig(dir);
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGemini(),
      tokenVerifier: makeFakeVerifier(),
      enableFrontendMiddleware: false,
    });

    // Initial guest status is ineligible with Cache-Control: no-store
    const initialStatus = await request(app).get('/api/eligibility/status');
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.headers['cache-control']).toBe('no-store');
    expect(initialStatus.body).toMatchObject({
      eligible: false,
      scope: 'guest',
      requiredTermsVersion: CURRENT_TERMS_VERSION,
      requiredPrivacyVersion: CURRENT_PRIVACY_VERSION,
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      acceptedTermsVersion: null,
      acceptedPrivacyVersion: null,
      acceptedAt: null,
    });

    // Incomplete confirmation returns 400
    const missingAge = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: false,
      termsAccepted: true,
    });
    expect(missingAge.status).toBe(400);
    expect(missingAge.body.errorCode).toBe('eligibility_confirmation_incomplete');

    const missingTerms = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: false,
    });
    expect(missingTerms.status).toBe(400);
    expect(missingTerms.body.errorCode).toBe('eligibility_confirmation_incomplete');

    // Outdated policy version returns 409
    const staleVersion = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: '2025-01-01-v0',
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(staleVersion.status).toBe(409);
    expect(staleVersion.body.errorCode).toBe('eligibility_version_mismatch');

    // Open public routes remain accessible prior to eligibility acceptance
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/feedback/status')).status).toBe(200);
    expect((await request(app).get('/api/leaderboard')).status).toBe(200);
    expect((await request(app).get('/api/account/entitlements')).status).toBe(200);
    expect((await request(app).get('/api/academy/catalog')).status).toBe(200);

    // Gated guest endpoints fail with 403 eligibility_required when token is absent or tampered
    const gatedWithoutToken = [
      await request(app).get('/api/academy/challenges/net-01'),
      await request(app)
        .post('/api/tutor/chat')
        .send({ challengeType: 'general', question: 'What is ARP?', stream: false }),
      await request(app).post('/api/dynamic-challenges/guest-sample/session').send({}),
      await request(app).post('/api/dynamic-challenges/not-a-uuid/hints').send({}),
      await request(app).post('/api/dynamic-challenges/not-a-uuid/replay').send({}),
      await request(app).post('/api/campaign/guest/rooms/1/verify').send({ answer: {} }),
    ];
    for (const res of gatedWithoutToken) {
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    }

    const tamperedTutor = await request(app)
      .post('/api/tutor/chat')
      .set(ELIGIBILITY_TOKEN_HEADER, 'bre1.tampered.sig')
      .send({ challengeType: 'general', question: 'What is DNS?', stream: false });
    expect(tamperedTutor.status).toBe(403);
    expect(tamperedTutor.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Accept eligibility as guest -> mints signed token
    const acceptRes = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.headers['cache-control']).toBe('no-store');
    expect(acceptRes.body.eligible).toBe(true);
    expect(acceptRes.body.scope).toBe('guest');
    expect(typeof acceptRes.body.guestToken).toBe('string');
    const guestToken = String(acceptRes.body.guestToken);

    // Status with guest token now reports eligible
    const acceptedStatus = await request(app)
      .get('/api/eligibility/status')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(acceptedStatus.status).toBe(200);
    expect(acceptedStatus.body).toMatchObject({
      eligible: true,
      scope: 'guest',
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
    });

    // Previously blocked guest routes now pass eligibility middleware
    const catalogRes = await request(app).get('/api/academy/catalog');
    expect(catalogRes.status).toBe(200);
    const firstChallengeId = catalogRes.body?.challenges?.[0]?.challengeId;
    expect(typeof firstChallengeId).toBe('string');

    const academyChallenge = await request(app)
      .get(`/api/academy/challenges/${firstChallengeId}`)
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(academyChallenge.status).toBe(200);

    const tutorRes = await request(app)
      .post('/api/tutor/chat')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken)
      .send({ challengeType: 'general', question: 'What is ARP?', stream: false });
    expect(tutorRes.status).toBe(200);
  });

  it('enforces 401 before 403 eligibility_required on auth-required routes and blocks unaccepted authenticated accounts with 403', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const config = buildTestConfig(dir);
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGemini(),
      tokenVerifier: makeFakeVerifier(),
      enableFrontendMiddleware: false,
    });

    // 1. Unauthenticated callers on auth-required routes MUST get 401 (never 403 eligibility_required)
    const authRequiredRoutes = [
      await request(app).post('/api/dynamic-challenges/generate').send({ difficulty: 'Easy' }),
      await request(app).post('/api/dynamic-challenges/generate-stream').send({ difficulty: 'Easy' }),
      await request(app).get('/api/dynamic-challenges/library'),
      await request(app).post('/api/campaign/rooms/1/session').send({}),
      await request(app).post('/api/campaign/rooms/1/complete').send({}),
      await request(app).put('/api/campaign/rooms/1/draft').send({ puzzleState: {} }),
      await request(app).get('/api/account/progress'),
      await request(app).post('/api/account/migrate-progress').send({ completedRooms: {} }),
      await request(app)
        .patch('/api/dynamic-challenges/library/00000000-0000-4000-8000-000000000001/favorite')
        .send({ favorite: true }),
    ];
    for (const res of authRequiredRoutes) {
      expect(res.status).toBe(401);
      expect(res.body.errorCode).not.toBe(ELIGIBILITY_ERROR_CODE);
    }

    // 2. Authenticated user WITHOUT legal acceptance gets 403 eligibility_required (even if sending a guest token!)
    const guestAccept = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
    });
    const guestToken = String(guestAccept.body.guestToken);

    const userStatusBefore = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-user-a')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(userStatusBefore.status).toBe(200);
    expect(userStatusBefore.body.eligible).toBe(false);
    expect(userStatusBefore.body.scope).toBe('user');

    const blockedGenerate = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-user-a')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken)
      .send({ difficulty: 'Easy' });
    expect(blockedGenerate.status).toBe(403);
    expect(blockedGenerate.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedGenerateStream = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
      .set('Authorization', 'Bearer token-user-a')
      .send({ difficulty: 'Easy' });
    expect(blockedGenerateStream.status).toBe(403);
    expect(blockedGenerateStream.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedLibrary = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-user-a');
    expect(blockedLibrary.status).toBe(403);
    expect(blockedLibrary.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedCampaign = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(blockedCampaign.status).toBe(403);
    expect(blockedCampaign.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedTutor = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-user-a')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken)
      .send({ challengeType: 'general', question: 'What is TLS?', stream: false });
    expect(blockedTutor.status).toBe(403);
    expect(blockedTutor.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedFavorite = await request(app)
      .patch('/api/dynamic-challenges/library/00000000-0000-4000-8000-000000000001/favorite')
      .set('Authorization', 'Bearer token-user-a')
      .send({ favorite: true });
    expect(blockedFavorite.status).toBe(403);
    expect(blockedFavorite.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // 3. Authenticated user accepts eligibility -> allowed on gated routes
    const acceptUserA = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-user-a')
      .send({ ageConfirmed: true, termsAccepted: true });
    expect(acceptUserA.status).toBe(200);
    expect(acceptUserA.body).toMatchObject({
      eligible: true,
      scope: 'user',
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(acceptUserA.body.guestToken).toBeUndefined();

    const allowedCampaign = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(allowedCampaign.status).toBe(200);

    const allowedLibrary = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-user-a');
    expect(allowedLibrary.status).toBe(200);

    const allowedTutor = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer token-user-a')
      .send({ challengeType: 'general', question: 'What is TLS?', stream: false });
    expect(allowedTutor.status).toBe(200);
  });

  it('persists UID-scoped acceptance across server restarts without extra PII, isolates accounts, and invalidates stale versions on policy bumps', async () => {
    const dir = createTempDir();
    tempDirs.push(dir);
    const config = buildTestConfig(dir);

    // First server instance: User A accepts, User B does not
    const store1 = new LocalAtomicStore(config);
    const { app: app1 } = await createApp({
      config,
      store: store1,
      gemini: makeFakeGemini(),
      tokenVerifier: makeFakeVerifier(),
      enableFrontendMiddleware: false,
    });

    const acceptA = await request(app1)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-user-a')
      .send({ ageConfirmed: true, termsAccepted: true });
    expect(acceptA.status).toBe(200);
    await store1.flush();

    // Verify stored legal-acceptances.json contains strictly minimal fields (no DOB, email, name, IP, UA)
    const persistedPath = path.join(dir, 'legal-acceptances.json');
    expect(fs.existsSync(persistedPath)).toBe(true);
    const persistedRaw = JSON.parse(fs.readFileSync(persistedPath, 'utf8')) as Array<
      Record<string, unknown>
    >;
    expect(persistedRaw).toHaveLength(1);
    expect(Object.keys(persistedRaw[0]).sort()).toEqual(
      [
        'acceptedAt',
        'ageConfirmed',
        'minimumAge',
        'privacyVersion',
        'termsAccepted',
        'termsVersion',
        'uid',
        'updatedAt',
      ].sort()
    );
    expect(JSON.stringify(persistedRaw)).not.toContain('usera@breachroom.test');
    expect(JSON.stringify(persistedRaw)).not.toContain('Operator Alpha');

    // Second server instance (reloaded from same dataDir): User A bypasses gate; User B still gated
    const store2 = new LocalAtomicStore(config);
    const { app: app2 } = await createApp({
      config,
      store: store2,
      gemini: makeFakeGemini(),
      tokenVerifier: makeFakeVerifier(),
      enableFrontendMiddleware: false,
    });

    const statusA2 = await request(app2)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-user-a');
    expect(statusA2.status).toBe(200);
    expect(statusA2.body.eligible).toBe(true);
    expect(statusA2.body.scope).toBe('user');

    const campaignA2 = await request(app2)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(campaignA2.status).toBe(200);

    const statusB2 = await request(app2)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-user-b');
    expect(statusB2.status).toBe(200);
    expect(statusB2.body.eligible).toBe(false);

    const campaignB2 = await request(app2)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-b')
      .send({});
    expect(campaignB2.status).toBe(403);
    expect(campaignB2.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Mint a guest token under current versions before policy bump
    const guestAccept = await request(app2).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
    });
    const oldGuestToken = String(guestAccept.body.guestToken);

    // Third server instance with bumped policy versions: both User A and old guest token become ineligible
    const store3 = new LocalAtomicStore(config);
    const bumpedVersions = {
      termsVersion: '2027-01-15-v2',
      privacyVersion: '2027-01-15-v2',
    };
    const { app: app3 } = await createApp({
      config,
      store: store3,
      gemini: makeFakeGemini(),
      tokenVerifier: makeFakeVerifier(),
      requiredPolicyVersions: bumpedVersions,
      enableFrontendMiddleware: false,
    });

    const statusA3 = await request(app3)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-user-a');
    expect(statusA3.status).toBe(200);
    expect(statusA3.body).toMatchObject({
      eligible: false,
      requiredTermsVersion: bumpedVersions.termsVersion,
      requiredPrivacyVersion: bumpedVersions.privacyVersion,
      acceptedTermsVersion: CURRENT_TERMS_VERSION,
      acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
    });

    const blockedA3 = await request(app3)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(blockedA3.status).toBe(403);
    expect(blockedA3.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    expect(blockedA3.body.requiredTermsVersion).toBe(bumpedVersions.termsVersion);

    const guestBumpedStatus = await request(app3)
      .get('/api/eligibility/status')
      .set(ELIGIBILITY_TOKEN_HEADER, oldGuestToken);
    expect(guestBumpedStatus.status).toBe(200);
    expect(guestBumpedStatus.body.eligible).toBe(false);

    // Re-confirming under bumped versions restores access for User A
    const reacceptA3 = await request(app3)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        ...bumpedVersions,
      });
    expect(reacceptA3.status).toBe(200);
    expect(reacceptA3.body.eligible).toBe(true);

    const restoredA3 = await request(app3)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-user-a')
      .send({});
    expect(restoredA3.status).toBe(200);
  });
});
