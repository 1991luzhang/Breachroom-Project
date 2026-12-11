import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

const SENSITIVE_KEYS = new Set([
  'apikey',
  'api_key',
  'authorization',
  'token',
  'idtoken',
  'expectedanswer',
  'evaluationcriteria',
  'explanation',
  'answer',
  'password',
  'secret',
  'stripesignature',
  'email',
  'emailaddress',
  'useremail',
  'displayname',
  'name',
  'phone',
  'ip',
  'remoteaddress',
  'x-forwarded-for',
  'cookie',
  'set-cookie',
  'uid',
  'ownerid',
]);

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/g;

function redactString(value: string): string {
  if (value.startsWith('Bearer ') || value.startsWith('AIza') || value.startsWith('sk-')) {
    return '[REDACTED]';
  }
  const scrubbed = value
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(JWT_PATTERN, '[REDACTED_TOKEN]');
  return scrubbed.length > 500 ? `${scrubbed.slice(0, 500)}...` : scrubbed;
}

function redactObject(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return redactString(value);
  }
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactObject(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactObject(v, depth + 1);
    }
  }
  return out;
}

export type LogLevel = 'info' | 'warn' | 'error';

export class StructuredLogger {
  private readonly silent: boolean;

  constructor(silent = process.env.NODE_ENV === 'test' && process.env.VERBOSE_TEST_LOGS !== 'true') {
    this.silent = silent;
  }

  log(level: LogLevel, event: string, meta?: Record<string, unknown>): void {
    if (this.silent) return;
    const payload = {
      timestamp: new Date().toISOString(),
      severity: level.toUpperCase(),
      event,
      ...(meta ? (redactObject(meta) as Record<string, unknown>) : {}),
    };
    const line = JSON.stringify(payload);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  info(event: string, meta?: Record<string, unknown>): void {
    this.log('info', event, meta);
  }

  warn(event: string, meta?: Record<string, unknown>): void {
    this.log('warn', event, meta);
  }

  error(event: string, meta?: Record<string, unknown>): void {
    this.log('error', event, meta);
  }
}

export class MetricsRegistry {
  public httpRequests = 0;
  public rateLimitBlocked = 0;
  public geminiGenerateSuccess = 0;
  public geminiGenerateFailure = 0;
  public geminiEvaluateSuccess = 0;
  public geminiEvaluateFailure = 0;
  public geminiPromptTokens = 0;
  public geminiCandidateTokens = 0;
  public geminiTimeoutFailures = 0;
  public geminiMalformedFailures = 0;
  public geminiConservativeTokensCharged = 0;
  public cleanupRuns = 0;
  public cleanupDeletedRecords = 0;

  snapshot() {
    return {
      httpRequests: this.httpRequests,
      rateLimitBlocked: this.rateLimitBlocked,
      gemini: {
        generateSuccess: this.geminiGenerateSuccess,
        generateFailure: this.geminiGenerateFailure,
        evaluateSuccess: this.geminiEvaluateSuccess,
        evaluateFailure: this.geminiEvaluateFailure,
        promptTokens: this.geminiPromptTokens,
        candidateTokens: this.geminiCandidateTokens,
        timeoutFailures: this.geminiTimeoutFailures,
        malformedFailures: this.geminiMalformedFailures,
        conservativeTokensCharged: this.geminiConservativeTokensCharged,
      },
      cleanup: {
        runs: this.cleanupRuns,
        deletedRecords: this.cleanupDeletedRecords,
      },
    };
  }
}

export function attachRequestContext(logger: StructuredLogger, metrics: MetricsRegistry) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incomingId = req.header('x-request-id');
    const requestId =
      incomingId && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId) ? incomingId : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    const start = Date.now();
    metrics.httpRequests += 1;

    res.on('finish', () => {
      if (req.path === '/api/health') return;
      if (!req.path.startsWith('/api/') && res.statusCode < 400) return;
      logger.info('http_request', {
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
        authenticated: Boolean(req.authUser?.uid),
      });
    });

    next();
  };
}
