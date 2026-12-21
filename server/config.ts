import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export const APPROVED_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-3-flash-preview',
  'gemini-3.1-pro-preview',
  'gemini-3.1-flash-lite-preview',
] as const;

const APPROVED_GEMINI_MODEL_SET = new Set<string>(APPROVED_GEMINI_MODELS);

export function isApprovedGeminiModel(model: string): boolean {
  const normalized = model.trim().toLowerCase();
  if (!normalized) return false;
  if (/^gemini-(?:1(?:\.\d+)?|2\.0)-/i.test(normalized) || normalized === 'gemini-pro') {
    return false;
  }
  return APPROVED_GEMINI_MODEL_SET.has(normalized);
}

export function getDefaultFallbackModelsForPrimary(primaryModel: string): string[] {
  const normalized = primaryModel.trim().toLowerCase();
  if (normalized === 'gemini-4-hydrogen') {
    return ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  }
  if (normalized === 'gemini-3.5-flash-lite') {
    return ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'];
  }
  if (normalized === 'gemini-3.1-flash-lite') {
    return ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  }
  return ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-4-hydrogen'].filter(
    (m) => m !== normalized
  );
}

export function resolveFallbackModelList(
  primaryModel: string,
  configured?: string[] | string
): { models: string[]; ignored: string[] } {
  const primaryNorm = primaryModel.trim().toLowerCase();
  if (configured === undefined) {
    return {
      models: getDefaultFallbackModelsForPrimary(primaryNorm),
      ignored: [],
    };
  }
  const rawList =
    typeof configured === 'string'
      ? configured.trim().toLowerCase() === 'none'
        ? []
        : configured
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
      : configured.map((m) => m.trim()).filter(Boolean);

  const models: string[] = [];
  const ignored: string[] = [];
  const seen = new Set<string>([primaryNorm]);

  for (const item of rawList) {
    const norm = item.toLowerCase();
    if (norm === 'none') continue;
    if (seen.has(norm)) continue;
    if (!isApprovedGeminiModel(norm)) {
      ignored.push(item);
      continue;
    }
    seen.add(norm);
    models.push(norm);
  }

  return { models, ignored };
}

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  isProduction: boolean;
  geminiApiKey: string;
  geminiModel: string;
  geminiModelGenerate: string;
  geminiModelReview: string;
  geminiModelTutor: string;
  geminiFallbackModels: string[];
  geminiFallbackModelsGenerate: string[];
  geminiFallbackModelsReview: string[];
  geminiFallbackModelsTutor: string[];
  geminiDailyQuotaCooldownMs: number;
  geminiTransientCooldownMs: number;
  geminiOutageCooldownMs: number;
  geminiTimeoutMs: number;
  generationDeadlineMs: number;
  gradingLockTtlMs: number;
  maxConcurrentGemini: number;
  geminiReserveTokensDesign: number;
  geminiReserveTokensGenerate: number;
  geminiReserveTokensCorrect: number;
  geminiReserveTokensReview: number;
  geminiReserveTokensTutor: number;
  geminiFailureTokenFloor: number;
  aiReviewMode: 'off' | 'complex' | 'always';
  generationPipelineMode: 'multi_stage' | 'single_pass';
  strictQualityGate: boolean;
  maxScenarioQcAttempts: number;
  maxScenarioCorrectionRounds: number;
  maxJsonBodySize: string;
  dynamicGenerateMaxBodySize: string;
  maxAnswerChars: number;
  maxGeminiOutputChars: number;
  dynamicSessionTtlMs: number;
  campaignSessionTtlMs: number;
  maxDynamicSessions: number;
  maxSavedChallengesPerUser: number;
  maxDynamicAttempts: number;
  maxGradingRetries: number;
  maxDailyFailedGenerations: number;
  rateLimitGenPerMin: number;
  rateLimitEvalPerMin: number;
  rateLimitHintPerMin: number;
  rateLimitLibraryPerMin: number;
  rateLimitLeaderboardPerMin: number;
  rateLimitTutorPerMin: number;
  rateLimitFeedbackPerMin: number;
  rateLimitAcademyReadPerMin: number;
  rateLimitAcademyActionPerMin: number;
  feedbackGlobalDailyLimit: number;
  feedbackMinDwellMs: number;
  resendApiKey: string;
  sendgridApiKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpAllowInsecure: boolean;
  gmailUser: string;
  gmailAppPassword: string;
  feedbackFromEmail: string;
  quotaGuestDaily: number;
  quotaGuestMonthly: number;
  quotaFreeDaily: number;
  quotaFreeMonthly: number;
  quotaProDaily: number;
  quotaProMonthly: number;
  quotaTutorGuestDaily: number;
  quotaTutorGuestMonthly: number;
  quotaTutorFreeDaily: number;
  quotaTutorFreeMonthly: number;
  quotaTutorProDaily: number;
  quotaTutorProMonthly: number;
  globalGeminiDailyRequests: number;
  globalGeminiMonthlyRequests: number;
  globalGeminiDailyTokens: number;
  globalGeminiMonthlyTokens: number;
  cleanupIntervalMs: number;
  quotaRetentionDays: number;
  allowLocalPersistenceInProduction: boolean;
  multiInstance: boolean;
  metricsToken: string;
  adminEmails: string[];
  developerEmails: string[];
  firebaseProjectId: string;
  firebaseDatabaseId: string;
  firestoreAdminEnabled: boolean;
  scenarioSealSecret: string;
  scenarioSealPreviousSecrets: string[];
  eligibilitySigningSecret: string;
  eligibilitySigningPreviousSecrets: string[];
  dataDir: string;
  distDir: string;
  allowedOrigins: string[];
  fallbackChallengePoolEnabled: boolean;
  validatedPoolInstantServe: boolean;
  poolAutoReplenishEnabled: boolean;
  poolTargetPerBucket: number;
  poolReplenishIntervalMs: number;
  poolReplenishMaxPerRun: number;
  poolReplenishMaxConcurrent: number;
}

