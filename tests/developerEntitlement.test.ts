import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig, validateStartupConfig } from '../server/config';
import { isVerifiedDeveloperUser, resolveEffectiveEntitlement } from '../server/entitlements';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { withSelectionTasks } from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dev-ent-test-'));
}

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'verified-dev-upper') {
      return {
        uid: 'dev-uid-1',
        email: 'Dev.Lead@Breachroom.DEV',
        emailVerified: true,
        name: 'Lead Developer',
      };
    }
    if (token === 'unverified-dev') {
      return {
        uid: 'dev-unverified-uid',
        email: 'dev.lead@breachroom.dev',
        emailVerified: false,
        name: 'Unverified Spoof',
      };
    }
    if (token === 'verified-free-user') {
      return {
        uid: 'free-uid-1',
        email: 'player@example.com',
        emailVerified: true,
        name: 'Free Player',
      };
    }
    if (token === 'verified-pro-user') {
      return {
        uid: 'pro-uid-1',
        email: 'pro@example.com',
        emailVerified: true,
        name: 'Pro Player',
      };
    }
    if (token === 'verified-no-email') {
      return {
        uid: 'no-email-uid',
        email: null,
        emailVerified: true,
        name: 'No Email User',
      };
    }
    if (token === 'verified-builtin-dev') {
      return {
        uid: 'builtin-dev-uid-1',
        email: 'Breachroom2026@Gmail.com',
        emailVerified: true,
        name: 'Breachroom Builtin Dev',
      };
    }
    if (token === 'unverified-builtin-dev') {
      return {
        uid: 'builtin-dev-unverified-uid',
        email: 'breachroom2026@gmail.com',
        emailVerified: false,
        name: 'Unverified Builtin Spoof',
      };
    }
    throw new Error('Invalid Firebase ID token');
  };
}

function makeFakeGemini(tokensPerGenerate = 250): GeminiGateway & { generateCalls: number } {
  let generateCalls = 0;
  return {
    get generateCalls() {
      return generateCalls;
    },
    async generateScenario({ domain, difficulty }) {
      generateCalls += 1;
      return withSelectionTasks(
        {
          title: `Dev Test Incident ${difficulty}-${generateCalls}`,
          domain: domain || 'Identity & JWT',
          briefing: 'Anomalous privileged token issuance detected in identity telemetry.',
          objective: 'Identify the root cause and specify containment and remediation.',
          evidence: [
            {
              id: 'ev-1',
              label: 'Auth Log',
              category: 'Log',
              content: '2026-12-11T00:00:00Z POST /oauth/token client=ci-runner status=200',
            },
            {
              id: 'ev-2',
              label: 'Token Claims',
              category: 'JSON',
              content: '{"sub":"ci-runner","scope":"admin:all","exp":1900000000}',
            },
          ],
          hints: ['Check token scope.', 'Inspect issuer logs.', 'Rotate and scope credentials.'],
          expectedAnswer: 'Revoke compromised token and enforce least-privilege OAuth scopes.',
          evaluationCriteria: ['Identify compromised token', 'Specify revocation and least privilege'],
          rubric: [
            {
              id: 'root_cause',
              category: 'Root Cause Identification',
              weight: 50,
              criteria: 'Identify compromised ci-runner token with overly broad scope.',
              requiredEvidenceIds: ['ev-1', 'ev-2'],
            },
            {
              id: 'remediation',
              category: 'Remediation & Hardening',
              weight: 50,
              criteria: 'Revoke token and apply least-privilege scopes.',
              requiredEvidenceIds: ['ev-2'],
            },
          ],
          explanation: 'Private rubric explanation.',
          tokensUsed: tokensPerGenerate,
        },
        difficulty
      );
    },
  };
}

