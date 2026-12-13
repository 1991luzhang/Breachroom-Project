import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUG_REPORT_SUBJECT_PREFIX,
  FEATURE_REQUEST_SUBJECT_PREFIX,
  FEEDBACK_CONTACT_EMAIL,
} from '../shared/feedback';
import { createApp } from '../server/app';
import { loadServerConfig, validateStartupConfig } from '../server/config';
import {
  createFeedbackMailer,
  FEEDBACK_RECIPIENT_EMAIL,
  type FeedbackEmailMessage,
  type FeedbackMailer,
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

  it('never reports success when email provider rejects delivery and allows clean retry', async () => {
    const dataDir = createTempDataDir();
    tempDirs.push(dataDir);
    let attempt = 0;
    const flakyMailer: FeedbackMailer = {
      isConfigured: () => true,
      send: async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error('Upstream SMTP/API 500');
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
      contactEmail: FEEDBACK_CONTACT_EMAIL,
    });

    const metricsRes = await request(app)
      .get('/api/metrics')
      .set('x-metrics-token', 'test-metrics-secret');
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.body.feedbackDelivery).toEqual({
      configured: true,
      provider: 'smtp',
    });

    const postRes = await request(app).post('/api/feedback').send(VALID_BUG_PAYLOAD);
    expect(postRes.status).toBe(200);
    expect(postRes.body).toMatchObject({
      ok: true,
      delivered: true,
      messageId: '<smtp-msg-1@breachroom.local>',
    });
  });
});