export class StartupConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StartupConfigurationError';
  }
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1, max = 100_000_000): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function cleanFirebaseEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, '');
}

export function readFirebaseConfigFallback(): { projectId: string; firestoreDatabaseId: string } {
  const candidates = [
    path.join(ROOT_DIR, 'firebase-applet-config.json'),
    path.join(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const configPath of candidates) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
        projectId?: string;
        firestoreDatabaseId?: string;
      };
      const projectId =
        typeof parsed.projectId === 'string' && parsed.projectId !== 'remixed-project-id'
          ? parsed.projectId.trim()
          : '';
      const firestoreDatabaseId =
        typeof parsed.firestoreDatabaseId === 'string' &&
        parsed.firestoreDatabaseId !== 'remixed-firestore-database-id'
          ? parsed.firestoreDatabaseId.trim()
          : '';
      return { projectId, firestoreDatabaseId };
    } catch {
      continue;
    }
  }
  return { projectId: '', firestoreDatabaseId: '' };
}

export function loadServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const fbFallback = readFirebaseConfigFallback();
  const nodeEnv = overrides?.nodeEnv?.trim() || process.env.NODE_ENV?.trim() || 'development';
  const rawOrigins = process.env.ALLOWED_ORIGINS?.trim() || '';
  const allowedOrigins = rawOrigins
    ? rawOrigins.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    allowedOrigins.push(process.env.APP_URL.trim());
  }

  const geminiTimeoutMs = parsePositiveInt(process.env.GEMINI_TIMEOUT_MS, 26_000, 50, 120_000);
  const generationDeadlineMs = parsePositiveInt(
    process.env.GENERATION_DEADLINE_MS,
    65_000,
    100,
    180_000
  );
  const rawAdmins = process.env.ADMIN_EMAILS?.trim() || '';
  const adminEmails = rawAdmins
    ? rawAdmins.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [];
  const rawDevelopers = process.env.DEVELOPER_EMAILS?.trim() || '';
  const developerEmails = Array.from(
    new Set(
      rawDevelopers
        ? rawDevelopers.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
        : []
    )
  );
  const scenarioSealSecret =
    overrides?.scenarioSealSecret !== undefined
      ? overrides.scenarioSealSecret.trim()
      : process.env.SCENARIO_SEAL_SECRET?.trim() || '';
  const scenarioSealPreviousSecrets =
    overrides?.scenarioSealPreviousSecrets !== undefined
      ? overrides.scenarioSealPreviousSecrets
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10)
      : (process.env.SCENARIO_SEAL_PREVIOUS_SECRETS || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10);
  const eligibilitySigningSecret =
    overrides?.eligibilitySigningSecret !== undefined
      ? overrides.eligibilitySigningSecret.trim()
      : process.env.ELIGIBILITY_SIGNING_SECRET?.trim() || '';
  const eligibilitySigningPreviousSecrets =
    overrides?.eligibilitySigningPreviousSecrets !== undefined
      ? overrides.eligibilitySigningPreviousSecrets
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10)
      : (process.env.ELIGIBILITY_SIGNING_PREVIOUS_SECRETS || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 10);

  const hasExplicitDefaultModel = Boolean(
    overrides?.geminiModel?.trim() || process.env.GEMINI_MODEL?.trim()
  );
  const defaultGeminiModel =
    overrides?.geminiModel?.trim() || process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const geminiModelGenerate =
    overrides?.geminiModelGenerate?.trim() ||
    process.env.GEMINI_MODEL_GENERATE?.trim() ||
    defaultGeminiModel;
  // Default independent review/blind-solve stages to fast structured model (gemini-3.5-flash-lite)
  // unless an explicit review or shared model override was provided.
  const geminiModelReview =
    overrides?.geminiModelReview?.trim() ||
    process.env.GEMINI_MODEL_REVIEW?.trim() ||
    (hasExplicitDefaultModel ? defaultGeminiModel : 'gemini-3.5-flash-lite');
  // Default Ask Gemini tutor independently to a live-verified, cost-efficient Flash-Lite model
  // so tutoring does not consume higher-cost/stricter-quota flagship generation capacity.
  const geminiModelTutor =
    overrides?.geminiModelTutor?.trim() ||
    process.env.GEMINI_MODEL_TUTOR?.trim() ||
    'gemini-3.5-flash-lite';

  const sharedFallbackInput =
    overrides?.geminiFallbackModels !== undefined
      ? overrides.geminiFallbackModels
      : process.env.GEMINI_FALLBACK_MODELS !== undefined &&
          process.env.GEMINI_FALLBACK_MODELS.trim() !== ''
        ? process.env.GEMINI_FALLBACK_MODELS
        : undefined;

  const sharedFallbacks = resolveFallbackModelList(defaultGeminiModel, sharedFallbackInput).models;

  const geminiFallbackModelsGenerate = resolveFallbackModelList(
    geminiModelGenerate,
    overrides?.geminiFallbackModelsGenerate !== undefined
      ? overrides.geminiFallbackModelsGenerate
      : process.env.GEMINI_FALLBACK_MODELS_GENERATE !== undefined &&
          process.env.GEMINI_FALLBACK_MODELS_GENERATE.trim() !== ''
        ? process.env.GEMINI_FALLBACK_MODELS_GENERATE
        : sharedFallbackInput !== undefined
          ? sharedFallbacks
          : undefined
  ).models;

  const geminiFallbackModelsReview = resolveFallbackModelList(
    geminiModelReview,
    overrides?.geminiFallbackModelsReview !== undefined
      ? overrides.geminiFallbackModelsReview
      : process.env.GEMINI_FALLBACK_MODELS_REVIEW !== undefined &&
          process.env.GEMINI_FALLBACK_MODELS_REVIEW.trim() !== ''
        ? process.env.GEMINI_FALLBACK_MODELS_REVIEW
        : sharedFallbackInput !== undefined
          ? sharedFallbacks
          : undefined
  ).models;

  const geminiFallbackModelsTutor = resolveFallbackModelList(
    geminiModelTutor,
    overrides?.geminiFallbackModelsTutor !== undefined
      ? overrides.geminiFallbackModelsTutor
      : process.env.GEMINI_FALLBACK_MODELS_TUTOR !== undefined &&
          process.env.GEMINI_FALLBACK_MODELS_TUTOR.trim() !== ''
        ? process.env.GEMINI_FALLBACK_MODELS_TUTOR
        : undefined
  ).models;

  const parseCliNetworkArgs = (argv: string[]): { port?: string; host?: string } => {
    if (process.env.VITEST === 'true') return {};
    let cliPort: string | undefined;
    let cliHost: string | undefined;
    for (let i = 2; i < argv.length; i += 1) {
      const arg = argv[i];
      if (arg === '--port' && i + 1 < argv.length) {
        cliPort = argv[i + 1];
        i += 1;
      } else if (arg.startsWith('--port=')) {
        cliPort = arg.slice('--port='.length);
      } else if (arg === '--host' && i + 1 < argv.length) {
        cliHost = argv[i + 1];
        i += 1;
      } else if (arg.startsWith('--host=')) {
        cliHost = arg.slice('--host='.length);
      }
    }
    return { port: cliPort, host: cliHost };
  };
  const cliNet = parseCliNetworkArgs(process.argv);

  const base: ServerConfig = {
    port: parsePositiveInt(cliNet.port ?? process.env.PORT, 3000, 1, 65535),
    host: (cliNet.host ?? process.env.HOST)?.trim() || '0.0.0.0',
    nodeEnv,
    isProduction: nodeEnv === 'production',
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
    geminiModel: defaultGeminiModel,
    geminiModelGenerate,
    geminiModelReview,
    geminiModelTutor,
    geminiFallbackModels: sharedFallbacks,
    geminiFallbackModelsGenerate,
    geminiFallbackModelsReview,
    geminiFallbackModelsTutor,
    geminiDailyQuotaCooldownMs: parsePositiveInt(
      process.env.GEMINI_DAILY_QUOTA_COOLDOWN_MS,
      15 * 60 * 1000,
      50,
      86_400_000
    ),
    geminiTransientCooldownMs: parsePositiveInt(
      process.env.GEMINI_TRANSIENT_COOLDOWN_MS,
      30_000,
      10,
      600_000
    ),
    geminiOutageCooldownMs: parsePositiveInt(
      process.env.GEMINI_OUTAGE_COOLDOWN_MS,
      15_000,
      10,
      600_000
    ),
    geminiTimeoutMs,
    generationDeadlineMs,
    gradingLockTtlMs: parsePositiveInt(
      process.env.GRADING_LOCK_TTL_MS,
      Math.max(geminiTimeoutMs + 15_000, 60_000),
      50,
      600_000
    ),
    maxConcurrentGemini: parsePositiveInt(process.env.MAX_CONCURRENT_GEMINI, 5, 1, 50),
    geminiReserveTokensDesign: parsePositiveInt(process.env.GEMINI_RESERVE_TOKENS_DESIGN, 1800, 100, 100_000),
    geminiReserveTokensGenerate: parsePositiveInt(process.env.GEMINI_RESERVE_TOKENS_GENERATE, 3400, 100, 100_000),
    geminiReserveTokensCorrect: parsePositiveInt(process.env.GEMINI_RESERVE_TOKENS_CORRECT, 2800, 100, 100_000),
    geminiReserveTokensReview: parsePositiveInt(process.env.GEMINI_RESERVE_TOKENS_REVIEW, 1800, 100, 100_000),
    geminiReserveTokensTutor: parsePositiveInt(process.env.GEMINI_RESERVE_TOKENS_TUTOR, 900, 100, 100_000),
    geminiFailureTokenFloor: parsePositiveInt(process.env.GEMINI_FAILURE_TOKEN_FLOOR, 400, 50, 50_000),
    aiReviewMode: (() => {
      const raw = (process.env.AI_REVIEW_MODE || 'complex').trim().toLowerCase();
      if (raw === 'off' || raw === 'always' || raw === 'complex') return raw;
      return 'complex';
    })(),
    generationPipelineMode: (() => {
      const raw = (process.env.GENERATION_PIPELINE_MODE || '').trim().toLowerCase();
      if (raw === 'single_pass' || raw === 'multi_stage') return raw;
      return 'multi_stage';
    })(),
    strictQualityGate: process.env.STRICT_QUALITY_GATE !== 'false',
    maxScenarioQcAttempts: parsePositiveInt(process.env.MAX_SCENARIO_QC_ATTEMPTS, 2, 1, 3),
    maxScenarioCorrectionRounds: parsePositiveInt(process.env.MAX_SCENARIO_CORRECTION_ROUNDS, 2, 1, 3),
    maxJsonBodySize: process.env.MAX_JSON_BODY_SIZE?.trim() || '64kb',
    dynamicGenerateMaxBodySize: process.env.DYNAMIC_GENERATE_MAX_BODY_SIZE?.trim() || '512kb',
    maxAnswerChars: parsePositiveInt(process.env.MAX_ANSWER_CHARS, 6000, 100, 16000),
    maxGeminiOutputChars: parsePositiveInt(process.env.MAX_GEMINI_OUTPUT_CHARS, 40000, 1000, 120000),
    dynamicSessionTtlMs: parsePositiveInt(process.env.DYNAMIC_SESSION_TTL_MS, 30 * 60 * 1000, 1000, 86_400_000),
    campaignSessionTtlMs: parsePositiveInt(process.env.CAMPAIGN_SESSION_TTL_MS, 2 * 60 * 60 * 1000, 1000, 86_400_000),
    maxDynamicSessions: parsePositiveInt(process.env.MAX_DYNAMIC_SESSIONS, 500, 10, 10000),
    maxSavedChallengesPerUser: parsePositiveInt(process.env.MAX_SAVED_CHALLENGES_PER_USER, 100, 1, 5000),
    maxDynamicAttempts: parsePositiveInt(process.env.MAX_DYNAMIC_ATTEMPTS, 3, 1, 10),
    maxGradingRetries: parsePositiveInt(process.env.MAX_GRADING_RETRIES, 2, 0, 5),
    maxDailyFailedGenerations: parsePositiveInt(process.env.MAX_DAILY_FAILED_GENERATIONS, 6, 1, 50),
    rateLimitGenPerMin: parsePositiveInt(process.env.RATE_LIMIT_GEN_PER_MIN, 6, 1, 200),
    rateLimitEvalPerMin: parsePositiveInt(process.env.RATE_LIMIT_EVAL_PER_MIN, 12, 1, 300),
    rateLimitHintPerMin: parsePositiveInt(process.env.RATE_LIMIT_HINT_PER_MIN, 20, 1, 300),
    rateLimitLibraryPerMin: parsePositiveInt(process.env.RATE_LIMIT_LIBRARY_PER_MIN, 60, 1, 600),
    rateLimitLeaderboardPerMin: parsePositiveInt(process.env.RATE_LIMIT_LEADERBOARD_PER_MIN, 20, 1, 300),
    rateLimitTutorPerMin: parsePositiveInt(process.env.RATE_LIMIT_TUTOR_PER_MIN, 20, 1, 300),
    rateLimitFeedbackPerMin: parsePositiveInt(process.env.RATE_LIMIT_FEEDBACK_PER_MIN, 5, 1, 60),
    rateLimitAcademyReadPerMin: parsePositiveInt(process.env.RATE_LIMIT_ACADEMY_READ_PER_MIN, 120, 1, 1000),
    rateLimitAcademyActionPerMin: parsePositiveInt(process.env.RATE_LIMIT_ACADEMY_ACTION_PER_MIN, 45, 1, 600),
    feedbackGlobalDailyLimit: parsePositiveInt(process.env.FEEDBACK_GLOBAL_DAILY_LIMIT, 50, 0, 10_000),
    feedbackMinDwellMs: parsePositiveInt(process.env.FEEDBACK_MIN_DWELL_MS, 800, 0, 30_000),
    resendApiKey: process.env.RESEND_API_KEY?.trim() || '',
    sendgridApiKey: process.env.SENDGRID_API_KEY?.trim() || '',
    smtpHost: process.env.SMTP_HOST?.trim() || '',
    smtpPort: (() => {
      const explicitSecure = process.env.SMTP_SECURE?.trim().toLowerCase();
      const defaultPort = explicitSecure === 'false' ? 587 : 465;
      return parsePositiveInt(process.env.SMTP_PORT, defaultPort, 1, 65535);
    })(),
    smtpSecure: (() => {
      const raw = process.env.SMTP_SECURE?.trim().toLowerCase();
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      const port = parsePositiveInt(process.env.SMTP_PORT, 465, 1, 65535);
      return port === 465;
    })(),
    smtpUser: process.env.SMTP_USER?.trim() || '',
    smtpPass: process.env.SMTP_PASS?.trim() || '',
    smtpAllowInsecure: process.env.SMTP_ALLOW_INSECURE === 'true',
    gmailUser: process.env.GMAIL_USER?.trim() || '',
    gmailAppPassword: process.env.GMAIL_APP_PASSWORD?.replace(/\s+/g, '').trim() || '',
    feedbackFromEmail: process.env.FEEDBACK_FROM_EMAIL?.trim() || '',
    quotaGuestDaily: parsePositiveInt(process.env.QUOTA_GUEST_DAILY, 1, 0, 1000),
    quotaGuestMonthly: parsePositiveInt(process.env.QUOTA_GUEST_MONTHLY, 5, 0, 10000),
    quotaFreeDaily: parsePositiveInt(process.env.QUOTA_FREE_DAILY, 3, 1, 1000),
    quotaFreeMonthly: parsePositiveInt(process.env.QUOTA_FREE_MONTHLY, 30, 1, 10000),
    quotaProDaily: parsePositiveInt(process.env.QUOTA_PRO_DAILY, 20, 1, 5000),
    quotaProMonthly: parsePositiveInt(process.env.QUOTA_PRO_MONTHLY, 300, 1, 50000),
    quotaTutorGuestDaily: parsePositiveInt(process.env.QUOTA_TUTOR_GUEST_DAILY, 3, 0, 1000),
    quotaTutorGuestMonthly: parsePositiveInt(process.env.QUOTA_TUTOR_GUEST_MONTHLY, 15, 0, 20000),
    quotaTutorFreeDaily: parsePositiveInt(process.env.QUOTA_TUTOR_FREE_DAILY, 10, 1, 2000),
    quotaTutorFreeMonthly: parsePositiveInt(process.env.QUOTA_TUTOR_FREE_MONTHLY, 100, 1, 20000),
    quotaTutorProDaily: parsePositiveInt(process.env.QUOTA_TUTOR_PRO_DAILY, 100, 1, 5000),
    quotaTutorProMonthly: parsePositiveInt(process.env.QUOTA_TUTOR_PRO_MONTHLY, 1000, 1, 50000),
    globalGeminiDailyRequests: parsePositiveInt(process.env.GLOBAL_GEMINI_DAILY_REQUESTS, 500, 1, 1_000_000),
    globalGeminiMonthlyRequests: parsePositiveInt(process.env.GLOBAL_GEMINI_MONTHLY_REQUESTS, 10_000, 1, 10_000_000),
    globalGeminiDailyTokens: parsePositiveInt(process.env.GLOBAL_GEMINI_DAILY_TOKENS, 1_000_000, 100, 100_000_000),
    globalGeminiMonthlyTokens: parsePositiveInt(process.env.GLOBAL_GEMINI_MONTHLY_TOKENS, 20_000_000, 100, 100_000_000),
    cleanupIntervalMs: parsePositiveInt(process.env.CLEANUP_INTERVAL_MS, 10 * 60 * 1000, 1000, 86_400_000),
    quotaRetentionDays: parsePositiveInt(process.env.QUOTA_RETENTION_DAYS, 35, 1, 365),
    allowLocalPersistenceInProduction: process.env.ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION === 'true',
    multiInstance:
      process.env.MULTI_INSTANCE === 'true' || process.env.REQUIRE_DISTRIBUTED_STORE === 'true',
    metricsToken: process.env.METRICS_TOKEN?.trim() || '',
    adminEmails,
    developerEmails,
    firebaseProjectId: cleanFirebaseEnvValue(process.env.FIREBASE_PROJECT_ID) || fbFallback.projectId,
    firebaseDatabaseId: (() => {
      const rawDb = cleanFirebaseEnvValue(process.env.FIREBASE_DATABASE_ID);
      if (rawDb && rawDb.length > 1) return rawDb;
      return fbFallback.firestoreDatabaseId;
    })(),
    firestoreAdminEnabled: process.env.FIRESTORE_ADMIN_ENABLED === 'true',
    scenarioSealSecret,
    scenarioSealPreviousSecrets,
    eligibilitySigningSecret,
    eligibilitySigningPreviousSecrets,
    dataDir: process.env.DATA_DIR?.trim() || path.join(ROOT_DIR, 'data'),
    distDir: path.join(ROOT_DIR, 'dist'),
    allowedOrigins: Array.from(new Set(allowedOrigins)),
    fallbackChallengePoolEnabled: process.env.FALLBACK_CHALLENGE_POOL_ENABLED !== 'false',
    validatedPoolInstantServe: process.env.VALIDATED_POOL_INSTANT_SERVE !== 'false',
    poolAutoReplenishEnabled: process.env.POOL_AUTO_REPLENISH_ENABLED === 'true',
    poolTargetPerBucket: parsePositiveInt(process.env.POOL_TARGET_PER_BUCKET, 2, 1, 10),
    poolReplenishIntervalMs: parsePositiveInt(
      process.env.POOL_REPLENISH_INTERVAL_MS,
      15 * 60 * 1000,
      1_000,
      86_400_000
    ),
    poolReplenishMaxPerRun: parsePositiveInt(process.env.POOL_REPLENISH_MAX_PER_RUN, 1, 1, 5),
    poolReplenishMaxConcurrent: parsePositiveInt(
      process.env.POOL_REPLENISH_MAX_CONCURRENT,
      1,
      1,
      2
    ),
  };

  const normalizedOverrideDeveloperEmails = Array.isArray(overrides?.developerEmails)
    ? Array.from(
        new Set(
          overrides.developerEmails
            .filter((e): e is string => typeof e === 'string')
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean)
        )
      )
    : developerEmails;

  const resolvedAiReviewMode = overrides?.aiReviewMode ?? base.aiReviewMode;
  const resolvedPipelineMode =
    overrides?.generationPipelineMode ??
    (process.env.GENERATION_PIPELINE_MODE
      ? base.generationPipelineMode
      : resolvedAiReviewMode === 'off'
        ? 'single_pass'
        : 'multi_stage');

  return {
    ...base,
    ...overrides,
    aiReviewMode: resolvedAiReviewMode,
    generationPipelineMode: resolvedPipelineMode,
    developerEmails: normalizedOverrideDeveloperEmails,
    geminiModel: defaultGeminiModel,
    geminiModelGenerate,
    geminiModelReview,
    geminiModelTutor,
    geminiFallbackModels: sharedFallbacks,
    geminiFallbackModelsGenerate,
    geminiFallbackModelsReview,
    geminiFallbackModelsTutor,
  };
}

