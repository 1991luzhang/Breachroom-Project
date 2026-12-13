import crypto from 'crypto';
import nodemailer from 'nodemailer';
import {
  APP_VERSION,
  buildFeedbackSubject,
  FEEDBACK_CONTACT_EMAIL,
  FEEDBACK_LIMITS,
  type FeedbackDiagnostics,
  type FeedbackKind,
  type FeedbackSubmissionPayload,
  formatFeedbackPlainText,
  stripSingleLineControls,
} from '../shared/feedback';
import type { ServerConfig } from './config';

// Hardcoded recipient prevents the endpoint from ever being abused as an open email relay.
export const FEEDBACK_RECIPIENT_EMAIL = FEEDBACK_CONTACT_EMAIL;

const FORBIDDEN_RELAY_FIELDS = new Set([
  'to',
  'recipient',
  'recipients',
  'cc',
  'bcc',
  'from',
  'sender',
  'headers',
  'smtp',
]);

const EMAIL_PATTERN = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/;
const URL_PATTERN = /\bhttps?:\/\/\S+/gi;

const SENSITIVE_PATTERNS: RegExp[] = [
  /AIza[0-9A-Za-z_-]{20,}/g,
  /Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bSG\.[A-Za-z0-9._-]{16,}\b/g,
  /\bre_[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
];

export class FeedbackValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'FeedbackValidationError';
    this.status = status;
  }
}

export interface FeedbackEmailMessage {
  to: typeof FEEDBACK_RECIPIENT_EMAIL;
  subject: string;
  text: string;
  replyTo?: string;
}

export type FeedbackProviderName = 'resend' | 'sendgrid' | 'smtp' | 'custom' | 'none';

export interface FeedbackDeliveryResult {
  accepted: true;
  provider: 'resend' | 'sendgrid' | 'smtp' | 'custom';
  messageId: string;
}

export interface FeedbackMailer {
  providerName?: FeedbackProviderName;
  isConfigured(): boolean;
  send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult>;
}

export type FeedbackMailerConfig = Pick<
  ServerConfig,
  'resendApiKey' | 'sendgridApiKey' | 'feedbackFromEmail'
> &
  Partial<
    Pick<
      ServerConfig,
      | 'smtpHost'
      | 'smtpPort'
      | 'smtpSecure'
      | 'smtpUser'
      | 'smtpPass'
      | 'smtpAllowInsecure'
      | 'gmailUser'
      | 'gmailAppPassword'
    >
  >;

export interface SmtpSendResult {
  messageId?: string;
  accepted?: unknown[];
  rejected?: unknown[];
}

export interface SmtpTransporterLike {
  sendMail(mailOptions: Record<string, unknown>): Promise<SmtpSendResult>;
}

export type SmtpTransporterFactory = (
  options: Record<string, unknown>
) => SmtpTransporterLike;

function sanitizeMultilineText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function redactSensitiveTokens(value: string): string {
  let output = value;
  for (const pattern of SENSITIVE_PATTERNS) {
    output = output.replace(pattern, '[REDACTED]');
  }
  return output;
}

function sanitizeDiagnosticField(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = stripSingleLineControls(redactSensitiveTokens(value)).slice(
    0,
    FEEDBACK_LIMITS.diagnosticFieldMax
  );
  return cleaned || fallback;
}

function sanitizeDiagnostics(raw: unknown): FeedbackDiagnostics {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const rawTs = typeof obj.timestamp === 'string' ? obj.timestamp.trim() : '';
  const parsedTs = rawTs && !Number.isNaN(Date.parse(rawTs)) ? new Date(rawTs).toISOString() : new Date().toISOString();

  return {
    appVersion: sanitizeDiagnosticField(obj.appVersion, APP_VERSION),
    currentPage: sanitizeDiagnosticField(obj.currentPage, 'Unknown'),
    mode: sanitizeDiagnosticField(obj.mode, 'Home'),
    roomOrChallengeId: sanitizeDiagnosticField(obj.roomOrChallengeId, 'None'),
    browser: sanitizeDiagnosticField(obj.browser, 'Unknown'),
    os: sanitizeDiagnosticField(obj.os, 'Unknown'),
    timestamp: parsedTs,
  };
}

function countUrls(text: string): number {
  const matches = text.match(URL_PATTERN);
  return matches ? matches.length : 0;
}