describe('Unlimited Developer Access Entitlement & Security Guards', () => {
  const tempDirs: string[] = [];
  const originalDeveloperEmails = process.env.DEVELOPER_EMAILS;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalDeveloperEmails === undefined) {
      delete process.env.DEVELOPER_EMAILS;
    } else {
      process.env.DEVELOPER_EMAILS = originalDeveloperEmails;
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function buildTestApp(
    configOverrides: Partial<ReturnType<typeof loadServerConfig>> = {},
    tokensPerGenerate = 250,
    initialEntitlements: Array<Record<string, unknown>> = []
  ) {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    if (initialEntitlements.length > 0) {
      fs.writeFileSync(
        path.join(dataDir, 'entitlements.json'),
        JSON.stringify(initialEntitlements, null, 2),
        'utf-8'
      );
    }
    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 1,
      quotaFreeDaily: 1,
      quotaFreeMonthly: 2,
      quotaProDaily: 2,
      quotaProMonthly: 4,
      rateLimitGenPerMin: 20,
      globalGeminiDailyRequests: 100,
      globalGeminiMonthlyRequests: 1000,
      globalGeminiDailyTokens: 100_000,
      globalGeminiMonthlyTokens: 1_000_000,
      developerEmails: ['dev.lead@breachroom.dev'],
      ...configOverrides,
    });
    const store = new LocalAtomicStore(config);
    const gemini = makeFakeGemini(tokensPerGenerate);
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    return { app, config, store, gemini };
  }

  it('parses DEVELOPER_EMAILS optionally and defaults to an empty allowlist when missing or empty', () => {
    delete process.env.DEVELOPER_EMAILS;
    const defaultConfig = loadServerConfig({ nodeEnv: 'development' });
    expect(defaultConfig.developerEmails).toEqual([]);
    expect(() => validateStartupConfig(defaultConfig, {})).not.toThrow();

    process.env.DEVELOPER_EMAILS = '';
    const emptyConfig = loadServerConfig({ nodeEnv: 'development' });
    expect(emptyConfig.developerEmails).toEqual([]);

    process.env.DEVELOPER_EMAILS = ' , ,   ';
    const whitespaceConfig = loadServerConfig({ nodeEnv: 'development' });
    expect(whitespaceConfig.developerEmails).toEqual([]);

    process.env.DEVELOPER_EMAILS = ' Dev.Lead@Breachroom.DEV , ops@breachroom.dev , dev.lead@breachroom.dev ';
    const parsedConfig = loadServerConfig({ nodeEnv: 'development' });
    expect(parsedConfig.developerEmails).toEqual([
      'dev.lead@breachroom.dev',
      'ops@breachroom.dev',
    ]);
  });

  it('grants verified allowlisted developer accounts unlimited per-user quotas and all difficulties', async () => {
    const { app, gemini } = await buildTestApp({
      quotaFreeDaily: 1,
      quotaFreeMonthly: 1,
      developerEmails: ['  DEV.LEAD@BREACHROOM.DEV  '],
    });

    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-dev-upper');

    expect(entRes.status).toBe(200);
    expect(entRes.body).toMatchObject({
      authenticated: true,
      tier: 'developer',
      status: 'active',
      unlimitedQuota: true,
      isDeveloper: true,
      dailyLimit: null,
      monthlyLimit: null,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    });

    const progRes = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer verified-dev-upper');
    expect(progRes.status).toBe(200);
    expect(progRes.body.entitlement).toMatchObject({
      tier: 'developer',
      unlimitedQuota: true,
      isDeveloper: true,
      dailyLimit: null,
      monthlyLimit: null,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    });

    // Generate 4 challenges across all difficulties, exceeding both quotaFreeDaily (1) and quotaFreeMonthly (1)
    for (const difficulty of ['Easy', 'Medium', 'Hard', 'Expert'] as const) {
      const genRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer verified-dev-upper')
        .send({ difficulty, domain: 'Identity & JWT' });

      expect(genRes.status).toBe(200);
      expect(genRes.body.difficulty).toBe(difficulty);
      expect(genRes.body.unlimitedQuota).toBe(true);
      expect(genRes.body.quotaRemainingDaily).toBeNull();
    }

    expect(gemini.generateCalls).toBe(4);
  });

  it('denies developer privileges to unverified Firebase accounts even when email matches DEVELOPER_EMAILS', async () => {
    const { app } = await buildTestApp({
      quotaFreeDaily: 1,
      quotaFreeMonthly: 2,
      developerEmails: ['dev.lead@breachroom.dev'],
    });

    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer unverified-dev');

    expect(entRes.status).toBe(200);
    expect(entRes.body).toMatchObject({
      authenticated: true,
      tier: 'free',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: 1,
      monthlyLimit: 2,
    });

    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unverified-dev')
      .send({ difficulty: 'Easy', domain: 'Identity & JWT' });
    expect(first.status).toBe(200);
    expect(first.body.unlimitedQuota).toBe(false);
    expect(first.body.quotaRemainingDaily).toBe(0);

    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer unverified-dev')
      .send({ difficulty: 'Easy', domain: 'Identity & JWT' });
    expect(second.status).toBe(429);
    expect(second.body.error).toMatch(/daily challenge limit reached/i);
  });

  it('prevents ordinary users, forged headers/payloads, guests, and pro users from escalating to developer privileges', async () => {
    const { app } = await buildTestApp(
      {
        quotaGuestDaily: 1,
        quotaFreeDaily: 1,
        quotaFreeMonthly: 2,
        quotaProDaily: 2,
        quotaProMonthly: 4,
        developerEmails: ['dev.lead@breachroom.dev'],
      },
      250,
      [
        {
          uid: 'pro-uid-1',
          tier: 'pro',
          status: 'active',
          currentPeriodEnd: new Date(Date.now() + 86_400_000).toISOString(),
          stripeCustomerId: 'cus_test',
          stripeSubscriptionId: 'sub_test',
          updatedAt: new Date().toISOString(),
        },
      ]
    );

    // 1. Ordinary free user attempting client-side spoofing via headers & payload
    const freeEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-free-user')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev')
      .set('X-User-Tier', 'developer');
    expect(freeEnt.status).toBe(200);
    expect(freeEnt.body).toMatchObject({
      tier: 'free',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: 1,
      monthlyLimit: 2,
    });

    const freeGen1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-free-user')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev')
      .send({
        difficulty: 'Hard',
        domain: 'Identity & JWT',
        tier: 'developer',
        unlimitedQuota: true,
        isDeveloper: true,
      });
    expect(freeGen1.status).toBe(200);
    expect(freeGen1.body.unlimitedQuota).toBe(false);
    expect(freeGen1.body.quotaRemainingDaily).toBe(0);

    const freeGen2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-free-user')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev')
      .send({
        difficulty: 'Hard',
        domain: 'Identity & JWT',
        tier: 'developer',
        unlimitedQuota: true,
      });
    expect(freeGen2.status).toBe(429);

    // 2. Invalid/forged Bearer token is rejected fail-closed (401), and guest user cannot escalate
    const invalidTokenEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer forged-invalid-token')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev');
    expect(invalidTokenEnt.status).toBe(401);

    const guestEnt = await request(app)
      .get('/api/account/entitlements')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev');
    expect(guestEnt.status).toBe(200);
    expect(guestEnt.body).toMatchObject({
      authenticated: false,
      tier: 'guest',
      unlimitedQuota: false,
      isDeveloper: false,
      canGenerateDynamic: false,
    });

    const guestHard = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('X-Developer-Email', 'dev.lead@breachroom.dev')
      .send({ difficulty: 'Hard', domain: 'Identity & JWT' });
    expect(guestHard.status).toBe(401);
    expect(guestHard.body.errorCode).toBe('auth_required');

    const guestEasy1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy', domain: 'Identity & JWT' });
    expect(guestEasy1.status).toBe(401);
    expect(guestEasy1.body.errorCode).toBe('auth_required');

    // 3. Pro user keeps exact Pro limits and is NOT escalated to unlimited
    const proEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-pro-user');
    expect(proEnt.status).toBe(200);
    expect(proEnt.body).toMatchObject({
      authenticated: true,
      tier: 'pro',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: 2,
      monthlyLimit: 4,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    });

    // 4. Verified user with null email cannot match even if allowlist had whitespace
    const noEmailEnt = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-no-email');
    expect(noEmailEnt.status).toBe(200);
    expect(noEmailEnt.body.tier).toBe('free');
    expect(noEmailEnt.body.unlimitedQuota).toBe(false);
  });

  it('grants developer access to nobody when DEVELOPER_EMAILS is unset or empty', async () => {
    // 1. Missing DEVELOPER_EMAILS environment variable with no config override
    delete process.env.DEVELOPER_EMAILS;
    const unsetDataDir = createTempDir();
    tempDirs.push(unsetDataDir);
    const unsetConfig = loadServerConfig({
      dataDir: unsetDataDir,
      quotaFreeDaily: 1,
      quotaFreeMonthly: 2,
      rateLimitGenPerMin: 20,
    });
    expect(unsetConfig.developerEmails).toEqual([]);
    const unsetStore = new LocalAtomicStore(unsetConfig);
    const unsetAppRes = await createApp({
      config: unsetConfig,
      store: unsetStore,
      gemini: makeFakeGemini(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), unsetStore),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const unsetEntRes = await request(unsetAppRes.app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-dev-upper');
    expect(unsetEntRes.status).toBe(200);
    expect(unsetEntRes.body).toMatchObject({
      authenticated: true,
      tier: 'free',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: 1,
      monthlyLimit: 2,
    });

    const unsetGen1 = await request(unsetAppRes.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Easy', domain: 'Identity & JWT' });
    expect(unsetGen1.status).toBe(200);
    expect(unsetGen1.body.unlimitedQuota).toBe(false);
    expect(unsetGen1.body.quotaRemainingDaily).toBe(0);

    const unsetGen2 = await request(unsetAppRes.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Easy', domain: 'Identity & JWT' });
    expect(unsetGen2.status).toBe(429);

    // 2. Explicitly empty DEVELOPER_EMAILS
    process.env.DEVELOPER_EMAILS = ' , ';
    const emptyDataDir = createTempDir();
    tempDirs.push(emptyDataDir);
    const emptyConfig = loadServerConfig({
      dataDir: emptyDataDir,
      quotaFreeDaily: 1,
    });
    expect(emptyConfig.developerEmails).toEqual([]);
    const emptyStore = new LocalAtomicStore(emptyConfig);
    const emptyAppRes = await createApp({
      config: emptyConfig,
      store: emptyStore,
      gemini: makeFakeGemini(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), emptyStore),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const emptyEntRes = await request(emptyAppRes.app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-dev-upper');
    expect(emptyEntRes.status).toBe(200);
    expect(emptyEntRes.body.tier).toBe('free');
    expect(emptyEntRes.body.unlimitedQuota).toBe(false);
    expect(emptyEntRes.body.dailyLimit).toBe(1);
  });

  it('still enforces per-minute rate limiting for verified developer accounts', async () => {
    const { app } = await buildTestApp({
      rateLimitGenPerMin: 2,
      quotaFreeDaily: 1,
      developerEmails: ['dev.lead@breachroom.dev'],
    });

    const r1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Expert', domain: 'Identity & JWT' });
    expect(r1.status).toBe(200);

    const r2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Expert', domain: 'Identity & JWT' });
    expect(r2.status).toBe(200);

    const r3 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Expert', domain: 'Identity & JWT' });
    expect(r3.status).toBe(429);
    expect(r3.headers['retry-after']).toBeDefined();
    expect(r3.body.error).toMatch(/rate limit exceeded/i);
  });

  it('still enforces global Gemini request and token budgets for verified developer accounts', async () => {
    // Test global daily request cap
    const reqBudgetCtx = await buildTestApp({
      globalGeminiDailyRequests: 2,
      rateLimitGenPerMin: 20,
      developerEmails: ['dev.lead@breachroom.dev'],
    });

    for (let i = 0; i < 2; i += 1) {
      const okRes = await request(reqBudgetCtx.app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer verified-dev-upper')
        .send({ difficulty: 'Hard', domain: 'Identity & JWT' });
      expect(okRes.status).toBe(200);
    }

    const blockedByReqCap = await request(reqBudgetCtx.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Hard', domain: 'Identity & JWT' });
    expect(blockedByReqCap.status).toBe(429);
    expect(blockedByReqCap.body.error).toMatch(/daily ai request ceiling/i);

    // Test global daily token cap
    const tokBudgetCtx = await buildTestApp(
      {
        globalGeminiDailyRequests: 50,
        globalGeminiDailyTokens: 600,
        geminiReserveTokensGenerate: 500,
        rateLimitGenPerMin: 20,
        developerEmails: ['dev.lead@breachroom.dev'],
      },
      550
    );

    const firstTokRes = await request(tokBudgetCtx.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Hard', domain: 'Identity & JWT' });
    expect(firstTokRes.status).toBe(200);

    const blockedByTokCap = await request(tokBudgetCtx.app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer verified-dev-upper')
      .send({ difficulty: 'Hard', domain: 'Identity & JWT' });
    expect(blockedByTokCap.status).toBe(429);
    expect(blockedByTokCap.body.error).toMatch(/token|ceiling|budget|capacity/i);
  });

  it('requires uid match and emailVerified=true directly in resolveEffectiveEntitlement', () => {
    const config = loadServerConfig({ developerEmails: ['dev@breachroom.dev'] });

    expect(
      isVerifiedDeveloperUser(
        { uid: 'u1', email: 'dev@breachroom.dev', emailVerified: false, name: null },
        config
      )
    ).toBe(false);

    // Mismatched UID must never inherit developer entitlement
    const mismatched = resolveEffectiveEntitlement('other-uid', null, config, {
      uid: 'dev-uid',
      email: 'dev@breachroom.dev',
      emailVerified: true,
      name: 'Dev',
    });
    expect(mismatched.tier).toBe('free');
    expect(mismatched.unlimitedQuota).toBe(false);

    // Exact verified match succeeds
    const matched = resolveEffectiveEntitlement('dev-uid', null, config, {
      uid: 'dev-uid',
      email: 'DEV@BREACHROOM.DEV',
      emailVerified: true,
      name: 'Dev',
    });
    expect(matched.tier).toBe('developer');
    expect(matched.unlimitedQuota).toBe(true);
    expect(matched.dailyLimit).toBeNull();
    expect(matched.monthlyLimit).toBeNull();
    expect(matched.allowedDifficulties).toEqual(['Easy', 'Medium', 'Hard', 'Expert']);
  });

  it('grants built-in developer unlimited quota to verified breachroom2026@gmail.com even when DEVELOPER_EMAILS is unset or empty', async () => {
    delete process.env.DEVELOPER_EMAILS;
    const dataDir = createTempDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      quotaFreeDaily: 1,
      quotaFreeMonthly: 1,
      rateLimitGenPerMin: 20,
      globalGeminiDailyRequests: 100,
      globalGeminiMonthlyRequests: 1000,
    });
    expect(config.developerEmails).toEqual([]);

    const gemini = makeFakeGemini(250);
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const entRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer verified-builtin-dev');
    expect(entRes.status).toBe(200);
    expect(entRes.body).toMatchObject({
      authenticated: true,
      tier: 'developer',
      status: 'active',
      unlimitedQuota: true,
      isDeveloper: true,
      dailyLimit: null,
      monthlyLimit: null,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    });

    for (const difficulty of ['Easy', 'Medium', 'Hard', 'Expert'] as const) {
      const genRes = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer verified-builtin-dev')
        .send({ difficulty, domain: 'Identity & JWT' });
      expect(genRes.status).toBe(200);
      expect(genRes.body.unlimitedQuota).toBe(true);
      expect(genRes.body.quotaRemainingDaily).toBeNull();
    }
    expect(gemini.generateCalls).toBe(4);

    // Unverified breachroom2026@gmail.com must still be denied developer access
    const unverifiedRes = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer unverified-builtin-dev');
    expect(unverifiedRes.status).toBe(200);
    expect(unverifiedRes.body).toMatchObject({
      tier: 'free',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyLimit: 1,
      monthlyLimit: 1,
    });
  });
});