export interface EligibilitySigningDiagnostics {
  configured: boolean;
  mode: 'configured' | 'ephemeral_nonprod' | 'unconfigured_fail_closed';
  previousSecretsCount: number;
  message: string;
}

export function getEligibilitySigningDiagnostics(
  config: Pick<
    ServerConfig,
    'isProduction' | 'eligibilitySigningSecret' | 'eligibilitySigningPreviousSecrets'
  >
): EligibilitySigningDiagnostics {
  const configured = Boolean(config.eligibilitySigningSecret.trim());
  const previousSecretsCount = (config.eligibilitySigningPreviousSecrets ?? []).filter((s) =>
    Boolean(s.trim())
  ).length;
  if (configured) {
    return {
      configured: true,
      mode: 'configured',
      previousSecretsCount,
      message:
        previousSecretsCount > 0
          ? `Dedicated ELIGIBILITY_SIGNING_SECRET configured with ${previousSecretsCount} previous rotation key(s).`
          : 'Dedicated ELIGIBILITY_SIGNING_SECRET configured.',
    };
  }
  if (config.isProduction) {
    return {
      configured: false,
      mode: 'unconfigured_fail_closed',
      previousSecretsCount,
      message:
        'ELIGIBILITY_SIGNING_SECRET is missing in production; eligibility-dependent routes will fail closed (HTTP 503).',
    };
  }
  return {
    configured: false,
    mode: 'ephemeral_nonprod',
    previousSecretsCount,
    message:
      'ELIGIBILITY_SIGNING_SECRET is not set in non-production mode; using an isolated process-scoped ephemeral key.',
  };
}

