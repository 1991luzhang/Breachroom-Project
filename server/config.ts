import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

export interface ServerConfig {
  port: number;
  host: string;
  nodeEnv: string;
  isProduction: boolean;
  geminiApiKey: string;
  geminiModel: string;
  geminiTimeoutMs: number;
  gradingLockTtlMs: number;
  maxConcurrentGemini: number;
  maxJsonBodySize: string;
  maxAnswerChars: number;
  maxGeminiOutputChars: number;
  dynamicSessionTtlMs: number;
  maxDynamicSessions: number;
  maxGradingRetries: number;
  maxDailyFailedGenerations: number;
  rateLimitGenPerMin: number;
  rateLimitEvalPerMin: number;
  rateLimitHintPerMin: number;
  rateLimitLeaderboardPerMin: number;
  quotaGuestDaily: number;
  quotaFreeDaily: number;
  quotaFreeMonthly: number;
  quotaProDaily: number;
  quotaProMonthly: number;
  globalGeminiDailyRequests: number;
  globalGeminiMonthlyRequests: number;
  globalGeminiDailyTokens: number;
  globalGeminiMonthlyTokens: number;
  metricsToken: string;
  adminEmails: string[];
  firebaseProjectId: string;
  firebaseDatabaseId: string;
  firestoreAdminEnabled: boolean;
  dataDir: string;
  distDir: string;
  allowedOrigins: string[];
}

function parsePositiveInt(raw: string | undefined, fallback: number, min = 1, max = 100_000_000): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function readFirebaseConfigFallback(): { projectId: string; firestoreDatabaseId: string } {
  try {
    const configPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return { projectId: '', firestoreDatabaseId: '' };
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
    return { projectId: '', firestoreDatabaseId: '' };
  }
}

export function loadServerConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  const fbFallback = readFirebaseConfigFallback();
  const nodeEnv = process.env.NODE_ENV?.trim() || 'development';
  const rawOrigins = process.env.ALLOWED_ORIGINS?.trim() || '';
  const allowedOrigins = rawOrigins
    ? rawOrigins.split(',').map((o) => o.trim()).filter(Boolean)
    : [];
  if (process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL') {
    allowedOrigins.push(process.env.APP_URL.trim());
  }

  const geminiTimeoutMs = parsePositiveInt(process.env.GEMINI_TIMEOUT_MS, 45_000, 50, 120_000);
  const rawAdmins = process.env.ADMIN_EMAILS?.trim() || '';
  const adminEmails = rawAdmins
    ? rawAdmins.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
    : [];

  const base: ServerConfig = {
    port: parsePositiveInt(process.env.PORT, 3000, 1, 65535),
    host: process.env.HOST?.trim() || '0.0.0.0',
    nodeEnv,
    isProduction: nodeEnv === 'production',
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite',
    geminiTimeoutMs,
    gradingLockTtlMs: parsePositiveInt(
      process.env.GRADING_LOCK_TTL_MS,
      Math.max(geminiTimeoutMs + 15_000, 60_000),
      50,
      600_000
    ),
    maxConcurrentGemini: parsePositiveInt(process.env.MAX_CONCURRENT_GEMINI, 5, 1, 50),
    maxJsonBodySize: process.env.MAX_JSON_BODY_SIZE?.trim() || '64kb',
    maxAnswerChars: parsePositiveInt(process.env.MAX_ANSWER_CHARS, 4000, 100, 16000),
    maxGeminiOutputChars: parsePositiveInt(process.env.MAX_GEMINI_OUTPUT_CHARS, 24000, 1000, 100000),
    dynamicSessionTtlMs: parsePositiveInt(process.env.DYNAMIC_SESSION_TTL_MS, 30 * 60 * 1000, 1000, 86_400_000),
    maxDynamicSessions: parsePositiveInt(process.env.MAX_DYNAMIC_SESSIONS, 500, 10, 10000),
    maxGradingRetries: parsePositiveInt(process.env.MAX_GRADING_RETRIES, 2, 0, 5),
    maxDailyFailedGenerations: parsePositiveInt(process.env.MAX_DAILY_FAILED_GENERATIONS, 6, 1, 50),
    rateLimitGenPerMin: parsePositiveInt(process.env.RATE_LIMIT_GEN_PER_MIN, 6, 1, 200),
    rateLimitEvalPerMin: parsePositiveInt(process.env.RATE_LIMIT_EVAL_PER_MIN, 12, 1, 300),
    rateLimitHintPerMin: parsePositiveInt(process.env.RATE_LIMIT_HINT_PER_MIN, 20, 1, 300),
    rateLimitLeaderboardPerMin: parsePositiveInt(process.env.RATE_LIMIT_LEADERBOARD_PER_MIN, 20, 1, 300),
    quotaGuestDaily: parsePositiveInt(process.env.QUOTA_GUEST_DAILY, 2, 0, 1000),
    quotaFreeDaily: parsePositiveInt(process.env.QUOTA_FREE_DAILY, 5, 1, 1000),
    quotaFreeMonthly: parsePositiveInt(process.env.QUOTA_FREE_MONTHLY, 40, 1, 10000),
    quotaProDaily: parsePositiveInt(process.env.QUOTA_PRO_DAILY, 50, 1, 5000),
    quotaProMonthly: parsePositiveInt(process.env.QUOTA_PRO_MONTHLY, 500, 1, 50000),
    globalGeminiDailyRequests: parsePositiveInt(process.env.GLOBAL_GEMINI_DAILY_REQUESTS, 500, 1, 1_000_000),
    globalGeminiMonthlyRequests: parsePositiveInt(process.env.GLOBAL_GEMINI_MONTHLY_REQUESTS, 10_000, 1, 10_000_000),
    globalGeminiDailyTokens: parsePositiveInt(process.env.GLOBAL_GEMINI_DAILY_TOKENS, 1_000_000, 100, 100_000_000),
    globalGeminiMonthlyTokens: parsePositiveInt(process.env.GLOBAL_GEMINI_MONTHLY_TOKENS, 20_000_000, 100, 100_000_000),
    metricsToken: process.env.METRICS_TOKEN?.trim() || '',
    adminEmails,
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID?.trim() || fbFallback.projectId,
    firebaseDatabaseId: process.env.FIREBASE_DATABASE_ID?.trim() || fbFallback.firestoreDatabaseId,
    firestoreAdminEnabled: process.env.FIRESTORE_ADMIN_ENABLED === 'true',
    dataDir: process.env.DATA_DIR?.trim() || path.join(ROOT_DIR, 'data'),
    distDir: path.join(ROOT_DIR, 'dist'),
    allowedOrigins: Array.from(new Set(allowedOrigins)),
  };

  return { ...base, ...overrides };
}
