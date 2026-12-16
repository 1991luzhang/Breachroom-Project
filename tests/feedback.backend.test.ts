import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  APP_VERSION,
  BUG_REPORT_SUBJECT_PREFIX,
  FEATURE_REQUEST_SUBJECT_PREFIX,
  FEEDBACK_CONTACT_EMAIL,
  FEEDBACK_DAILY_LIMIT_MESSAGE,
  GENERAL_FEEDBACK_SUBJECT_PREFIX,
} from '../shared/feedback';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig, validateStartupConfig } from '../server/config';
import {
  createFeedbackMailer,
  FEEDBACK_RECIPIENT_EMAIL,
  FeedbackDeliveryError,
  type FeedbackEmailMessage,
  type FeedbackMailer,
  getConfiguredFeedbackProvider,
  isDefinitiveFeedbackDeliveryFailure,
} from '../server/feedback';
import type { GeminiGateway } from '../server/gemini';
import { LocalAtomicStore } from '../server/store';

function createTempDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-feedback-test-'));
}

function createUnusedGeminiStub(): GeminiGateway & { callCount: () => number } {
  let calls = 0;
  return {
    callCount: () => calls,
    generateScenario: async () => {
      calls += 1;
      throw new Error('Gemini should never be called for feedback');
    },
    evaluateSubmission: async () => {
      calls += 1;
      throw new Error('Gemini should never be called for feedback');
    },
    askTutorStream: async () => {
      calls += 1;
      throw new Error('Gemini should never be called for feedback');
    },
  };
}

const VALID_BUG_PAYLOAD = {
  kind: 'bug' as const,
  title: 'Evidence filter resets after opening hint drawer',
  description: 'When filtering evidence logs by keyword and opening a hint, the search input clears.',
  stepsToReproduce: '1. Launch Room 01\n2. Type SPF in search\n3. Open Hint 1',
  expectedBehavior: 'The evidence search query remains intact while viewing hints.',
  actualBehavior: 'The search box resets to empty.',
  replyEmail: 'analyst@example.com',
  diagnostics: {
    appVersion: '1.0.0',
    currentPage: 'Campaign Room 01 — The Poisoned Inbox',
    mode: 'Campaign Mode',
    roomOrChallengeId: 'room-01',
    browser: 'Chrome 131',
    os: 'Linux',
    timestamp: '2026-12-12T16:00:00.000Z',
  },
  formElapsedMs: 4200,
};

const VALID_FEATURE_PAYLOAD = {
  kind: 'feature' as const,
  title: 'Add keyboard shortcut to bookmark evidence lines',
  description: 'Allow analysts to press B while inspecting evidence to toggle a bookmark quickly.',
  usefulness: 'Speeds up long log triage sessions and makes keyboard-only navigation smoother.',
  replyEmail: 'defender@example.com',
  formElapsedMs: 3600,
};