export function validateAndSanitizeFeedbackPayload(
  rawBody: unknown,
  options: { minDwellMs?: number } = {}
): {
  payload: FeedbackSubmissionPayload;
  subject: string;
  text: string;
  replyTo?: string;
  fingerprint: string;
} {
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    throw new FeedbackValidationError('Feedback payload must be a JSON object.');
  }

  const body = rawBody as Record<string, unknown>;

  for (const key of Object.keys(body)) {
    if (FORBIDDEN_RELAY_FIELDS.has(key.toLowerCase())) {
      throw new FeedbackValidationError('Custom email recipient or routing headers are not permitted.');
    }
  }

  // Honeypot spam trap: real users leave this field blank.
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    throw new FeedbackValidationError('Submission rejected by spam protection.');
  }

  const minDwellMs = options.minDwellMs ?? 0;
  if (minDwellMs > 0 && body.formElapsedMs !== undefined) {
    const elapsed = Number(body.formElapsedMs);
    if (!Number.isFinite(elapsed) || elapsed < minDwellMs) {
      throw new FeedbackValidationError(
        'Please review your feedback before submitting.'
      );
    }
  }

  const kind: FeedbackKind | null =
    body.kind === 'bug' || body.kind === 'feature' ? body.kind : null;
  if (!kind) {
    throw new FeedbackValidationError('Feedback kind must be "bug" or "feature".');
  }

  if (typeof body.title !== 'string') {
    throw new FeedbackValidationError('Title is required.');
  }
  const rawTitle = stripSingleLineControls(body.title);
  if (rawTitle.length < FEEDBACK_LIMITS.titleMin) {
    throw new FeedbackValidationError(
      `Title must be at least ${FEEDBACK_LIMITS.titleMin} characters.`
    );
  }
  if (rawTitle.length > FEEDBACK_LIMITS.titleMax) {
    throw new FeedbackValidationError(
      `Title must be ${FEEDBACK_LIMITS.titleMax} characters or fewer.`
    );
  }

  if (typeof body.description !== 'string') {
    throw new FeedbackValidationError('Description is required.');
  }
  const rawDesc = sanitizeMultilineText(body.description, FEEDBACK_LIMITS.descriptionMax + 1);
  if (rawDesc.length < FEEDBACK_LIMITS.descriptionMin) {
    throw new FeedbackValidationError(
      `Description must be at least ${FEEDBACK_LIMITS.descriptionMin} characters.`
    );
  }
  if (rawDesc.length > FEEDBACK_LIMITS.descriptionMax) {
    throw new FeedbackValidationError(
      `Description must be ${FEEDBACK_LIMITS.descriptionMax} characters or fewer.`
    );
  }

  let replyEmail: string | undefined;
  if (body.replyEmail !== undefined && body.replyEmail !== null && String(body.replyEmail).trim() !== '') {
    if (typeof body.replyEmail !== 'string') {
      throw new FeedbackValidationError('Reply email must be a valid email address.');
    }
    if (/[\r\n]/.test(body.replyEmail)) {
      throw new FeedbackValidationError('Reply email contains invalid characters.');
    }
    const trimmedEmail = body.replyEmail.trim();
    if (trimmedEmail.length > FEEDBACK_LIMITS.replyEmailMax || !EMAIL_PATTERN.test(trimmedEmail)) {
      throw new FeedbackValidationError('Please enter a valid optional reply email address.');
    }
    replyEmail = trimmedEmail;
  }

  let sanitizedPayload: FeedbackSubmissionPayload;
  let combinedBodyText = `${rawTitle}\n${rawDesc}`;

  if (kind === 'bug') {
    if (typeof body.stepsToReproduce !== 'string') {
      throw new FeedbackValidationError('Steps to reproduce are required.');
    }
    const stepsToReproduce = sanitizeMultilineText(
      body.stepsToReproduce,
      FEEDBACK_LIMITS.stepsToReproduceMax + 1
    );
    if (stepsToReproduce.length < FEEDBACK_LIMITS.stepsToReproduceMin) {
      throw new FeedbackValidationError(
        `Steps to reproduce must be at least ${FEEDBACK_LIMITS.stepsToReproduceMin} characters.`
      );
    }
    if (stepsToReproduce.length > FEEDBACK_LIMITS.stepsToReproduceMax) {
      throw new FeedbackValidationError(
        `Steps to reproduce must be ${FEEDBACK_LIMITS.stepsToReproduceMax} characters or fewer.`
      );
    }

    const expectedBehavior = sanitizeMultilineText(
      body.expectedBehavior ?? '',
      FEEDBACK_LIMITS.expectedBehaviorMax + 1
    );
    if (expectedBehavior.length > FEEDBACK_LIMITS.expectedBehaviorMax) {
      throw new FeedbackValidationError(
        `Expected behavior must be ${FEEDBACK_LIMITS.expectedBehaviorMax} characters or fewer.`
      );
    }

    const actualBehavior = sanitizeMultilineText(
      body.actualBehavior ?? '',
      FEEDBACK_LIMITS.actualBehaviorMax + 1
    );
    if (actualBehavior.length > FEEDBACK_LIMITS.actualBehaviorMax) {
      throw new FeedbackValidationError(
        `Actual behavior must be ${FEEDBACK_LIMITS.actualBehaviorMax} characters or fewer.`
      );
    }

    const diagnostics = sanitizeDiagnostics(body.diagnostics);
    combinedBodyText += `\n${stepsToReproduce}\n${expectedBehavior}\n${actualBehavior}`;

    sanitizedPayload = {
      kind: 'bug',
      title: rawTitle,
      description: rawDesc,
      stepsToReproduce,
      expectedBehavior,
      actualBehavior,
      ...(replyEmail ? { replyEmail } : {}),
      diagnostics,
    };
  } else {
    if (typeof body.usefulness !== 'string') {
      throw new FeedbackValidationError('Please explain why this feature would be useful.');
    }
    const usefulness = sanitizeMultilineText(
      body.usefulness,
      FEEDBACK_LIMITS.usefulnessMax + 1
    );
    if (usefulness.length < FEEDBACK_LIMITS.usefulnessMin) {
      throw new FeedbackValidationError(
        `Usefulness explanation must be at least ${FEEDBACK_LIMITS.usefulnessMin} characters.`
      );
    }
    if (usefulness.length > FEEDBACK_LIMITS.usefulnessMax) {
      throw new FeedbackValidationError(
        `Usefulness explanation must be ${FEEDBACK_LIMITS.usefulnessMax} characters or fewer.`
      );
    }

    combinedBodyText += `\n${usefulness}`;

    sanitizedPayload = {
      kind: 'feature',
      title: rawTitle,
      description: rawDesc,
      usefulness,
      ...(replyEmail ? { replyEmail } : {}),
    };
  }

  if (countUrls(combinedBodyText) > FEEDBACK_LIMITS.maxUrlsInBody) {
    throw new FeedbackValidationError(
      `Feedback contains too many links (maximum ${FEEDBACK_LIMITS.maxUrlsInBody}).`
    );
  }

  const subject = buildFeedbackSubject(sanitizedPayload.kind, sanitizedPayload.title);
  const text = formatFeedbackPlainText(sanitizedPayload);
  const fingerprint = crypto
    .createHash('sha256')
    .update(`${sanitizedPayload.kind}|${rawTitle.toLowerCase()}|${rawDesc.toLowerCase()}`)
    .digest('hex')
    .slice(0, 32);

  return {
    payload: sanitizedPayload,
    subject,
    text,
    replyTo: replyEmail,
    fingerprint,
  };
}

