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
  'rubric',
  'canonicalscenario',
  'rootcause',
  'acceptablealternativeanswers',
  'sealedscenario',
  'stack',
]);

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?\b/g;
const EMBEDDED_GOOGLE_KEY_PATTERN = /\bAIza[A-Za-z0-9_-]{12,}\b/g;
const EMBEDDED_SK_PATTERN = /\bsk-[A-Za-z0-9_-]{12,}\b/g;
const EMBEDDED_BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const EMBEDDED_KEY_PARAM_PATTERN = /\b(api[_-]?key|secret|token|password)=([^\s&"',;)]+)/gi;
const EMBEDDED_SEALED_TOKEN_PATTERN = /\bbrs1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;

function redactString(value: string): string {
  if (value.startsWith('Bearer ') || value.startsWith('AIza') || value.startsWith('sk-')) {
    return '[REDACTED]';
  }
  const scrubbed = value
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]')
    .replace(JWT_PATTERN, '[REDACTED_TOKEN]')
    .replace(EMBEDDED_GOOGLE_KEY_PATTERN, '[REDACTED_KEY]')
    .replace(EMBEDDED_SK_PATTERN, '[REDACTED_KEY]')
    .replace(EMBEDDED_BEARER_PATTERN, 'Bearer [REDACTED_TOKEN]')
    .replace(EMBEDDED_KEY_PARAM_PATTERN, '$1=[REDACTED]')
    .replace(EMBEDDED_SEALED_TOKEN_PATTERN, '[REDACTED_SEALED_SCENARIO]');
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
    } else {
      // Emit INFO and WARN structured JSON to stdout (standard Cloud Logging convention)
      // so recoverable warnings do not pollute stderr or trigger error monitors.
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

export type ModelFailureCategoryKey =
  | 'provider_daily_quota'
  | 'provider_rpm_limit'
  | 'provider_token_limit'
  | 'service_outage'
  | 'auth_error'
  | 'configuration_error'
  | 'validation_error'
  | 'app_quota'
  | 'client_aborted'
  | 'unknown_error';

export interface PerModelMetrics {
  requests: number;
  successes: number;
  failures: number;
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  failoversOut: number;
  skippedDueToCooldown: number;
  failuresByCategory: Record<ModelFailureCategoryKey, number>;
  cooldownUntil: string | null;
  cooldownReason: string | null;
}

function createEmptyPerModelMetrics(): PerModelMetrics {
  return {
    requests: 0,
    successes: 0,
    failures: 0,
    promptTokens: 0,
    candidateTokens: 0,
    totalTokens: 0,
    failoversOut: 0,
    skippedDueToCooldown: 0,
    failuresByCategory: {
      provider_daily_quota: 0,
      provider_rpm_limit: 0,
      provider_token_limit: 0,
      service_outage: 0,
      auth_error: 0,
      configuration_error: 0,
      validation_error: 0,
      app_quota: 0,
      client_aborted: 0,
      unknown_error: 0,
    },
    cooldownUntil: null,
    cooldownReason: null,
  };
}

export interface GenerationProfileSample {
  difficulty: string;
  totalDurationMs: number;
  apiCalls: number;
  totalTokens: number;
  correctionRoundsUsed: number;
  redesignAttempts: number;
  passed: boolean;
  qualityGateRejected: boolean;
  deadlineExceeded: boolean;
  servedFromPool: boolean;
  stageDurationsMs: Record<string, number>;
}

function computePercentile(sortedValues: number[], p: number): number {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1)
  );
  return sortedValues[idx] ?? 0;
}

export class MetricsRegistry {
  public httpRequests = 0;
  public rateLimitBlocked = 0;
  public geminiGenerateSuccess = 0;
  public geminiGenerateFailure = 0;
  public geminiEvaluateSuccess = 0;
  public geminiEvaluateFailure = 0;
  public geminiTutorSuccess = 0;
  public geminiTutorFailure = 0;
  public geminiPromptTokens = 0;
  public geminiCandidateTokens = 0;
  public geminiTimeoutFailures = 0;
  public geminiMalformedFailures = 0;
  public geminiConservativeTokensCharged = 0;
  public generationDeadlineExceeded = 0;
  public generationQualityGateRejected = 0;
  public validatedPoolInstantHits = 0;
  public cleanupRuns = 0;
  public cleanupDeletedRecords = 0;
  private readonly perModel = new Map<string, PerModelMetrics>();
  private readonly recentGenerationProfiles: GenerationProfileSample[] = [];

  private ensureModel(model: string): PerModelMetrics {
    const key = model.trim().toLowerCase() || 'unknown';
    let entry = this.perModel.get(key);
    if (!entry) {
      entry = createEmptyPerModelMetrics();
      this.perModel.set(key, entry);
    }
    return entry;
  }

  recordModelRequest(model: string): void {
    this.ensureModel(model).requests += 1;
  }

  recordModelSuccess(model: string, promptTokens = 0, candidateTokens = 0): void {
    const entry = this.ensureModel(model);
    entry.successes += 1;
    const safePrompt = Number.isFinite(promptTokens) && promptTokens > 0 ? Math.round(promptTokens) : 0;
    const safeCand =
      Number.isFinite(candidateTokens) && candidateTokens > 0 ? Math.round(candidateTokens) : 0;
    entry.promptTokens += safePrompt;
    entry.candidateTokens += safeCand;
    entry.totalTokens += safePrompt + safeCand;
  }