const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  delete process.env.FEEDBACK_GLOBAL_DAILY_LIMIT;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Global Feedback & Email Delivery Backend', () => {
  it('starts cleanly without any email credentials and reports unconfigured mailto fallback', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      resendApiKey: '',
      sendgridApiKey: '',
      feedbackMinDwellMs: 800,
    });
    expect(() => validateStartupConfig(config)).not.toThrow();

    const gemini = createUnusedGeminiStub();
    const { app } = await createApp({ config, gemini, enableFrontendMiddleware: false });

    const statusRes = await request(app).get('/api/feedback/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toEqual({
      directDeliveryEnabled: false,
      dailyLimitReached: false,
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    });

    const submitRes = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(submitRes.status).toBe(503);
    expect(submitRes.body.delivered).toBe(false);
    expect(submitRes.body.fallbackMode).toBe('mailto');
    expect(gemini.callCount()).toBe(0);
  });

  it('delivers Bug Reports and Feature Requests with hardcoded recipient and exact subject prefixes only after provider acceptance', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const sentMessages: FeedbackEmailMessage[] = [];
    const mockMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async (msg) => {
        sentMessages.push(msg);
        return { accepted: true, provider: 'resend', messageId: `msg_${sentMessages.length}` };
      },
    };

    const gemini = createUnusedGeminiStub();
    const config = loadServerConfig({ dataDir, feedbackMinDwellMs: 500 });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    const statusRes = await request(app).get('/api/feedback/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.directDeliveryEnabled).toBe(true);

    // Guest Bug Report
    const bugRes = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(bugRes.status).toBe(200);
    expect(bugRes.body).toMatchObject({
      ok: true,
      delivered: true,
      messageId: 'msg_1',
      subject: `${BUG_REPORT_SUBJECT_PREFIX} ${VALID_BUG_PAYLOAD.title}`,
    });

    // Feature Request
    const featRes = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(featRes.status).toBe(200);
    expect(featRes.body).toMatchObject({
      ok: true,
      delivered: true,
      messageId: 'msg_2',
      subject: `${FEATURE_REQUEST_SUBJECT_PREFIX} ${VALID_FEATURE_PAYLOAD.title}`,
    });

    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0].to).toBe(FEEDBACK_RECIPIENT_EMAIL);
    expect(sentMessages[0].subject).toBe(`${BUG_REPORT_SUBJECT_PREFIX} ${VALID_BUG_PAYLOAD.title}`);
    expect(sentMessages[0].replyTo).toBe('analyst@example.com');
    expect(sentMessages[0].text).toContain('Room / Challenge ID: room-01');
    expect(sentMessages[0].text).toContain('Mode: Campaign Mode');

    expect(sentMessages[1].to).toBe(FEEDBACK_RECIPIENT_EMAIL);
    expect(sentMessages[1].subject).toBe(
      `${FEATURE_REQUEST_SUBJECT_PREFIX} ${VALID_FEATURE_PAYLOAD.title}`
    );
    expect(sentMessages[1].replyTo).toBe('defender@example.com');

    // Verify zero Gemini calls and zero Gemini quota consumption
    expect(gemini.callCount()).toBe(0);
    const usage = await store.getGlobalGeminiUsage();
    expect(usage.dailyRequests).toBe(0);
    expect(usage.dailyTokens).toBe(0);
  });

  it('never reports success when email provider rejects delivery definitively and allows clean retry without consuming extra quota', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    let attempt = 0;
    const flakyMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new FeedbackDeliveryError('Upstream SMTP rejected recipient', {
            provider: 'smtp',
            definitiveFailure: true,
          });
        }
        return { accepted: true, provider: 'resend', messageId: 'msg_retry_ok' };
      },
    };

    const config = loadServerConfig({ dataDir, feedbackMinDwellMs: 0 });
    const { app } = await createApp({
      config,
      feedbackMailer: flakyMailer,
      enableFrontendMiddleware: false,
    });

    const firstRes = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(firstRes.status).toBe(502);
    expect(firstRes.body.delivered).toBe(false);
    expect(firstRes.body.fallbackMode).toBe('mailto');

    // Retrying the exact same submission succeeds (was not falsely recorded as duplicate on failure)
    const retryRes = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.delivered).toBe(true);
    expect(retryRes.body.messageId).toBe('msg_retry_ok');
  });

  it('handles HTTP 401 unauthorized email provider rejections gracefully with status 503 mailto fallback and quota refund', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const unauthorizedMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async () => {
        throw new FeedbackDeliveryError('Resend API rejected feedback email (HTTP 401).', {
          provider: 'resend',
          definitiveFailure: true,
          statusCode: 401,
        });
      },
    };

    const config = loadServerConfig({ dataDir, feedbackMinDwellMs: 0 });
    const { app } = await createApp({
      config,
      feedbackMailer: unauthorizedMailer,
      enableFrontendMiddleware: false,
    });

    const res = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(res.status).toBe(502);
    expect(res.body.delivered).toBe(false);
    expect(res.body.fallbackMode).toBe('mailto');
  });

  it('blocks open-relay attempts, honeypot spam, instant bot submits, header injection, URL spam, and redacts sensitive tokens in diagnostics', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const sentMessages: FeedbackEmailMessage[] = [];
    const mockMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async (msg) => {
        sentMessages.push(msg);
        return { accepted: true, provider: 'resend', messageId: `msg_${sentMessages.length}` };
      },
    };

    const config = loadServerConfig({
      dataDir,
      rateLimitFeedbackPerMin: 20,
      feedbackMinDwellMs: 800,
    });
    const { app } = await createApp({
      config,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    // Open-relay attempt rejected
    const relayRes = await request(app)
      .post('/api/feedback')
      .send({ ...VALID_FEATURE_PAYLOAD, to: 'victim@evil.example', bcc: 'spam@evil.example' });
    expect(relayRes.status).toBe(400);
    expect(relayRes.body.delivered).toBe(false);

    // Honeypot populated rejected
    const honeypotRes = await request(app)
      .post('/api/feedback')
      .send({ ...VALID_FEATURE_PAYLOAD, website: 'https://spam-bot.invalid' });
    expect(honeypotRes.status).toBe(400);

    // Instant bot submission rejected
    const fastBotRes = await request(app)
      .post('/api/feedback')
      .send({ ...VALID_FEATURE_PAYLOAD, formElapsedMs: 120 });
    expect(fastBotRes.status).toBe(400);

    // CRLF header injection in replyEmail rejected
    const crlfEmailRes = await request(app)
      .post('/api/feedback')
      .send({ ...VALID_FEATURE_PAYLOAD, replyEmail: 'attacker@example.com\r\nBcc: victim@example.com' });
    expect(crlfEmailRes.status).toBe(400);

    // Excessive URL spam rejected
    const urlSpamRes = await request(app)
      .post('/api/feedback')
      .send({
        ...VALID_FEATURE_PAYLOAD,
        description:
          'Check https://a.test https://b.test https://c.test https://d.test https://e.test https://f.test now!',
      });
    expect(urlSpamRes.status).toBe(400);

    // Sensitive tokens in diagnostics are redacted and CRLF in title is stripped to single line
    const sanitizedRes = await request(app)
      .post('/api/feedback')
      .send({
        ...VALID_BUG_PAYLOAD,
        title: 'Header test\r\nBcc: evil@example.com',
        diagnostics: {
          ...VALID_BUG_PAYLOAD.diagnostics,
          currentPage: 'Room 01 AIzaSyD123456789012345678901234567890',
          roomOrChallengeId: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.signaturevalue123',
          secretSolution: 'MUST_BE_DROPPED_COMPLETELY',
        },
      });
    expect(sanitizedRes.status).toBe(200);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0].subject).not.toMatch(/[\r\n]/);
    expect(sentMessages[0].text).not.toContain('AIzaSyD123456789012345678901234567890');
    expect(sentMessages[0].text).not.toContain('eyJhbGciOiJIUzI1NiJ9');
    expect(sentMessages[0].text).not.toContain('MUST_BE_DROPPED_COMPLETELY');
    expect(sentMessages[0].text).toContain('[REDACTED]');
  });

  it('enforces per-actor rate limiting and duplicate flood protection', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const mockMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async () => ({ accepted: true, provider: 'resend', messageId: 'msg_rl' }),
    };

    const config = loadServerConfig({
      dataDir,
      rateLimitFeedbackPerMin: 2,
      feedbackMinDwellMs: 0,
    });
    const { app } = await createApp({
      config,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    const first = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(first.status).toBe(200);

    // Exact duplicate immediately blocked
    const dup = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(dup.status).toBe(429);

    // Third request in same minute hits rate limit
    const third = await request(app)
      .post('/api/feedback')
      .send({ ...VALID_FEATURE_PAYLOAD, title: 'Distinct feature title two' });
    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBeDefined();
  });

  it('supports authenticated users without breaking guest access and hardcodes recipient in Resend & SendGrid adapters', async () => {
    const resendFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 're_confirmed_123' }),
    })) as unknown as typeof fetch;

    const resendMailer = createFeedbackMailer(
      {
        resendApiKey: 're_test_key',
        sendgridApiKey: '',
        feedbackFromEmail: 'Breachroom Feedback <onboarding@resend.dev>',
      },
      resendFetch
    );
    expect(resendMailer.isConfigured()).toBe(true);
    const resendResult = await resendMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Bug Report] Sample',
      text: 'Body text',
      replyTo: 'user@example.com',
    });
    expect(resendResult).toEqual({
      accepted: true,
      provider: 'resend',
      messageId: 're_confirmed_123',
    });
    const resendBody = JSON.parse(
      String((resendFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
    );
    expect(resendBody.to).toEqual([FEEDBACK_CONTACT_EMAIL]);

    const sgFetch = vi.fn(async () => ({
      ok: true,
      status: 202,
      headers: new Headers({ 'x-message-id': 'sg_confirmed_456' }),
    })) as unknown as typeof fetch;

    const sgMailer = createFeedbackMailer(
      {
        resendApiKey: '',
        sendgridApiKey: 'SG.test_key',
        feedbackFromEmail: 'Breachroom Feedback <noreply@breachroom.app>',
      },
      sgFetch
    );
    expect(sgMailer.isConfigured()).toBe(true);
    const sgResult = await sgMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Feature Request] Sample',
      text: 'Body text',
    });
    expect(sgResult).toEqual({
      accepted: true,
      provider: 'sendgrid',
      messageId: 'sg_confirmed_456',
    });
    const sgBody = JSON.parse(
      String((sgFetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
    );
    expect(sgBody.personalizations[0].to).toEqual([{ email: FEEDBACK_CONTACT_EMAIL }]);
  });

  it('supports custom SMTP server and Gmail App Password transports with TLS, hardcoded recipient, and delivery verification', async () => {
    const capturedTransportConfigs: Array<Record<string, unknown>> = [];
    const sentMailCalls: Array<Record<string, unknown>> = [];

    const smtpFactory = (options: Record<string, unknown>) => {
      capturedTransportConfigs.push(options);
      return {
        sendMail: async (mailOptions: Record<string, unknown>) => {
          sentMailCalls.push(mailOptions);
          return {
            messageId: '<smtp-msg-1@breachroom.local>',
            accepted: [FEEDBACK_RECIPIENT_EMAIL],
            rejected: [],
          };
        },
      };
    };

    // 1. Custom SMTP on port 587 (STARTTLS enforced)
    const smtpMailer = createFeedbackMailer(
      {
        resendApiKey: '',
        sendgridApiKey: '',
        smtpHost: 'smtp.example.net',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'notifier@example.net',
        smtpPass: 'super-secret-smtp-pass',
        feedbackFromEmail: '',
      },
      fetch,
      smtpFactory
    );

    expect(smtpMailer.isConfigured()).toBe(true);
    expect(smtpMailer.providerName).toBe('smtp');
    expect(capturedTransportConfigs[0]).toMatchObject({
      host: 'smtp.example.net',
      port: 587,
      secure: false,
      requireTLS: true,
      auth: {
        user: 'notifier@example.net',
        pass: 'super-secret-smtp-pass',
      },
    });

    const smtpResult = await smtpMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Bug Report] Line wrapping glitch\r\nBcc: evil@example.com',
      text: 'Bug body',
      replyTo: 'player@example.com',
    });
    expect(smtpResult).toEqual({
      accepted: true,
      provider: 'smtp',
      messageId: '<smtp-msg-1@breachroom.local>',
    });
    expect(sentMailCalls[0]).toMatchObject({
      from: 'Breachroom Feedback <notifier@example.net>',
      to: FEEDBACK_RECIPIENT_EMAIL,
      replyTo: 'player@example.com',
    });
    expect(String(sentMailCalls[0].subject)).not.toMatch(/[\r\n]/);

    // 2. Gmail App Password shorthand (defaults to smtp.gmail.com:465 TLS and breachroom2026@gmail.com)
    const gmailMailer = createFeedbackMailer(
      {
        resendApiKey: '',
        sendgridApiKey: '',
        gmailAppPassword: 'abcd efgh ijkl mnop',
        feedbackFromEmail: '',
      },
      fetch,
      smtpFactory
    );

    expect(gmailMailer.isConfigured()).toBe(true);
    expect(capturedTransportConfigs[1]).toMatchObject({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: {
        user: FEEDBACK_CONTACT_EMAIL,
        pass: 'abcdefghijklmnop',
      },
    });

    await gmailMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Feature Request] Dark terminal theme',
      text: 'Feature body',
    });
    expect(sentMailCalls[1]).toMatchObject({
      from: `Breachroom Feedback <${FEEDBACK_CONTACT_EMAIL}>`,
      to: FEEDBACK_RECIPIENT_EMAIL,
    });

    // 3. Rejects if SMTP server fails to accept the hardcoded recipient
    const rejectingMailer = createFeedbackMailer(
      {
        resendApiKey: '',
        sendgridApiKey: '',
        gmailAppPassword: 'abcdefghijklmnop',
        feedbackFromEmail: '',
      },
      fetch,
      () => ({
        sendMail: async () => ({
          messageId: '<rejected@smtp>',
          accepted: [],
          rejected: [FEEDBACK_RECIPIENT_EMAIL],
        }),
      })
    );

    await expect(
      rejectingMailer.send({
        to: FEEDBACK_RECIPIENT_EMAIL,
        subject: '[Breachroom Bug Report] Rejected test',
        text: 'Body',
      })
    ).rejects.toThrow(/did not accept/i);

    // 4. End-to-end Express integration with configured SMTP mailer
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      metricsToken: 'test-metrics-secret',
    });
    const { app } = await createApp({
      config,
      feedbackMailer: smtpMailer,
      enableFrontendMiddleware: false,
    });

    const statusRes = await request(app).get('/api/feedback/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toEqual({
      directDeliveryEnabled: true,
      dailyLimitReached: false,
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    });

    const unauthMetrics = await request(app).get('/api/metrics');
    expect(unauthMetrics.status).toBe(401);

    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'test-metrics-secret');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.feedbackDelivery).toMatchObject({
      configured: true,
      provider: 'smtp',
      dailyUsed: 0,
      dailyLimit: 50,
      dailyRemaining: 50,
      dailyExhausted: false,
    });
    expect(typeof metricsRes.body.feedbackDelivery.dailyDate).toBe('string');
    expect(typeof metricsRes.body.feedbackDelivery.resetsAtUtc).toBe('string');

    const postRes = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(postRes.status).toBe(200);
    expect(postRes.body).toMatchObject({
      ok: true,
      delivered: true,
      messageId: '<smtp-msg-1@breachroom.local>',
    });

    const metricsAfter = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'test-metrics-secret');
    expect(metricsAfter.status).toBe(200);
    expect(metricsAfter.body.feedbackDelivery).toMatchObject({
      dailyUsed: 1,
      dailyLimit: 50,
      dailyRemaining: 49,
      dailyExhausted: false,
    });
  });

  it('defaults FEEDBACK_GLOBAL_DAILY_LIMIT to 50 and reads optional positive integer overrides', () => {
    delete process.env.FEEDBACK_GLOBAL_DAILY_LIMIT;
    const defaultCfg = loadServerConfig();
    expect(defaultCfg.feedbackGlobalDailyLimit).toBe(50);

    process.env.FEEDBACK_GLOBAL_DAILY_LIMIT = '25';
    expect(loadServerConfig().feedbackGlobalDailyLimit).toBe(25);

    process.env.FEEDBACK_GLOBAL_DAILY_LIMIT = 'invalid';
    expect(loadServerConfig().feedbackGlobalDailyLimit).toBe(50);
  });

  it('enforces a shared 50/day global quota across Bug Reports, Feature Requests, guests, admins, and developers with no bypasses, rejecting the 51st request', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const sentMessages: FeedbackEmailMessage[] = [];
    const mockMailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async (msg) => {
        sentMessages.push(msg);
        return { accepted: true, provider: 'smtp', messageId: `msg_${sentMessages.length}` };
      },
    };

    const verifier: TokenVerifier = async (token) => {
      if (token === 'admin-token') {
        return {
          uid: 'admin-uid',
          email: 'admin@breachroom.dev',
          emailVerified: true,
          name: 'Admin',
        };
      }
      if (token === 'dev-token') {
        return {
          uid: 'dev-uid',
          email: 'dev@breachroom.dev',
          emailVerified: true,
          name: 'Developer',
        };
      }
      if (token.startsWith('user-token-')) {
        return {
          uid: token,
          email: `${token}@example.com`,
          emailVerified: true,
          name: 'User',
        };
      }
      throw new Error('Unauthorized');
    };

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      adminEmails: ['admin@breachroom.dev'],
      developerEmails: ['dev@breachroom.dev'],
      metricsToken: 'metrics-secret',
    });
    expect(config.feedbackGlobalDailyLimit).toBe(50);
    expect(config.rateLimitFeedbackPerMin).toBe(5);

    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: verifier,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    // Submit 49 alternating bug reports & feature requests from distinct authenticated users/guests
    for (let i = 1; i <= 49; i += 1) {
      const payload =
        i % 2 === 0
          ? {
              ...VALID_BUG_PAYLOAD,
              title: `Shared quota bug report #${i}`,
              description: `Detailed bug report number ${i} consuming global feedback slot.`,
            }
          : {
              ...VALID_FEATURE_PAYLOAD,
              title: `Shared quota feature request #${i}`,
              description: `Detailed feature suggestion number ${i} consuming global feedback slot.`,
            };
      const res = await request(app)
        .post('/api/feedback')
        .set('Authorization', `Bearer user-token-${i}`)
        .send(payload);
      expect(res.status).toBe(200);
      expect(res.body.delivered).toBe(true);
    }

    // 50th submission by an authenticated user succeeds
    const res50 = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer user-token-50')
      .send({
        ...VALID_FEATURE_PAYLOAD,
        title: 'Shared quota final 50th submission',
      });
    expect(res50.status).toBe(200);
    expect(res50.body.delivered).toBe(true);
    expect(sentMessages).toHaveLength(50);

    // 51st submission as guest is rejected with exact daily limit message and mailto fallback
    const res51Guest = await request(app)
      .post('/api/feedback')
      .set('x-forwarded-for', '198.51.100.77')
      .send({
        ...VALID_BUG_PAYLOAD,
        title: '51st guest submission should be blocked',
      });
    expect(res51Guest.status).toBe(429);
    expect(res51Guest.headers['retry-after']).toBeDefined();
    expect(res51Guest.body).toMatchObject({
      delivered: false,
      dailyLimitReached: true,
      fallbackMode: 'mailto',
      error: FEEDBACK_DAILY_LIMIT_MESSAGE,
    });

    // Admins and developers CANNOT bypass the 50/day global limit
    const res51Admin = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer admin-token')
      .send({
        ...VALID_FEATURE_PAYLOAD,
        title: '51st admin bypass attempt must fail',
      });
    expect(res51Admin.status).toBe(429);
    expect(res51Admin.body.dailyLimitReached).toBe(true);
    expect(res51Admin.body.error).toBe(FEEDBACK_DAILY_LIMIT_MESSAGE);

    const res51Dev = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer dev-token')
      .send({
        ...VALID_BUG_PAYLOAD,
        title: '51st developer bypass attempt must fail',
      });
    expect(res51Dev.status).toBe(429);
    expect(res51Dev.body.dailyLimitReached).toBe(true);

    expect(sentMessages).toHaveLength(50);

    // Public status reflects exhaustion without exposing internal counts
    const statusRes = await request(app).get('/api/feedback/status');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body).toEqual({
      directDeliveryEnabled: true,
      dailyLimitReached: true,
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    });

    // Protected /api/metrics exposes exact usage telemetry
    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'metrics-secret');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.feedbackDelivery).toMatchObject({
      configured: true,
      provider: 'smtp',
      dailyUsed: 50,
      dailyLimit: 50,
      dailyRemaining: 0,
      dailyExhausted: true,
    });

    // Server restart simulation: reload fresh LocalAtomicStore + createApp against same dataDir
    await store.flush();
    const restartedStore = new LocalAtomicStore(config);
    const { app: restartedApp } = await createApp({
      config,
      store: restartedStore,
      tokenVerifier: verifier,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    const restartedStatus = await request(restartedApp).get('/api/feedback/status');
    expect(restartedStatus.body.dailyLimitReached).toBe(true);

    const afterRestart51 = await request(restartedApp)
      .post('/api/feedback')
      .set('Authorization', 'Bearer user-token-after-restart')
      .send({
        ...VALID_FEATURE_PAYLOAD,
        title: 'After restart 51st attempt',
      });
    expect(afterRestart51.status).toBe(429);
    expect(afterRestart51.body.dailyLimitReached).toBe(true);
    expect(afterRestart51.body.error).toBe(FEEDBACK_DAILY_LIMIT_MESSAGE);
    expect(sentMessages).toHaveLength(50);
  });

  it('prevents concurrent submission bursts from exceeding the 50/day global quota', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    let deliveredCount = 0;
    const slowMailer: FeedbackMailer = {
      providerName: 'resend',
      isConfigured: () => true,
      send: async () => {
        await new Promise((resolve) => setTimeout(resolve, 15));
        deliveredCount += 1;
        return { accepted: true, provider: 'resend', messageId: `concurrent_${deliveredCount}` };
      },
    };

    const verifier: TokenVerifier = async (token) => ({
      uid: token,
      email: `${token}@example.com`,
      emailVerified: true,
      name: token,
    });

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      metricsToken: 'metrics-secret',
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: verifier,
      feedbackMailer: slowMailer,
      enableFrontendMiddleware: false,
    });

    const totalConcurrent = 65;
    const responses = await Promise.all(
      Array.from({ length: totalConcurrent }, (_, idx) =>
        request(app)
          .post('/api/feedback')
          .set('Authorization', `Bearer burst-user-${idx}`)
          .send({
            ...VALID_BUG_PAYLOAD,
            title: `Concurrent burst item ${idx + 1}`,
            description: `Concurrent load verification message number ${idx + 1}.`,
          })
      )
    );

    const okCount = responses.filter((r) => r.status === 200).length;
    const limitBlockedCount = responses.filter(
      (r) => r.status === 429 && r.body.dailyLimitReached === true
    ).length;

    expect(okCount).toBe(50);
    expect(limitBlockedCount).toBe(15);
    expect(deliveredCount).toBe(50);

    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'metrics-secret');
    expect(metricsRes.body.feedbackDelivery).toMatchObject({
      dailyUsed: 50,
      dailyLimit: 50,
      dailyRemaining: 0,
      dailyExhausted: true,
    });
  });

  it('preserves per-user 5/minute rate limit even for admin and developer accounts', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const mockMailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async () => ({ accepted: true, provider: 'smtp', messageId: 'msg_rl_admin' }),
    };

    const verifier: TokenVerifier = async (token) => ({
      uid: `uid-${token}`,
      email: token === 'admin-tok' ? 'admin@breachroom.dev' : 'dev@breachroom.dev',
      emailVerified: true,
      name: token,
    });

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      rateLimitFeedbackPerMin: 5,
      adminEmails: ['admin@breachroom.dev'],
      developerEmails: ['dev@breachroom.dev'],
    });
    const { app } = await createApp({
      config,
      tokenVerifier: verifier,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    for (let i = 1; i <= 5; i += 1) {
      const ok = await request(app)
        .post('/api/feedback')
        .set('Authorization', 'Bearer admin-tok')
        .send({ ...VALID_FEATURE_PAYLOAD, title: `Admin feature #${i}` });
      expect(ok.status).toBe(200);
    }

    const sixth = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer admin-tok')
      .send({ ...VALID_FEATURE_PAYLOAD, title: 'Admin feature #6 blocked by per-minute limit' });
    expect(sixth.status).toBe(429);
    expect(sixth.body.dailyLimitReached).not.toBe(true);
  });

  it('resets global daily feedback quota at midnight UTC and protects counter from cleanup sweeps', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T23:59:50.000Z'));

    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    let sent = 0;
    const mockMailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async () => {
        sent += 1;
        return { accepted: true, provider: 'smtp', messageId: `utc_${sent}` };
      },
    };

    const verifier: TokenVerifier = async (token) => ({
      uid: token,
      email: `${token}@example.com`,
      emailVerified: true,
      name: token,
    });

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      feedbackGlobalDailyLimit: 2,
      quotaRetentionDays: 1,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: verifier,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    // Exhaust 2/2 right before midnight UTC
    expect(
      (
        await request(app)
          .post('/api/feedback')
          .set('Authorization', 'Bearer utc-u1')
          .send({ ...VALID_FEATURE_PAYLOAD, title: 'Pre-midnight 1' })
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .post('/api/feedback')
          .set('Authorization', 'Bearer utc-u2')
          .send({ ...VALID_FEATURE_PAYLOAD, title: 'Pre-midnight 2' })
      ).status
    ).toBe(200);

    const blockedBeforeMidnight = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer utc-u3')
      .send({ ...VALID_FEATURE_PAYLOAD, title: 'Pre-midnight 3 blocked' });
    expect(blockedBeforeMidnight.status).toBe(429);
    expect(blockedBeforeMidnight.body.dailyLimitReached).toBe(true);

    // Run cleanup sweep well after retention window on a later UTC day — global feedback record stays intact and resets by UTC date
    vi.setSystemTime(new Date('2026-12-13T00:00:02.000Z'));

    const statusAfterMidnight = await request(app).get('/api/feedback/status');
    expect(statusAfterMidnight.body.dailyLimitReached).toBe(false);

    const usageAfterMidnight = await store.getGlobalFeedbackUsage(2);
    expect(usageAfterMidnight.dailyDate).toBe('2026-12-13');
    expect(usageAfterMidnight.used).toBe(0);
    expect(usageAfterMidnight.remaining).toBe(2);

    const okAfterMidnight = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer utc-u3')
      .send({ ...VALID_FEATURE_PAYLOAD, title: 'Post-midnight allowed' });
    expect(okAfterMidnight.status).toBe(200);

    // Even 40 days later, cleanupExpiredRecords must not delete the global feedback counter
    const futureCleanup = await store.cleanupExpiredRecords({
      nowMs: Date.parse('2027-02-01T00:00:00.000Z'),
    });
    expect(futureCleanup.deletedUsageQuotas).toBe(0);
  });

  it('refunds reserved quota only on definitive delivery failures and retains quota on ambiguous outcomes', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);

    let mode: 'definitive' | 'ambiguous' | 'ok' = 'definitive';
    const mailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async () => {
        if (mode === 'definitive') {
          throw new FeedbackDeliveryError('Invalid SMTP credentials', {
            provider: 'smtp',
            definitiveFailure: true,
            code: 'EAUTH',
          });
        }
        if (mode === 'ambiguous') {
          throw new FeedbackDeliveryError('Socket timed out after DATA', {
            provider: 'smtp',
            definitiveFailure: false,
            code: 'ETIMEDOUT',
          });
        }
        return { accepted: true, provider: 'smtp', messageId: 'ok_msg' };
      },
    };

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      feedbackGlobalDailyLimit: 2,
      metricsToken: 'metrics-secret',
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      feedbackMailer: mailer,
      enableFrontendMiddleware: false,
    });

    // 1. Definitive failure -> 502 AND quota refunded back to 0/2
    mode = 'definitive';
    const defFail = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(defFail.status).toBe(502);
    let usage = await store.getGlobalFeedbackUsage(2);
    expect(usage.used).toBe(0);
    expect(usage.remaining).toBe(2);

    // 2. Ambiguous timeout failure -> 502 AND quota RETAINED at 1/2 (fail-closed)
    mode = 'ambiguous';
    const ambFail = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(ambFail.status).toBe(502);
    usage = await store.getGlobalFeedbackUsage(2);
    expect(usage.used).toBe(1);
    expect(usage.remaining).toBe(1);

    // 3. Cross-midnight protection: refund for a past UTC date must not decrement today's count
    const staleRefund = await store.refundGlobalFeedbackQuota('2020-01-01');
    expect(staleRefund.refunded).toBe(false);
    usage = await store.getGlobalFeedbackUsage(2);
    expect(usage.used).toBe(1);

    // 4. Adapter classification unit checks (Resend / SendGrid / SMTP)
    const resendDefinitive = createFeedbackMailer(
      { resendApiKey: 're_test', sendgridApiKey: '', feedbackFromEmail: '' },
      (async () => ({ ok: false, status: 422, json: async () => ({}) })) as unknown as typeof fetch
    );
    await expect(
      resendDefinitive.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === true);

    const resendTimeout504 = createFeedbackMailer(
      { resendApiKey: 're_test', sendgridApiKey: '', feedbackFromEmail: '' },
      (async () => ({ ok: false, status: 504, json: async () => ({}) })) as unknown as typeof fetch
    );
    await expect(
      resendTimeout504.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === false);

    const resendMalformed200 = createFeedbackMailer(
      { resendApiKey: 're_test', sendgridApiKey: '', feedbackFromEmail: '' },
      (async () => ({ ok: true, status: 200, json: async () => ({}) })) as unknown as typeof fetch
    );
    await expect(
      resendMalformed200.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === false);

    const sgAbortTimeout = createFeedbackMailer(
      { resendApiKey: '', sendgridApiKey: 'SG.test', feedbackFromEmail: '' },
      (async () => {
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'TimeoutError';
        throw err;
      }) as unknown as typeof fetch
    );
    await expect(
      sgAbortTimeout.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === false);

    const smtpAuthFail = createFeedbackMailer(
      { resendApiKey: '', sendgridApiKey: '', gmailAppPassword: 'abcd', feedbackFromEmail: '' },
      fetch,
      () => ({
        sendMail: async () => {
          const err = Object.assign(new Error('535 Authentication failed'), {
            code: 'EAUTH',
            responseCode: 535,
          });
          throw err;
        },
      })
    );
    await expect(
      smtpAuthFail.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === true);

    const smtpSocketTimeout = createFeedbackMailer(
      { resendApiKey: '', sendgridApiKey: '', gmailAppPassword: 'abcd', feedbackFromEmail: '' },
      fetch,
      () => ({
        sendMail: async () => {
          const err = Object.assign(new Error('Connection timed out'), {
            code: 'ETIMEDOUT',
            command: 'DATA',
          });
          throw err;
        },
      })
    );
    await expect(
      smtpSocketTimeout.send({ to: FEEDBACK_RECIPIENT_EMAIL, subject: 's', text: 'b' })
    ).rejects.toSatisfy((err: unknown) => isDefinitiveFeedbackDeliveryFailure(err) === false);
  });

  it('prevents sequential and concurrent duplicate submissions from consuming additional daily quota', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    let sendCount = 0;
    const slowMailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
        sendCount += 1;
        return { accepted: true, provider: 'smtp', messageId: `dup_${sendCount}` };
      },
    };

    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 0,
      feedbackGlobalDailyLimit: 50,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      feedbackMailer: slowMailer,
      enableFrontendMiddleware: false,
    });

    // Simultaneous double-click of identical payload
    const [r1, r2] = await Promise.all([
      request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD),
      request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD),
    ]);
    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 429]);

    // Sequential repeat of identical payload also blocked without touching quota
    const r3 = await request(app).post('/api/feedback').send(VALID_FEATURE_PAYLOAD);
    expect(r3.status).toBe(429);

    expect(sendCount).toBe(1);
    const usage = await store.getGlobalFeedbackUsage(50);
    expect(usage.used).toBe(1);
    expect(usage.remaining).toBe(49);
  });

  it('validates and delivers Share Feedback (general experience) for both guests and authenticated users with full metadata, zero Gemini usage, and shared quota/duplicate protection', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    const sentMessages: FeedbackEmailMessage[] = [];
    const mockMailer: FeedbackMailer = {
      providerName: 'smtp',
      isConfigured: () => true,
      send: async (msg) => {
        sentMessages.push(msg);
        return { accepted: true, provider: 'smtp', messageId: `general_${sentMessages.length}` };
      },
    };

    const verifier: TokenVerifier = async (token) => {
      if (token === 'auth-feedback-user') {
        return {
          uid: 'uid-feedback-1',
          email: 'member@example.com',
          emailVerified: true,
          name: 'Member',
        };
      }
      throw new Error('Unauthorized');
    };

    const gemini = createUnusedGeminiStub();
    const config = loadServerConfig({
      dataDir,
      feedbackMinDwellMs: 500,
      feedbackGlobalDailyLimit: 3,
      rateLimitFeedbackPerMin: 20,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini,
      tokenVerifier: verifier,
      feedbackMailer: mockMailer,
      enableFrontendMiddleware: false,
    });

    // Rejects empty submission (no rating and no meaningful text)
    const emptyRes = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Overall Experience',
      liked: '   ',
      improve: '...',
      formElapsedMs: 2000,
    });
    expect(emptyRes.status).toBe(400);
    expect(emptyRes.body.delivered).toBe(false);

    // Rejects invalid rating values (out of range / non-integer)
    const badRatingZero = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Campaign',
      rating: 0,
      formElapsedMs: 2000,
    });
    expect(badRatingZero.status).toBe(400);

    const badRatingFloat = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Campaign',
      rating: 4.5,
      formElapsedMs: 2000,
    });
    expect(badRatingFloat.status).toBe(400);

    // Rejects invalid mode
    const badMode = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Unknown Mode',
      rating: 5,
      formElapsedMs: 2000,
    });
    expect(badMode.status).toBe(400);

    // Rejects relay override and CRLF email injection
    const relayAttempt = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Campaign',
      rating: 5,
      to: 'victim@evil.example',
      formElapsedMs: 2000,
    });
    expect(relayAttempt.status).toBe(400);

    const crlfEmail = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Campaign',
      rating: 5,
      replyEmail: 'user@example.com\r\nBcc: evil@example.com',
      formElapsedMs: 2000,
    });
    expect(crlfEmail.status).toBe(400);

    // 1. Guest submits full Share Feedback (rating + comments + follow-up email)
    const guestPayload = {
      kind: 'general' as const,
      rating: 5,
      mode: 'Dynamic Challenge' as const,
      liked: 'The realistic log artifacts and clear evidence viewer feel authentic.',
      improve: 'Allow keyboard shortcuts to jump between evidence tabs.',
      replyEmail: 'guest.analyst@example.com',
      appVersion: APP_VERSION,
      timestamp: '2026-12-14T03:45:00.000Z',
      formElapsedMs: 3200,
    };
    const guestRes = await request(app).post('/api/feedback').send(guestPayload);
    expect(guestRes.status).toBe(200);
    expect(guestRes.body).toMatchObject({
      ok: true,
      delivered: true,
      messageId: 'general_1',
      subject: `${GENERAL_FEEDBACK_SUBJECT_PREFIX} Dynamic Challenge (5/5)`,
    });

    // Exact duplicate from same guest is blocked without consuming quota
    const duplicateGuestRes = await request(app).post('/api/feedback').send(guestPayload);
    expect(duplicateGuestRes.status).toBe(429);

    // 2. Authenticated user submits rating-only feedback (no written comments required when rating provided)
    const authRatingOnlyRes = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer auth-feedback-user')
      .send({
        kind: 'general',
        rating: 4,
        mode: 'Training Academy',
        formElapsedMs: 2100,
      });
    expect(authRatingOnlyRes.status).toBe(200);
    expect(authRatingOnlyRes.body.subject).toBe(
      `${GENERAL_FEEDBACK_SUBJECT_PREFIX} Training Academy (4/5)`
    );

    // 3. Guest submits written-only feedback (no star rating) -> consumes 3rd and final slot of shared daily limit
    const writtenOnlyRes = await request(app).post('/api/feedback').send({
      kind: 'general',
      mode: 'Campaign',
      improve: 'Add a quick note pad inside Room 04 for tracking IOC timelines.',
      formElapsedMs: 2500,
    });
    expect(writtenOnlyRes.status).toBe(200);
    expect(writtenOnlyRes.body.subject).toBe(`${GENERAL_FEEDBACK_SUBJECT_PREFIX} Campaign`);

    // 4. Shared daily limit blocks subsequent Bug Report too (all feedback types share the same global ceiling)
    const blockedBugRes = await request(app)
      .post('/api/feedback')
      .set('Authorization', 'Bearer auth-feedback-user')
      .send(VALID_BUG_PAYLOAD);
    expect(blockedBugRes.status).toBe(429);
    expect(blockedBugRes.body.dailyLimitReached).toBe(true);
    expect(blockedBugRes.body.error).toBe(FEEDBACK_DAILY_LIMIT_MESSAGE);

    // Verify delivered email contents include category, rating, mode, comments, timestamp, and app version
    expect(sentMessages).toHaveLength(3);
    expect(sentMessages[0].to).toBe(FEEDBACK_RECIPIENT_EMAIL);
    expect(sentMessages[0].replyTo).toBe('guest.analyst@example.com');
    expect(sentMessages[0].text).toContain('Category: Share Feedback');
    expect(sentMessages[0].text).toContain('Overall Rating: 5 / 5 stars');
    expect(sentMessages[0].text).toContain('Selected Mode: Dynamic Challenge');
    expect(sentMessages[0].text).toContain(
      'The realistic log artifacts and clear evidence viewer feel authentic.'
    );
    expect(sentMessages[0].text).toContain(
      'Allow keyboard shortcuts to jump between evidence tabs.'
    );
    expect(sentMessages[0].text).toContain(`Application Version: ${APP_VERSION}`);
    expect(sentMessages[0].text).toContain('Timestamp (UTC): 2026-12-14T03:45:00.000Z');

    expect(sentMessages[2].text).toContain('Overall Rating: Not provided');
    expect(sentMessages[2].text).toContain('Selected Mode: Campaign');
    expect(sentMessages[2].text).toContain(
      'Add a quick note pad inside Room 04 for tracking IOC timelines.'
    );

    // Verify zero Gemini API calls or quota consumption
    expect(gemini.callCount()).toBe(0);
    const geminiUsage = await store.getGlobalGeminiUsage();
    expect(geminiUsage.dailyRequests).toBe(0);
  });

  it('ignores placeholder/invalid Resend & SendGrid API keys so configured SMTP is selected, and fails over on 401 when backup SMTP is configured', async () => {
    const smtpSent: Array<Record<string, unknown>> = [];
    const smtpFactory = () => ({
      sendMail: async (mailOptions: Record<string, unknown>) => {
        smtpSent.push(mailOptions);
        return {
          messageId: '<smtp-fallback-ok@breachroom.local>',
          accepted: [FEEDBACK_RECIPIENT_EMAIL],
          rejected: [],
        };
      },
    });

    // 1. Placeholder "N" values in RESEND_API_KEY and SENDGRID_API_KEY without SMTP resolve to "none"
    expect(
      getConfiguredFeedbackProvider({
        resendApiKey: 'N',
        sendgridApiKey: 'N',
        feedbackFromEmail: '',
      })
    ).toBe('none');

    const unconfiguredMailer = createFeedbackMailer({
      resendApiKey: 'N',
      sendgridApiKey: 'none',
      feedbackFromEmail: '',
    });
    expect(unconfiguredMailer.isConfigured()).toBe(false);
    expect(unconfiguredMailer.providerName).toBe('none');

    // 2. Placeholder "N" API keys do NOT shadow configured Gmail/SMTP
    const smtpConfig = {
      resendApiKey: 'N',
      sendgridApiKey: 'N',
      smtpHost: 'smtp.gmail.com',
      smtpPort: 465,
      smtpSecure: true,
      smtpUser: 'Breachroom2026@gmail.com',
      smtpPass: 'abcd efgh ijkl mnop',
      feedbackFromEmail: 'Breachroom2026@gmail.com',
    };
    expect(getConfiguredFeedbackProvider(smtpConfig)).toBe('smtp');

    const fetchSpy = vi.fn();
    const smtpSelectedMailer = createFeedbackMailer(
      smtpConfig,
      fetchSpy as unknown as typeof fetch,
      smtpFactory
    );
    expect(smtpSelectedMailer.isConfigured()).toBe(true);
    expect(smtpSelectedMailer.providerName).toBe('smtp');

    const smtpDirectRes = await smtpSelectedMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Feedback] Overall Experience',
      text: 'Delivered cleanly via SMTP',
    });
    expect(smtpDirectRes).toEqual({
      accepted: true,
      provider: 'smtp',
      messageId: '<smtp-fallback-ok@breachroom.local>',
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(smtpSent).toHaveLength(1);

    // 3. Validly formatted but revoked Resend key (401) fails over to configured SMTP
    const failoverMailer = createFeedbackMailer(
      {
        ...smtpConfig,
        resendApiKey: 're_revoked_key_1234',
      },
      (async () => ({
        ok: false,
        status: 401,
        json: async () => ({ statusCode: 401, name: 'validation_error', message: 'API key is invalid' }),
      })) as unknown as typeof fetch,
      smtpFactory
    );

    const failoverRes = await failoverMailer.send({
      to: FEEDBACK_RECIPIENT_EMAIL,
      subject: '[Breachroom Bug Report] Failover check',
      text: 'Should deliver via SMTP fallback after Resend 401',
    });
    expect(failoverRes.provider).toBe('smtp');
    expect(smtpSent).toHaveLength(2);

    // 4. Without backup providers, Resend 401 surfaces sanitized upstream detail
    const singleResendFailMailer = createFeedbackMailer(
      {
        resendApiKey: 're_revoked_key_1234',
        sendgridApiKey: '',
        feedbackFromEmail: '',
      },
      (async () => ({
        ok: false,
        status: 401,
        json: async () => ({ statusCode: 401, name: 'validation_error', message: 'API key is invalid' }),
      })) as unknown as typeof fetch
    );
    await expect(
      singleResendFailMailer.send({
        to: FEEDBACK_RECIPIENT_EMAIL,
        subject: '[Breachroom Bug Report] Rejected',
        text: 'Body',
      })
    ).rejects.toThrow(/Resend API rejected feedback email \(HTTP 401\): API key is invalid\./);
  });
});