export function validateStartupConfig(
  config: ServerConfig,
  env: NodeJS.ProcessEnv = process.env
): { warnings: string[] } {
  const warnings: string[] = [];
  const missingSharedSealSecret = !config.scenarioSealSecret;
  const usingManagedGeminiKey = config.geminiApiKey.startsWith('__AI');
  const eligibilityDiag = getEligibilitySigningDiagnostics(config);

  if (!eligibilityDiag.configured && config.isProduction) {
    warnings.push(eligibilityDiag.message);
  }

  if (!config.isProduction) {
    if (missingSharedSealSecret && usingManagedGeminiKey) {
      warnings.push(
        'SCENARIO_SEAL_SECRET is not configured. Saved Dynamic Challenges sealed in Preview use the environment-scoped GEMINI_API_KEY and will fail signature verification when resumed in Published until a shared SCENARIO_SEAL_SECRET is set in Settings > Secrets.'
      );
    }
    return { warnings };
  }

  if (config.firestoreAdminEnabled) {
    if (!config.firebaseProjectId) {
      throw new StartupConfigurationError(
        'FIRESTORE_ADMIN_ENABLED=true requires FIREBASE_PROJECT_ID (or a configured firebase-applet-config.json).'
      );
    }
    if (missingSharedSealSecret) {
      warnings.push(
        'SCENARIO_SEAL_SECRET is not configured in production. Set a shared SCENARIO_SEAL_SECRET across Preview and Published deployments so saved Dynamic Challenges remain resumable across environments and API key changes.'
      );
    }
    return { warnings };
  }

  if (config.multiInstance && !config.allowLocalPersistenceInProduction) {
    throw new StartupConfigurationError(
      'Refusing to start in production multi-instance mode with local file persistence. Enable FIRESTORE_ADMIN_ENABLED=true with Cloud Firestore IAM permissions (roles/datastore.user), or explicitly set ALLOW_LOCAL_PERSISTENCE_IN_PRODUCTION=true for verified single-instance deployments.'
    );
  }

  const isCloudRunManaged = Boolean(env.K_SERVICE?.trim() || env.CLOUD_RUN_JOB?.trim());
  warnings.push(
    isCloudRunManaged
      ? 'Running on Cloud Run with local-atomic persistence because FIRESTORE_ADMIN_ENABLED is false. Set FIRESTORE_ADMIN_ENABLED=true with roles/datastore.user and MULTI_INSTANCE=true before scaling beyond 1 instance.'
      : 'Running production mode with local-atomic persistence. Set FIRESTORE_ADMIN_ENABLED=true before scaling beyond 1 instance.'
  );
  if (missingSharedSealSecret) {
    warnings.push(
      'SCENARIO_SEAL_SECRET is not configured in production. Set a shared SCENARIO_SEAL_SECRET across Preview and Published deployments so saved Dynamic Challenges remain resumable across environments and API key changes.'
    );
  }
  return { warnings };
}