  recordModelFailure(model: string, category: ModelFailureCategoryKey): void {
    const entry = this.ensureModel(model);
    entry.failures += 1;
    entry.failuresByCategory[category] = (entry.failuresByCategory[category] ?? 0) + 1;
  }

  recordModelFailover(fromModel: string): void {
    this.ensureModel(fromModel).failoversOut += 1;
  }

  recordModelCooldownSkip(model: string): void {
    this.ensureModel(model).skippedDueToCooldown += 1;
  }

  setModelCooldownState(
    model: string,
    cooldownUntilMs: number | null,
    reason: string | null
  ): void {
    const entry = this.ensureModel(model);
    entry.cooldownUntil =
      cooldownUntilMs && Number.isFinite(cooldownUntilMs)
        ? new Date(cooldownUntilMs).toISOString()
        : null;
    entry.cooldownReason = cooldownUntilMs ? reason : null;
  }

  getModelMetrics(model: string): PerModelMetrics | undefined {
    const entry = this.perModel.get(model.trim().toLowerCase());
    if (!entry) return undefined;
    return {
      ...entry,
      failuresByCategory: { ...entry.failuresByCategory },
    };
  }

  recordGenerationProfile(sample: GenerationProfileSample): void {
    if (sample.deadlineExceeded) this.generationDeadlineExceeded += 1;
    if (sample.qualityGateRejected) this.generationQualityGateRejected += 1;
    if (sample.servedFromPool) this.validatedPoolInstantHits += 1;
    this.recentGenerationProfiles.push(sample);
    if (this.recentGenerationProfiles.length > 200) {
      this.recentGenerationProfiles.shift();
    }
  }

  getGenerationPerformanceSummary() {
    const liveSamples = this.recentGenerationProfiles.filter((s) => !s.servedFromPool);
    const durations = liveSamples.map((s) => s.totalDurationMs).sort((a, b) => a - b);
    const totalLive = liveSamples.length;
    const sumCalls = liveSamples.reduce((acc, s) => acc + s.apiCalls, 0);
    const sumTokens = liveSamples.reduce((acc, s) => acc + s.totalTokens, 0);
    const correctedCount = liveSamples.filter((s) => s.correctionRoundsUsed > 0).length;
    const rejectedCount = liveSamples.filter((s) => s.qualityGateRejected).length;

    const byDifficulty: Record<
      string,
      {
        count: number;
        medianLatencyMs: number;
        p95LatencyMs: number;
        avgApiCalls: number;
        avgTokens: number;
        correctionRate: number;
      }
    > = {};

    for (const diff of ['Easy', 'Medium', 'Hard', 'Expert']) {
      const subset = liveSamples.filter((s) => s.difficulty === diff);
      if (subset.length === 0) continue;
      const dSorted = subset.map((s) => s.totalDurationMs).sort((a, b) => a - b);
      byDifficulty[diff] = {
        count: subset.length,
        medianLatencyMs: computePercentile(dSorted, 50),
        p95LatencyMs: computePercentile(dSorted, 95),
        avgApiCalls: Number((subset.reduce((a, s) => a + s.apiCalls, 0) / subset.length).toFixed(2)),
        avgTokens: Math.round(subset.reduce((a, s) => a + s.totalTokens, 0) / subset.length),
        correctionRate: Number(
          (subset.filter((s) => s.correctionRoundsUsed > 0).length / subset.length).toFixed(3)
        ),
      };
    }

    return {
      sampleCount: totalLive,
      validatedPoolInstantHits: this.validatedPoolInstantHits,
      deadlineExceededCount: this.generationDeadlineExceeded,
      qualityGateRejectedCount: this.generationQualityGateRejected,
      medianLatencyMs: computePercentile(durations, 50),
      p95LatencyMs: computePercentile(durations, 95),
      avgApiCalls: totalLive > 0 ? Number((sumCalls / totalLive).toFixed(2)) : 0,
      avgTokens: totalLive > 0 ? Math.round(sumTokens / totalLive) : 0,
      correctionFrequency: totalLive > 0 ? Number((correctedCount / totalLive).toFixed(3)) : 0,
      qualityGateRejectionRate: totalLive > 0 ? Number((rejectedCount / totalLive).toFixed(3)) : 0,
      byDifficulty,
    };
  }

  snapshot() {
    const models: Record<string, PerModelMetrics> = {};
    for (const [model, entry] of this.perModel.entries()) {
      models[model] = {
        ...entry,
        failuresByCategory: { ...entry.failuresByCategory },
      };
    }
    return {
      httpRequests: this.httpRequests,
      rateLimitBlocked: this.rateLimitBlocked,
      gemini: {
        generateSuccess: this.geminiGenerateSuccess,
        generateFailure: this.geminiGenerateFailure,
        evaluateSuccess: this.geminiEvaluateSuccess,
        evaluateFailure: this.geminiEvaluateFailure,
        tutorSuccess: this.geminiTutorSuccess,
        tutorFailure: this.geminiTutorFailure,
        promptTokens: this.geminiPromptTokens,
        candidateTokens: this.geminiCandidateTokens,
        timeoutFailures: this.geminiTimeoutFailures,
        malformedFailures: this.geminiMalformedFailures,
        conservativeTokensCharged: this.geminiConservativeTokensCharged,
        models,
      },
      generationPerformance: this.getGenerationPerformanceSummary(),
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
