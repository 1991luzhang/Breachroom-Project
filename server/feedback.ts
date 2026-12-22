import crypto from 'crypto';
import nodemailer from 'nodemailer';
import {
  APP_VERSION,
  FEEDBACK_CONTACT_EMAIL,
  FEEDBACK_LIMITS,
  type FeedbackDiagnostics,
  type FeedbackKind,
  type FeedbackSubmissionPayload,
  formatFeedbackPlainText,
  getFeedbackSubmissionSubject,
  hasMeaningfulFeedbackText,
  isFeedbackExperienceMode,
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

export type FeedbackProviderName = 'resend' | 'sendgrid' | 'smtp' | 'custom' | 'none';

export class FeedbackDeliveryError extends Error {
  readonly provider: FeedbackProviderName;
  readonly definitiveFailure: boolean;
  readonly statusCode?: number;
  readonly code?: string;

  constructor(
    message: string,
    options: {
      provider: FeedbackProviderName;
      definitiveFailure: boolean;
      statusCode?: number;
      code?: string;
      cause?: unknown;
    }
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'FeedbackDeliveryError';
    this.provider = options.provider;
    this.definitiveFailure = options.definitiveFailure;
    this.statusCode = options.statusCode;
    this.code = options.code;
  }
}

export function isDefinitiveFeedbackDeliveryFailure(err: unknown): boolean {
  if (err instanceof FeedbackDeliveryError) {
    return err.definitiveFailure === true;
  }
  if (
    err &&
    typeof err === 'object' &&
    'definitiveFailure' in err &&
    (err as { definitiveFailure?: unknown }).definitiveFailure === true
  ) {
    return true;
  }
  // Fail-closed: treat ambiguous/unknown errors as non-refundable so daily quota cannot be exceeded.
  return false;
}

export interface FeedbackEmailMessage {
  to: typeof FEEDBACK_RECIPIENT_EMAIL;
  subject: string;
  text: string;
  replyTo?: string;
}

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
    body.kind === 'bug' || body.kind === 'feature' || body.kind === 'general' ? body.kind : null;
  if (!kind) {
    throw new FeedbackValidationError('Feedback kind must be "bug", "feature", or "general".');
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
  let combinedBodyText = '';
  let fingerprintSource = '';

  if (kind === 'general') {
    if (!isFeedbackExperienceMode(body.mode)) {
      throw new FeedbackValidationError(
        'Please select a valid mode (Training Academy, Dynamic Challenge, Campaign, or Overall Experience).'
      );
    }

    let rating: number | undefined;
    if (body.rating !== undefined && body.rating !== null) {
      if (
        typeof body.rating !== 'number' ||
        !Number.isInteger(body.rating) ||
        body.rating < 1 ||
        body.rating > 5
      ) {
        throw new FeedbackValidationError('Overall rating must be an integer between 1 and 5.');
      }
      rating = body.rating;
    }

    if (body.liked !== undefined && body.liked !== null && typeof body.liked !== 'string') {
      throw new FeedbackValidationError('Feedback comments must be plain text.');
    }
    if (body.improve !== undefined && body.improve !== null && typeof body.improve !== 'string') {
      throw new FeedbackValidationError('Feedback comments must be plain text.');
    }

    const liked = sanitizeMultilineText(body.liked ?? '', FEEDBACK_LIMITS.generalCommentMax + 1);
    if (liked.length > FEEDBACK_LIMITS.generalCommentMax) {
      throw new FeedbackValidationError(
        `"What did you like?" must be ${FEEDBACK_LIMITS.generalCommentMax} characters or fewer.`
      );
    }

    const improve = sanitizeMultilineText(
      body.improve ?? '',
      FEEDBACK_LIMITS.generalCommentMax + 1
    );
    if (improve.length > FEEDBACK_LIMITS.generalCommentMax) {
      throw new FeedbackValidationError(
        `"What could we improve?" must be ${FEEDBACK_LIMITS.generalCommentMax} characters or fewer.`
      );
    }

    const hasMeaningfulWritten =
      hasMeaningfulFeedbackText(liked) || hasMeaningfulFeedbackText(improve);
    if (rating === undefined && !hasMeaningfulWritten) {
      throw new FeedbackValidationError(
        'Please select a star rating or enter meaningful written feedback before submitting.'
      );
    }

    const appVersion = sanitizeDiagnosticField(body.appVersion, APP_VERSION);
    const rawTs = typeof body.timestamp === 'string' ? body.timestamp.trim() : '';
    const timestamp =
      rawTs && !Number.isNaN(Date.parse(rawTs))
        ? new Date(rawTs).toISOString()
        : new Date().toISOString();

    combinedBodyText = `${liked}\n${improve}`;
    sanitizedPayload = {
      kind: 'general',
      mode: body.mode,
      ...(rating !== undefined ? { rating } : {}),
      ...(liked ? { liked } : {}),
      ...(improve ? { improve } : {}),
      ...(replyEmail ? { replyEmail } : {}),
      appVersion,
      timestamp,
    };
    fingerprintSource = `general|${body.mode.toLowerCase()}|${rating ?? ''}|${liked.toLowerCase()}|${improve.toLowerCase()}`;
  } else {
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

    combinedBodyText = `${rawTitle}\n${rawDesc}`;
    fingerprintSource = `${kind}|${rawTitle.toLowerCase()}|${rawDesc.toLowerCase()}`;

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
  }

  if (countUrls(combinedBodyText) > FEEDBACK_LIMITS.maxUrlsInBody) {
    throw new FeedbackValidationError(
      `Feedback contains too many links (maximum ${FEEDBACK_LIMITS.maxUrlsInBody}).`
    );
  }

  const subject = getFeedbackSubmissionSubject(sanitizedPayload);
  const text = formatFeedbackPlainText(sanitizedPayload);
  const fingerprint = crypto
    .createHash('sha256')
    .update(fingerprintSource)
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
  private readonly deliveredEntries = new Map<string, number>();
  private readonly inFlightKeys = new Set<string>();
  private readonly ttlMs: number;

  constructor(ttlMs = 5 * 60 * 1000) {
    this.ttlMs = ttlMs;
  }

  private prune(now: number): void {
    for (const [key, expiresAt] of this.deliveredEntries.entries()) {
      if (expiresAt <= now) {
        this.deliveredEntries.delete(key);
      }
    }
  }

  private buildKey(actorKey: string, fingerprint: string): string {
    return `${actorKey}:${fingerprint}`;
  }

  isDuplicate(actorKey: string, fingerprint: string, now = Date.now()): boolean {
    this.prune(now);
    const key = this.buildKey(actorKey, fingerprint);
    if (this.inFlightKeys.has(key)) {
      return true;
    }
    const existing = this.deliveredEntries.get(key);
    return Boolean(existing && existing > now);
  }

  tryAcquire(actorKey: string, fingerprint: string, now = Date.now()): boolean {
    if (this.isDuplicate(actorKey, fingerprint, now)) {
      return false;
    }
    this.inFlightKeys.add(this.buildKey(actorKey, fingerprint));
    return true;
  }

  markDelivered(actorKey: string, fingerprint: string, now = Date.now()): void {
    this.prune(now);
    const key = this.buildKey(actorKey, fingerprint);
    this.inFlightKeys.delete(key);
    this.deliveredEntries.set(key, now + this.ttlMs);
  }

  releaseInFlight(actorKey: string, fingerprint: string): void {
    this.inFlightKeys.delete(this.buildKey(actorKey, fingerprint));
  }

  record(actorKey: string, fingerprint: string, now = Date.now()): void {
    this.markDelivered(actorKey, fingerprint, now);
  }

  evictForActorKey(actorKey: string): number {
    if (!actorKey) return 0;
    const prefix = `${actorKey}:`;
    let removed = 0;
    for (const key of Array.from(this.deliveredEntries.keys())) {
      if (key.startsWith(prefix)) {
        this.deliveredEntries.delete(key);
        removed += 1;
      }
    }
    for (const key of Array.from(this.inFlightKeys)) {
      if (key.startsWith(prefix)) {
        this.inFlightKeys.delete(key);
        removed += 1;
      }
    }
    return removed;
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

const PLACEHOLDER_SECRET_VALUES = new Set([
  'n',
  'no',
  'none',
  'na',
  'n/a',
  'null',
  'undefined',
  'false',
  'off',
  'disabled',
  'unset',
  'empty',
  'placeholder',
  'changeme',
]);

function normalizeConfiguredApiKey(raw: string | undefined, expectedPrefix: string): string {
  const trimmed = (raw || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (
    PLACEHOLDER_SECRET_VALUES.has(lower) ||
    lower.startsWith('your_') ||
    lower.startsWith('my_') ||
    (trimmed.startsWith('<') && trimmed.endsWith('>'))
  ) {
    return '';
  }
  if (
    /\s/.test(trimmed) ||
    !trimmed.startsWith(expectedPrefix) ||
    trimmed.length < expectedPrefix.length + 4
  ) {
    return '';
  }
  return trimmed;
}

export function getConfiguredFeedbackProvider(config: FeedbackMailerConfig): FeedbackProviderName {
  if (normalizeConfiguredApiKey(config.resendApiKey, 're_')) return 'resend';
  if (normalizeConfiguredApiKey(config.sendgridApiKey, 'SG.')) return 'sendgrid';
  if (resolveSmtpSettings(config)) return 'smtp';
  return 'none';
}

const DEFINITIVE_PRECONNECT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ERR_INVALID_URL',
]);

const DEFINITIVE_SMTP_ERROR_CODES = new Set([
  'EAUTH',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EENVELOPE',
  'EMESSAGE',
]);

const AMBIGUOUS_SOCKET_OR_TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKET',
  'ECONNRESET',
  'EPIPE',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function extractErrorDetails(err: unknown): {
  message: string;
  name: string;
  code: string;
  responseCode?: number;
  command: string;
} {
  const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
  const causeObj =
    errObj.cause && typeof errObj.cause === 'object'
      ? (errObj.cause as Record<string, unknown>)
      : {};
  const name = typeof errObj.name === 'string' ? errObj.name : '';
  const code =
    typeof errObj.code === 'string'
      ? errObj.code.toUpperCase()
      : typeof causeObj.code === 'string'
        ? causeObj.code.toUpperCase()
        : '';
  const responseCode =
    typeof errObj.responseCode === 'number' ? errObj.responseCode : undefined;
  const command = typeof errObj.command === 'string' ? errObj.command.toUpperCase() : '';
  const message = err instanceof Error ? err.message : 'Email provider request failed.';
  return { message, name, code, responseCode, command };
}

function classifyHttpNetworkError(
  provider: 'resend' | 'sendgrid',
  err: unknown
): FeedbackDeliveryError {
  if (err instanceof FeedbackDeliveryError) return err;
  const details = extractErrorDetails(err);
  const isAmbiguousTimeoutOrAbort =
    details.name === 'AbortError' ||
    details.name === 'TimeoutError' ||
    AMBIGUOUS_SOCKET_OR_TIMEOUT_CODES.has(details.code);
  const isDefinitivePreConnect =
    !isAmbiguousTimeoutOrAbort && DEFINITIVE_PRECONNECT_ERROR_CODES.has(details.code);

  return new FeedbackDeliveryError(details.message, {
    provider,
    definitiveFailure: isDefinitivePreConnect,
    code: details.code || undefined,
    cause: err,
  });
}

function classifySmtpError(err: unknown): FeedbackDeliveryError {
  if (err instanceof FeedbackDeliveryError) return err;
  const details = extractErrorDetails(err);

  if (
    details.name === 'AbortError' ||
    details.name === 'TimeoutError' ||
    AMBIGUOUS_SOCKET_OR_TIMEOUT_CODES.has(details.code)
  ) {
    return new FeedbackDeliveryError(details.message, {
      provider: 'smtp',
      definitiveFailure: false,
      code: details.code || undefined,
      cause: err,
    });
  }

  if (DEFINITIVE_SMTP_ERROR_CODES.has(details.code)) {
    return new FeedbackDeliveryError(details.message, {
      provider: 'smtp',
      definitiveFailure: true,
      code: details.code,
      cause: err,
    });
  }

  if (typeof details.responseCode === 'number' && details.responseCode >= 400) {
    const isDataPhase = details.command === 'DATA' || details.command === '.';
    const definitiveFailure = !isDataPhase || details.responseCode >= 500;
    return new FeedbackDeliveryError(details.message, {
      provider: 'smtp',
      definitiveFailure,
      statusCode: details.responseCode,
      code: details.code || undefined,
      cause: err,
    });
  }

  return new FeedbackDeliveryError(details.message, {
    provider: 'smtp',
    definitiveFailure: false,
    code: details.code || undefined,
    cause: err,
  });
}

function isProviderAuthRejection(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { statusCode?: unknown; code?: unknown };
  return obj.statusCode === 401 || obj.statusCode === 403 || obj.code === 'EAUTH';
}

export function createFeedbackMailer(
  config: FeedbackMailerConfig,
  fetchImpl: typeof fetch = fetch,
  smtpFactory: SmtpTransporterFactory = (options) =>
    nodemailer.createTransport(options as Parameters<typeof nodemailer.createTransport>[0])
): FeedbackMailer {
  const resendKey = normalizeConfiguredApiKey(config.resendApiKey, 're_');
  const sendgridKey = normalizeConfiguredApiKey(config.sendgridApiKey, 'SG.');
  const explicitFrom = stripSingleLineControls(config.feedbackFromEmail || '');
  const apiFromAddress = explicitFrom || 'Breachroom Feedback <onboarding@resend.dev>';

  const providers: FeedbackMailer[] = [];

  if (resendKey) {
    providers.push({
      providerName: 'resend',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        let res: Response;
        try {
          res = await fetchImpl('https://api.resend.com/emails', {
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
        } catch (err) {
          throw classifyHttpNetworkError('resend', err);
        }

        const payload = (
          typeof res.json === 'function' ? await res.json().catch(() => null) : null
        ) as { id?: string; message?: string } | null;

        if (!res.ok) {
          const isAmbiguousTimeout = res.status === 408 || res.status === 504;
          const detail =
            typeof payload?.message === 'string' && payload.message.trim()
              ? `: ${stripSingleLineControls(redactSensitiveTokens(payload.message.trim())).slice(0, 200)}`
              : '';
          throw new FeedbackDeliveryError(
            `Resend API rejected feedback email (HTTP ${res.status})${detail}.`,
            {
              provider: 'resend',
              definitiveFailure: !isAmbiguousTimeout,
              statusCode: res.status,
            }
          );
        }

        if (!payload || typeof payload.id !== 'string' || !payload.id.trim()) {
          // 2xx HTTP response without a parseable ID is ambiguous (provider may have accepted/queued email).
          throw new FeedbackDeliveryError(
            'Resend API returned an unconfirmed response payload.',
            {
              provider: 'resend',
              definitiveFailure: false,
              statusCode: res.status,
            }
          );
        }

        return {
          accepted: true,
          provider: 'resend',
          messageId: payload.id.trim(),
        };
      },
    });
  }

  if (sendgridKey) {
    const emailMatch = apiFromAddress.match(/<([^>]+)>/);
    const parsedFromEmail = emailMatch ? emailMatch[1].trim() : apiFromAddress;
    const parsedFromName = emailMatch ? apiFromAddress.replace(/<[^>]+>/, '').trim() : 'Breachroom Feedback';

    providers.push({
      providerName: 'sendgrid',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        let res: Response;
        try {
          res = await fetchImpl('https://api.sendgrid.com/v3/mail/send', {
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
        } catch (err) {
          throw classifyHttpNetworkError('sendgrid', err);
        }

        if (!res.ok) {
          const isAmbiguousTimeout = res.status === 408 || res.status === 504;
          throw new FeedbackDeliveryError(
            `SendGrid API rejected feedback email (HTTP ${res.status}).`,
            {
              provider: 'sendgrid',
              definitiveFailure: !isAmbiguousTimeout,
              statusCode: res.status,
            }
          );
        }

        const messageId = res.headers.get('x-message-id')?.trim() || crypto.randomUUID();
        return {
          accepted: true,
          provider: 'sendgrid',
          messageId,
        };
      },
    });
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

    providers.push({
      providerName: 'smtp',
      isConfigured: () => true,
      async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
        let info: SmtpSendResult;
        try {
          info = await transporter.sendMail({
            from: smtp.fromAddress,
            to: FEEDBACK_RECIPIENT_EMAIL,
            subject: stripSingleLineControls(message.subject),
            text: message.text,
            ...(message.replyTo ? { replyTo: stripSingleLineControls(message.replyTo) } : {}),
          });
        } catch (err) {
          throw classifySmtpError(err);
        }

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
          throw new FeedbackDeliveryError('SMTP server did not accept the feedback recipient.', {
            provider: 'smtp',
            definitiveFailure: true,
          });
        }

        return {
          accepted: true,
          provider: 'smtp',
          messageId: (typeof info.messageId === 'string' && info.messageId.trim()) || crypto.randomUUID(),
        };
      },
    });
  }

  if (providers.length === 0) {
    return {
      providerName: 'none',
      isConfigured: () => false,
      async send(): Promise<FeedbackDeliveryResult> {
        throw new FeedbackDeliveryError('Direct email delivery is not configured.', {
          provider: 'none',
          definitiveFailure: true,
        });
      },
    };
  }

  if (providers.length === 1) {
    return providers[0];
  }

  return {
    providerName: providers[0].providerName,
    isConfigured: () => true,
    async send(message: FeedbackEmailMessage): Promise<FeedbackDeliveryResult> {
      let lastError: unknown;
      for (let idx = 0; idx < providers.length; idx += 1) {
        try {
          return await providers[idx].send(message);
        } catch (err) {
          lastError = err;
          const hasNext = idx < providers.length - 1;
          if (hasNext && isProviderAuthRejection(err)) {
            continue;
          }
          throw err;
        }
      }
      throw lastError;
    },
  };
}
