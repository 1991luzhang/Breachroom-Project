import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { AuthenticatedUser, TokenVerifier } from '../server/auth';
import { BUILTIN_ADMIN_EMAILS, loadServerConfig, type ServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'breachroom-admin-audit-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const SECRETS = {
  metricsToken: 'METRICS_SUPER_SECRET_TOKEN_98765',
  geminiApiKey: 'AIzaSyFakeGeminiServerSecretKey1234567890',
  scenarioSealSecret: 'SEAL_SUPER_SECRET_PASSPHRASE_777',
  adminJwt: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.adminSecretPayload123.adminSig999',
  userJwt: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.regularUserPayload456.userSig888',
  unverifiedAdminJwt: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.unverifiedPayload789.sig777',
  invalidJwt: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.tamperedPayload000.badSig000',
};

const USERS: Record<string, AuthenticatedUser> = {
  [SECRETS.adminJwt]: {
    uid: 'firebase-raw-admin-uid-alpha',
    email: 'admin-ops@breachroom.internal',
    emailVerified: true,
    name: 'Chief SecOps Admin',
  },
  [SECRETS.userJwt]: {
    uid: 'firebase-raw-player-uid-beta',
    email: 'ordinary-player@example.com',
    emailVerified: true,
    name: 'Regular Player',
  },
  [SECRETS.unverifiedAdminJwt]: {
    uid: 'firebase-raw-unverified-admin-uid',
    email: 'admin-ops@breachroom.internal',
    emailVerified: false,
    name: 'Unverified Admin',
  },
};

const TARGET_PLAYER_UID = 'firebase-raw-target-player-uid-gamma';

const mockGemini: GeminiGateway = {
  async generateScenario() {
    throw new Error('Gemini should not be called in admin audit tests');
  },
  async askTutorStream() {
    throw new Error('Gemini should not be called in admin audit tests');
  },
};