export class FeedbackDuplicateGuard {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;

  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  private prune(now: number): void {
    for (const [key, expiresAt] of this.entries.entries()) {
      if (expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }

  isDuplicate(actorKey: string, fingerprint: string, now = Date.now()): boolean {
    this.prune(now);
    const existing = this.entries.get(`${actorKey}:${fingerprint}`);
    return Boolean(existing && existing > now);
  }

  record(actorKey: string, fingerprint: string, now = Date.now()): void {
    this.prune(now);
    this.entries.set(`${actorKey}:${fingerprint}`, now + this.ttlMs);
  }
}

interface ResolvedSmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user: string;
  pass: string;
  fromAddress: string;
}

function resolveSmtpSettings(config: FeedbackMailerConfig): ResolvedSmtpSettings | null {
  const gmailPass = (config.gmailAppPassword || '').replace(/\s+/g, '').trim();
  const gmailUser = (config.gmailUser || '').trim() || (gmailPass ? FEEDBACK_RECIPIENT_EMAIL : '');
  const smtpHost = stripSingleLineControls(config.smtpHost || '');
  const smtpUser = stripSingleLineControls(config.smtpUser || '');
  const smtpPass = config.smtpPass || '';
  const explicitFrom = stripSingleLineControls(config.feedbackFromEmail || '');

  if (smtpHost) {
    // Allow authenticated SMTP or internal relay explicitly configured via SMTP_HOST
    if ((smtpUser && !smtpPass) || (!smtpUser && smtpPass)) {
      return null;
    }
    const port =
      typeof config.smtpPort === 'number' && Number.isInteger(config.smtpPort) && config.smtpPort >= 1 && config.smtpPort <= 65535
        ? config.smtpPort
        : config.smtpSecure === false
          ? 587
          : 465;
    const secure = config.smtpSecure !== undefined ? Boolean(config.smtpSecure) : port === 465;
    const allowInsecure = Boolean(config.smtpAllowInsecure);
    const defaultFromEmail = EMAIL_PATTERN.test(smtpUser) ? smtpUser : FEEDBACK_RECIPIENT_EMAIL;
    const fromAddress = explicitFrom || `Breachroom Feedback <${defaultFromEmail}>`;

    return {
      host: smtpHost,
      port,
      secure,
      requireTLS: !secure && !allowInsecure,
      user: smtpUser,
      pass: smtpPass,
      fromAddress,
    };
  }

  if (gmailPass && EMAIL_PATTERN.test(gmailUser)) {
    const fromAddress = explicitFrom || `Breachroom Feedback <${gmailUser}>`;
    return {
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      requireTLS: true,
      user: gmailUser,
      pass: gmailPass,
      fromAddress,
    };
  }

  return null;
}

export function getConfiguredFeedbackProvider(config: FeedbackMailerConfig): FeedbackProviderName {
  if ((config.resendApiKey || '').trim()) return 'resend';
  if ((config.sendgridApiKey || '').trim()) return 'sendgrid';
  if (resolveSmtpSettings(config)) return 'smtp';
  return 'none';
}

export function createFeedbackMailer(
  config: FeedbackMailerConfig,
  fetchImpl: typeof fetch = fetch,
  smtpFactory: SmtpTransporterFactory = (options) =>
    nodemailer.createTransport(options as Parameters<typeof nodemailer.createTransport>[0])
): FeedbackMailer {
  const resendKey = (config.resendApiKey || '').trim();
  const sendgridKey = (config.sendgridApiKey || '').trim();
  const explicitFrom = stripSingleLineControls(config.feedbackFromEmail || '');
  const apiFromAddress = explicitFrom || 'Breachroom Feedback <onboarding@resend.dev>';

  if (resendKey) {
    return {
      providerName: 'resend',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        const res = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: apiFromAddress,
            to: [FEEDBACK_RECIPIENT_EMAIL],
            subject: stripSingleLineControls(message.subject),
            text: message.text,
            ...(message.replyTo ? { reply_to: stripSingleLineControls(message.replyTo) } : {}),
          }),
          signal: AbortSignal.timeout(10_000),
        });

        const payload = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
        if (!res.ok || !payload.id) {
          throw new Error(`Resend API rejected feedback email (HTTP ${res.status}).`);
        }

        return {
          accepted: true,
          provider: 'resend',
          messageId: String(payload.id),
        };
      },
    };
  }

  if (sendgridKey) {
    const emailMatch = apiFromAddress.match(/<([^>]+)>/);
    const parsedFromEmail = emailMatch ? emailMatch[1].trim() : apiFromAddress;
    const parsedFromName = emailMatch ? apiFromAddress.replace(/<[^>]+>/, '').trim() : 'Breachroom Feedback';

    return {
      providerName: 'sendgrid',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        const res = await fetchImpl('https://api.sendgrid.com/v3/mail/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sendgridKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            personalizations: [
              {
                to: [{ email: FEEDBACK_RECIPIENT_EMAIL }],
              },
            ],
            from: {
              email: parsedFromEmail,
              name: parsedFromName || 'Breachroom Feedback',
            },
            subject: stripSingleLineControls(message.subject),
            content: [{ type: 'text/plain', value: message.text }],
            ...(message.replyTo
              ? { reply_to: { email: stripSingleLineControls(message.replyTo) } }
              : {}),
          }),
          signal: AbortSignal.timeout(10_000),
        });

        if (!res.ok) {
          throw new Error(`SendGrid API rejected feedback email (HTTP ${res.status}).`);
        }

        const messageId = res.headers.get('x-message-id')?.trim() || crypto.randomUUID();
        return {
          accepted: true,
          provider: 'sendgrid',
          messageId,
        };
      },
    };
  }

  const smtp = resolveSmtpSettings(config);
  if (smtp) {
    const transporter = smtpFactory({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      requireTLS: smtp.requireTLS,
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 10_000,
      ...(smtp.user
        ? {
            auth: {
              user: smtp.user,
              pass: smtp.pass,
            },
          }
        : {}),
    });

    return {
      providerName: 'smtp',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        const info = await transporter.sendMail({
          from: smtp.fromAddress,
          to: FEEDBACK_RECIPIENT_EMAIL,
          subject: stripSingleLineControls(message.subject),
          text: message.text,
          ...(message.replyTo ? { replyTo: stripSingleLineControls(message.replyTo) } : {}),
        });

        const acceptedList = Array.isArray(info.accepted)
          ? info.accepted.map((v) => String(v).toLowerCase())
          : [];
        const rejectedList = Array.isArray(info.rejected)
          ? info.rejected.map((v) => String(v).toLowerCase())
          : [];

        if (
          acceptedList.length === 0 ||
          rejectedList.includes(FEEDBACK_RECIPIENT_EMAIL.toLowerCase())
        ) {
          throw new Error('SMTP server did not accept the feedback recipient.');
        }

        return {
          accepted: true,
          provider: 'smtp',
          messageId: (typeof info.messageId === 'string' && info.messageId.trim()) || crypto.randomUUID(),
        };
      },
    };
  }

  return {
    providerName: 'none',
    isConfigured: () => false,
    async send(): Promise<FeedbackDeliveryResult> {
      throw new Error('Direct email delivery is not configured.');
    },
  };
}