async function buildAuditTestApp(overrides: Partial<ServerConfig> = {}) {
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  vi.spyOn(console, 'log').mockImplementation((msg) => stdoutLines.push(String(msg)));
  vi.spyOn(console, 'error').mockImplementation((msg) => stderrLines.push(String(msg)));

  const config = loadServerConfig({
    dataDir: makeTempDir(),
    metricsToken: SECRETS.metricsToken,
    geminiApiKey: SECRETS.geminiApiKey,
    scenarioSealSecret: SECRETS.scenarioSealSecret,
    adminEmails: ['admin-ops@breachroom.internal'],
    poolAutoReplenishEnabled: false,
    ...overrides,
  });
  const logger = new StructuredLogger(false);
  const metrics = new MetricsRegistry();
  const store = new LocalAtomicStore(config);

  const tokenVerifier: TokenVerifier = async (token: string) => {
    const found = USERS[token];
    if (!found) {
      throw new Error('Invalid Firebase token');
    }
    return found;
  };

  const { app } = await createApp({
    config,
    store,
    gemini: mockGemini,
    logger,
    metrics,
    tokenVerifier,
    enableFrontendMiddleware: false,
  });

  const parseLogs = () =>
    [...stdoutLines, ...stderrLines]
      .map((line) => {
        try {
          return JSON.parse(line) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry): entry is Record<string, unknown> => entry !== null);

  const getAuditLogs = () => parseLogs().filter((entry) => entry.auditCategory === 'admin_audit');

  return {
    app,
    config,
    logger,
    store,
    stdoutLines,
    stderrLines,
    parseLogs,
    getAuditLogs,
  };
}

describe('Phase 1.14.1 — Administrator Audit Logging (Backend)', () => {
  it('1. records server-authoritative audit events for authorized admin/operator API requests with pseudonymized IDs', async () => {
    const { app, getAuditLogs, stdoutLines, stderrLines } = await buildAuditTestApp();

    // GET /api/metrics via verified Firebase admin
    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .set('X-Request-Id', 'req-admin-metrics-001');
    expect(metricsRes.status).toBe(200);

    // GET /api/metrics via METRICS_TOKEN
    const metricsTokenRes = await request(app)
      .get('/api/metrics')
      .set('X-Metrics-Token', SECRETS.metricsToken)
      .set('X-Request-Id', 'req-token-metrics-002');
    expect(metricsTokenRes.status).toBe(200);

    // GET /api/admin/pool/inventory
    const invRes = await request(app)
      .get('/api/admin/pool/inventory')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`);
    expect(invRes.status).toBe(200);

    // GET /api/admin/isolation/audit
    const isoAuditRes = await request(app)
      .get('/api/admin/isolation/audit')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`);
    expect(isoAuditRes.status).toBe(200);

    // POST /api/admin/isolation/remediate (dryRun with targetUids)
    const isoRemediateRes = await request(app)
      .post('/api/admin/isolation/remediate')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        dryRun: true,
        targetUids: [TARGET_PLAYER_UID],
      });
    expect(isoRemediateRes.status).toBe(200);

    const audits = getAuditLogs();
    expect(audits).toHaveLength(5);

    const [mAdmin, mToken, inv, isoAudit, isoRem] = audits;

    // Verify required audit fields
    expect(mAdmin.event).toBe('admin_metrics_access');
    expect(mAdmin.auditSource).toBe('server_authoritative');
    expect(mAdmin.action).toBe('metrics.read');
    expect(mAdmin.outcome).toBe('success');
    expect(mAdmin.actorType).toBe('admin_user');
    expect(mAdmin.authMethod).toBe('firebase_admin_email');
    expect(mAdmin.actorId).toMatch(/^adm_[0-9a-f]{16}$/);
    expect(mAdmin.requestId).toBe('req-admin-metrics-001');
    expect(mAdmin.httpStatus).toBe(200);
    expect(typeof mAdmin.durationMs).toBe('number');
    expect(typeof mAdmin.timestamp).toBe('string');
    expect(Number.isFinite(Date.parse(String(mAdmin.timestamp)))).toBe(true);

    expect(mToken.event).toBe('admin_metrics_access');
    expect(mToken.actorId).toBe('op_metrics_token');
    expect(mToken.actorType).toBe('operator_token');
    expect(mToken.authMethod).toBe('metrics_token');
    expect(mToken.requestId).toBe('req-token-metrics-002');

    expect(inv.event).toBe('admin_pool_inventory_access');
    expect(inv.action).toBe('pool.inventory.read');
    expect(inv.actorId).toBe(mAdmin.actorId);

    expect(isoAudit.event).toBe('admin_isolation_audit_access');
    expect(isoAudit.action).toBe('isolation.audit.read');

    expect(isoRem.event).toBe('admin_isolation_remediate');
    expect(isoRem.action).toBe('isolation.remediate.execute');
    expect(isoRem.targetAccountId).toMatch(/^usr_[0-9a-f]{16}$/);
    expect(isoRem.targetAccountCount).toBe(1);
    expect(isoRem.metadata).toEqual({ dryRun: true, stripUnverifiedMigrations: true });

    // Confirm zero raw secrets, emails, display names, or raw UIDs in any log line
    const rawCombined = [...stdoutLines, ...stderrLines].join('\n');
    expect(rawCombined).not.toContain('admin-ops@breachroom.internal');
    expect(rawCombined).not.toContain('Chief SecOps Admin');
    expect(rawCombined).not.toContain('firebase-raw-admin-uid-alpha');
    expect(rawCombined).not.toContain(TARGET_PLAYER_UID);
    expect(rawCombined).not.toContain(SECRETS.metricsToken);
    expect(rawCombined).not.toContain(SECRETS.adminJwt);
    expect(rawCombined).not.toContain(SECRETS.geminiApiKey);
    expect(rawCombined).not.toContain(SECRETS.scenarioSealSecret);
  });

  it('2. records client-reported dashboard & user-detail audit events distinctly from server-authoritative events', async () => {
    const { app, getAuditLogs, stdoutLines, stderrLines } = await buildAuditTestApp();

    const viewRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_dashboard_viewed',
        status: 'success',
        sourceMode: 'collection_group',
        durationMs: 142,
      });
    expect(viewRes.status).toBe(202);
    expect(viewRes.headers['cache-control']).toBe('no-store');
    expect(viewRes.body.recorded).toBe(true);

    const refreshRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_dashboard_refreshed',
        status: 'success',
        sourceMode: 'per_user_fallback',
        durationMs: 280,
      });
    expect(refreshRes.status).toBe(202);

    const detailRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_user_detail_viewed',
        status: 'success',
        targetUid: TARGET_PLAYER_UID,
        durationMs: 95,
      });
    expect(detailRes.status).toBe(202);

    const audits = getAuditLogs();
    expect(audits).toHaveLength(3);

    expect(audits[0]).toMatchObject({
      event: 'admin_dashboard_viewed',
      auditCategory: 'admin_audit',
      auditSource: 'client_reported',
      action: 'dashboard.view',
      outcome: 'success',
      actorType: 'admin_user',
      authMethod: 'firebase_admin_email',
      clientDurationMs: 142,
      metadata: { sourceMode: 'collection_group' },
    });
    expect(audits[0].targetAccountId).toBeUndefined();

    expect(audits[1]).toMatchObject({
      event: 'admin_dashboard_refreshed',
      auditSource: 'client_reported',
      action: 'dashboard.refresh',
      metadata: { sourceMode: 'per_user_fallback' },
    });

    expect(audits[2]).toMatchObject({
      event: 'admin_user_detail_viewed',
      auditSource: 'client_reported',
      action: 'user_detail.view',
      outcome: 'success',
      clientDurationMs: 95,
    });
    expect(audits[2].targetAccountId).toMatch(/^usr_[0-9a-f]{16}$/);

    const combined = [...stdoutLines, ...stderrLines].join('\n');
    expect(combined).not.toContain(TARGET_PLAYER_UID);
    expect(combined).not.toContain('firebase-raw-admin-uid-alpha');
    expect(combined).not.toContain('admin-ops@breachroom.internal');
  });

  it('3. rejects unauthorized requests from guests, invalid tokens, regular users, unverified admins, and METRICS_TOKEN on audit-events while logging denials safely', async () => {
    const { app, getAuditLogs, stdoutLines, stderrLines } = await buildAuditTestApp();

    // Guest (missing credentials) on /api/metrics & /api/admin/audit-events
    expect((await request(app).get('/api/metrics')).status).toBe(401);
    expect(
      (
        await request(app)
          .post('/api/admin/audit-events')
          .send({ eventType: 'admin_dashboard_viewed' })
      ).status
    ).toBe(401);

    // Invalid token on /api/admin/pool/inventory
    expect(
      (
        await request(app)
          .get('/api/admin/pool/inventory')
          .set('Authorization', `Bearer ${SECRETS.invalidJwt}`)
      ).status
    ).toBe(401);

    // METRICS_TOKEN is NOT accepted for client dashboard audit-events
    expect(
      (
        await request(app)
          .post('/api/admin/audit-events')
          .set('X-Metrics-Token', SECRETS.metricsToken)
          .send({ eventType: 'admin_dashboard_viewed' })
      ).status
    ).toBe(401);

    // Regular verified user cannot access /api/metrics or submit /api/admin/audit-events
    expect(
      (
        await request(app)
          .get('/api/metrics')
          .set('Authorization', `Bearer ${SECRETS.userJwt}`)
      ).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/admin/audit-events')
          .set('Authorization', `Bearer ${SECRETS.userJwt}`)
          .send({ eventType: 'admin_dashboard_viewed' })
      ).status
    ).toBe(403);

    // Unverified admin email is rejected with 403
    expect(
      (
        await request(app)
          .post('/api/admin/audit-events')
          .set('Authorization', `Bearer ${SECRETS.unverifiedAdminJwt}`)
          .send({ eventType: 'admin_dashboard_viewed' })
      ).status
    ).toBe(403);

    const audits = getAuditLogs();
    expect(audits).toHaveLength(7);
    expect(audits.every((a) => a.event === 'admin_auth_denied')).toBe(true);
    expect(audits.every((a) => a.auditSource === 'server_authoritative')).toBe(true);
    expect(audits.every((a) => a.outcome === 'access_denied')).toBe(true);
    expect(audits.map((a) => a.reason)).toEqual([
      'missing_credentials',
      'missing_credentials',
      'invalid_token',
      'metrics_token_not_allowed',
      'not_allowlisted_admin',
      'not_allowlisted_admin',
      'email_not_verified',
    ]);

    // Ensure regular user's denial uses pseudonymized actorId (not raw UID or email)
    expect(audits[4].actorId).toMatch(/^usr_[0-9a-f]{16}$/);
    expect(audits[4].actorType).toBe('non_admin_user');

    const combined = [...stdoutLines, ...stderrLines].join('\n');
    expect(combined).not.toContain(SECRETS.invalidJwt);
    expect(combined).not.toContain(SECRETS.userJwt);
    expect(combined).not.toContain(SECRETS.unverifiedAdminJwt);
    expect(combined).not.toContain(SECRETS.metricsToken);
    expect(combined).not.toContain('ordinary-player@example.com');
    expect(combined).not.toContain('firebase-raw-player-uid-beta');
    expect(combined).not.toContain('firebase-raw-unverified-admin-uid');
  });

  it('4. rejects or ignores client-supplied administrator identities, arbitrary event types, and unexpected payload fields without log injection', async () => {
    const { app, getAuditLogs, stdoutLines, stderrLines } = await buildAuditTestApp();

    // Regular user tries to spoof admin headers -> still 403
    const spoofedHeaderRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.userJwt}`)
      .set('X-Admin-Email', 'admin-ops@breachroom.internal')
      .set('X-Is-Admin', 'true')
      .set('X-Admin-Uid', 'firebase-raw-admin-uid-alpha')
      .send({ eventType: 'admin_dashboard_viewed' });
    expect(spoofedHeaderRes.status).toBe(403);

    // Verified admin tries to spoof actor identity inside body -> 400 rejected
    const spoofedBodyRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_dashboard_viewed',
        adminEmail: 'fake-other-admin@evil.example',
        actorId: 'adm_0000000000000000',
        isAdmin: true,
      });
    expect(spoofedBodyRes.status).toBe(400);
    expect(spoofedBodyRes.body.errorCode).toBe('invalid_audit_event');

    // Arbitrary eventType & newline log-injection attempt -> 400 rejected
    const injectedEventRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_dashboard_viewed\n{"event":"forged_log_entry","severity":"INFO"}',
      });
    expect(injectedEventRes.status).toBe(400);

    // Unexpected private user content fields -> 400 rejected and NEVER logged
    const privateContentRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_user_detail_viewed',
        targetUid: TARGET_PLAYER_UID,
        notes: 'TOP_SECRET_INVESTIGATION_NOTES_XYZ',
        prompt: 'PRIVATE_AI_TUTOR_PROMPT_XYZ',
        answer: 'PRIVATE_SUBMITTED_ANSWER_XYZ',
      });
    expect(privateContentRes.status).toBe(400);

    // targetUid forbidden on dashboard view
    const badTargetRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_dashboard_viewed',
        targetUid: TARGET_PLAYER_UID,
      });
    expect(badTargetRes.status).toBe(400);

    // targetUid required on user detail view
    const missingTargetRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({
        eventType: 'admin_user_detail_viewed',
      });
    expect(missingTargetRes.status).toBe(400);

    // Valid admin request with spoofed X-Admin-Email header ignores header & derives actorId from verified token
    const validWithSpoofedHeader = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .set('X-Admin-Email', 'impersonated@evil.example')
      .set('X-Actor-Id', 'adm_forged')
      .send({ eventType: 'admin_dashboard_viewed', status: 'success' });
    expect(validWithSpoofedHeader.status).toBe(202);

    const audits = getAuditLogs();
    const accepted = audits.find((a) => a.event === 'admin_dashboard_viewed');
    expect(accepted).toBeDefined();
    expect(accepted?.actorId).toMatch(/^adm_[0-9a-f]{16}$/);
    expect(accepted?.actorId).not.toBe('adm_forged');

    const rejectedAudits = audits.filter((a) => a.event === 'admin_audit_event_rejected');
    expect(rejectedAudits).toHaveLength(5);

    const combined = [...stdoutLines, ...stderrLines].join('\n');
    expect(combined).not.toContain('forged_log_entry');
    expect(combined).not.toContain('fake-other-admin@evil.example');
    expect(combined).not.toContain('impersonated@evil.example');
    expect(combined).not.toContain('TOP_SECRET_INVESTIGATION_NOTES_XYZ');
    expect(combined).not.toContain('PRIVATE_AI_TUTOR_PROMPT_XYZ');
    expect(combined).not.toContain('PRIVATE_SUBMITTED_ANSWER_XYZ');
    expect(combined).not.toContain('adm_forged');
  });

  it('5. rate-limits excessive admin audit submissions safely', async () => {
    const { app, getAuditLogs } = await buildAuditTestApp();

    // Send 60 valid requests (within 60/min per-admin limit)
    for (let i = 0; i < 60; i += 1) {
      const res = await request(app)
        .post('/api/admin/audit-events')
        .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
        .send({ eventType: 'admin_dashboard_refreshed', status: 'success' });
      expect(res.status).toBe(202);
    }

    // 61st request must be rate-limited with 429
    const limited = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({ eventType: 'admin_dashboard_refreshed', status: 'success' });
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.body.errorCode).toBe('rate_limit_exceeded');

    const rateLimitAudit = getAuditLogs().find(
      (a) => a.event === 'admin_audit_event_rejected' && a.outcome === 'rate_limited'
    );
    expect(rateLimitAudit).toBeDefined();
    expect(rateLimitAudit?.httpStatus).toBe(429);
  });

  it('6. never crashes admin endpoints or gameplay when StructuredLogger throws', async () => {
    const { app, logger } = await buildAuditTestApp();
    vi.spyOn(logger, 'log').mockImplementation(() => {
      throw new Error('Simulated logging backend failure');
    });

    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`);
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.ok).toBe(true);

    const invRes = await request(app)
      .get('/api/admin/pool/inventory')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`);
    expect(invRes.status).toBe(200);

    const auditRes = await request(app)
      .post('/api/admin/audit-events')
      .set('Authorization', `Bearer ${SECRETS.adminJwt}`)
      .send({ eventType: 'admin_dashboard_viewed', status: 'success' });
    expect(auditRes.status).toBe(202);

    const deniedRes = await request(app)
      .get('/api/metrics')
      .set('Authorization', `Bearer ${SECRETS.userJwt}`);
    expect(deniedRes.status).toBe(403);

    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
  });

  it('7. preserves StructuredLogger sensitive-field redaction including private content keys and keeps builtin admin allowlist synchronized with Firestore rules', () => {
    const captured: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((msg) => captured.push(String(msg)));
    const logger = new StructuredLogger(false);

    logger.info('privacy_redaction_check', {
      email: 'victim@example.com',
      displayName: 'Victim Name',
      uid: 'raw-uid-123',
      prompt: 'Secret user AI question',
      tutorResponse: 'Secret AI response',
      transcript: 'Full conversation transcript',
      notes: 'Private investigation notes',
      draftState: { answer: 'Draft answer' },
      lastSubmittedAnswer: 'Submitted answer text',
      metricsToken: SECRETS.metricsToken,
      freeText: `Leak check ${SECRETS.adminJwt} and ${SECRETS.geminiApiKey}`,
    });

    expect(captured).toHaveLength(1);
    const serialized = captured[0];
    expect(serialized).not.toContain('victim@example.com');
    expect(serialized).not.toContain('Victim Name');
    expect(serialized).not.toContain('raw-uid-123');
    expect(serialized).not.toContain('Secret user AI question');
    expect(serialized).not.toContain('Secret AI response');
    expect(serialized).not.toContain('Full conversation transcript');
    expect(serialized).not.toContain('Private investigation notes');
    expect(serialized).not.toContain('Draft answer');
    expect(serialized).not.toContain('Submitted answer text');
    expect(serialized).not.toContain(SECRETS.metricsToken);
    expect(serialized).not.toContain(SECRETS.adminJwt);
    expect(serialized).not.toContain(SECRETS.geminiApiKey);

    // Default server config aligns with Firestore isAdmin() allowlist when ADMIN_EMAILS is unset
    const prevAdminEnv = process.env.ADMIN_EMAILS;
    delete process.env.ADMIN_EMAILS;
    try {
      const defaultConfig = loadServerConfig();
      expect(defaultConfig.adminEmails).toEqual([...BUILTIN_ADMIN_EMAILS]);
    } finally {
      if (prevAdminEnv !== undefined) {
        process.env.ADMIN_EMAILS = prevAdminEnv;
      }
    }
  });
});
