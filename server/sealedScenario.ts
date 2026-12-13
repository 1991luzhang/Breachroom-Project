import crypto from 'crypto';
import zlib from 'zlib';
import type { ServerConfig } from './config';
import type { ChallengeDifficulty } from './entitlements';
import type {
  DynamicEvaluationPayload,
  SavedChallengeAttemptRecord,
  SavedInvestigationDraft,
  SavedScenarioRecord,
  SavedStructuredReport,
  UserSavedChallengeEntry,
} from './store';

const SEALED_SCENARIO_PREFIX = 'brs1';
const MAX_SEALED_TOKEN_CHARS = 65_536;
const NONPROD_FALLBACK_SEAL_KEY = 'breachroom-nonprod-local-seal-key-v1';

export class InvalidSealedScenarioError extends Error {
  readonly code: string;

  constructor(message: string, code = 'invalid_sealed_scenario') {
    super(message);
    this.name = 'InvalidSealedScenarioError';
    this.code = code;
  }
}

export interface RehydrationClientSnapshot {
  status?: 'unfinished' | 'completed';
  solved?: boolean;
  gaveUp?: boolean;
  solutionUnlocked?: boolean;
  bestScore?: number;
  bestScorePercent?: number;
  attemptsCount?: number;
  maxAttempts?: number;
  replayCount?: number;
  hintsRevealed?: number;
  favorite?: boolean;
  lastPlayedAt?: string;
  completedAt?: string | null;
  draftState?: SavedInvestigationDraft | null;
  latestEvaluation?: DynamicEvaluationPayload | null;
  lastSubmittedAnswer?: string | null;
  attemptHistory?: SavedChallengeAttemptRecord[];
}

function resolveSealSecretKey(config: Pick<ServerConfig, 'isProduction' | 'geminiApiKey'>): Buffer {
  const configured = process.env.SCENARIO_SEAL_SECRET?.trim() || config.geminiApiKey?.trim() || '';
  if (!configured) {
    if (config.isProduction) {
      throw new InvalidSealedScenarioError(
        'Server scenario sealing secret is not configured in production.',
        'seal_secret_missing'
      );
    }
    return crypto
      .createHmac('sha256', NONPROD_FALLBACK_SEAL_KEY)
      .update('breachroom:sealed-scenario:v1')
      .digest();
  }
  return crypto
    .createHmac('sha256', configured)
    .update('breachroom:sealed-scenario:v1')
    .digest();
}

function stripTransientFieldsForSealing(scenario: SavedScenarioRecord): SavedScenarioRecord {
  const { canonicalScenario: _canonical, qualityAssurance: _qa, ...compact } = scenario;
  return compact;
}

function buildAad(uid: string, challengeId: string): Buffer {
  return Buffer.from(`${uid}:${challengeId}`, 'utf8');
}

export function sealScenarioRecord(
  scenario: SavedScenarioRecord,
  config: Pick<ServerConfig, 'isProduction' | 'geminiApiKey'>
): string {
  const key = resolveSealSecretKey(config);
  const compact = stripTransientFieldsForSealing(scenario);
  const json = JSON.stringify(compact);
  const compressed = zlib.deflateSync(Buffer.from(json, 'utf8'), { level: 9 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(buildAad(scenario.ownerUid, scenario.challengeId));
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();
  const token = [
    SEALED_SCENARIO_PREFIX,
    iv.toString('base64url'),
    authTag.toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
  if (token.length > MAX_SEALED_TOKEN_CHARS) {
    throw new InvalidSealedScenarioError(
      'Sealed scenario exceeds maximum permitted token size.',
      'sealed_scenario_too_large'
    );
  }
  return token;
}

function isValidSealedScenarioObject(
  parsed: unknown,
  expectedUid: string,
  expectedChallengeId: string
): parsed is SavedScenarioRecord {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const rec = parsed as Record<string, unknown>;
  if (rec.ownerUid !== expectedUid || rec.challengeId !== expectedChallengeId) return false;
  if (typeof rec.title !== 'string' || !rec.title.trim()) return false;
  if (typeof rec.domain !== 'string' || !rec.domain.trim()) return false;
  if (
    rec.difficulty !== 'Easy' &&
    rec.difficulty !== 'Medium' &&
    rec.difficulty !== 'Hard' &&
    rec.difficulty !== 'Expert'
  ) {
    return false;
  }
  if (typeof rec.briefing !== 'string' || typeof rec.objective !== 'string') return false;
  if (!Array.isArray(rec.evidence)) return false;
  if (!Array.isArray(rec.hints) || rec.hints.length !== 3) return false;
  if (typeof rec.expectedAnswer !== 'string' || !Array.isArray(rec.evaluationCriteria)) {
    return false;
  }
  return true;
}

export function unsealScenarioRecord(
  token: string,
  expectedUid: string,
  expectedChallengeId: string,
  config: Pick<ServerConfig, 'isProduction' | 'geminiApiKey'>
): SavedScenarioRecord {
  if (
    typeof token !== 'string' ||
    token.length < 20 ||
    token.length > MAX_SEALED_TOKEN_CHARS
  ) {
    throw new InvalidSealedScenarioError('Invalid sealed scenario token length.');
  }
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== SEALED_SCENARIO_PREFIX) {
    throw new InvalidSealedScenarioError('Malformed sealed scenario token format.');
  }
  const [, ivB64, tagB64, ciphertextB64] = parts;
  let iv: Buffer;
  let authTag: Buffer;
  let ciphertext: Buffer;
  try {
    iv = Buffer.from(ivB64, 'base64url');
    authTag = Buffer.from(tagB64, 'base64url');
    ciphertext = Buffer.from(ciphertextB64, 'base64url');
  } catch {
    throw new InvalidSealedScenarioError('Malformed sealed scenario encoding.');
  }
  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length < 1) {
    throw new InvalidSealedScenarioError('Invalid sealed scenario cryptographic envelope.');
  }

  const key = resolveSealSecretKey(config);
  let inflated: Buffer;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(buildAad(expectedUid, expectedChallengeId));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    inflated = zlib.inflateSync(decrypted, { maxOutputLength: 1024 * 1024 });
  } catch {
    throw new InvalidSealedScenarioError(
      'Sealed scenario signature verification failed or belongs to another account.',
      'sealed_scenario_auth_failed'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(inflated.toString('utf8'));
  } catch {
    throw new InvalidSealedScenarioError('Corrupted sealed scenario payload.');
  }

  if (!isValidSealedScenarioObject(parsed, expectedUid, expectedChallengeId)) {
    throw new InvalidSealedScenarioError('Sealed scenario failed ownership or schema validation.');
  }

  return parsed;
}

export function signCompletionProof(
  uid: string,
  challengeId: string,
  config: Pick<ServerConfig, 'isProduction' | 'geminiApiKey'>
): string {
  const key = resolveSealSecretKey(config);
  return crypto
    .createHmac('sha256', key)
    .update(`completed:${uid}:${challengeId}`)
    .digest('base64url');
}

export function verifyCompletionProof(
  proof: unknown,
  uid: string,
  challengeId: string,
  config: Pick<ServerConfig, 'isProduction' | 'geminiApiKey'>
): boolean {
  if (typeof proof !== 'string' || !proof.trim()) return false;
  const expected = signCompletionProof(uid, challengeId, config);
  const a = Buffer.from(proof.trim(), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeIsoTimestamp(raw: unknown, fallbackIso: string): string {
  if (typeof raw === 'string' && raw.trim().length > 0 && !Number.isNaN(Date.parse(raw))) {
    return new Date(raw).toISOString();
  }
  return fallbackIso;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeRehydrationDraft(
  raw: unknown,
  maxAnswerChars: number
): SavedInvestigationDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const answer = typeof obj.answer === 'string' ? obj.answer.slice(0, maxAnswerChars) : '';
  const notes = typeof obj.notes === 'string' ? obj.notes.slice(0, maxAnswerChars) : '';
  const answerFormat = obj.answerFormat === 'structured' ? 'structured' : 'freeform';
  const bookmarkedEvidenceIds = Array.isArray(obj.bookmarkedEvidenceIds)
    ? obj.bookmarkedEvidenceIds
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .slice(0, 50)
    : [];
  const markedLines: Record<string, number[]> = {};
  if (obj.markedLines && typeof obj.markedLines === 'object' && !Array.isArray(obj.markedLines)) {
    for (const [artifactId, lines] of Object.entries(
      obj.markedLines as Record<string, unknown>
    ).slice(0, 30)) {
      if (!Array.isArray(lines)) continue;
      const validLines = lines
        .filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100_000)
        .slice(0, 100);
      if (validLines.length > 0) {
        markedLines[artifactId.slice(0, 64)] = validLines;
      }
    }
  }
  let structuredReport: SavedStructuredReport | undefined;
  if (
    obj.structuredReport &&
    typeof obj.structuredReport === 'object' &&
    !Array.isArray(obj.structuredReport)
  ) {
    const rawReport = obj.structuredReport as Record<string, unknown>;
    const clampReportField = (field: unknown) =>
      typeof field === 'string' ? field.slice(0, 3000) : '';
    structuredReport = {
      rootCause: clampReportField(rawReport.rootCause),
      supportingEvidence: clampReportField(rawReport.supportingEvidence),
      impactAssessment: clampReportField(rawReport.impactAssessment),
      containment: clampReportField(rawReport.containment),
      remediation: clampReportField(rawReport.remediation),
      verification: clampReportField(rawReport.verification),
    };
  }
  return {
    answer,
    answerFormat,
    ...(structuredReport ? { structuredReport } : {}),
    notes,
    bookmarkedEvidenceIds,
    markedLines,
    updatedAt: sanitizeIsoTimestamp(obj.updatedAt, new Date().toISOString()),
  };
}

function sanitizeRehydrationEvaluation(
  raw: unknown,
  scenario: SavedScenarioRecord,
  verifiedCompletion: boolean
): DynamicEvaluationPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const scorePercent = clampInt(obj.scorePercent, 0, 100, 0);
  const score = clampInt(obj.score, 0, scenario.maxScore, 0);
  const maxAttempts = clampInt(obj.maxAttempts, 1, 10, 3);
  const attemptsUsed = clampInt(obj.attemptsUsed, 0, maxAttempts, 0);
  const hintsUsed = clampInt(obj.hintsUsed, 0, 3, 0);
  const resultStatus =
    obj.resultStatus === 'correct' || obj.resultStatus === 'partially_correct'
      ? obj.resultStatus
      : 'incorrect';
  const sanitizeStrList = (val: unknown) =>
    Array.isArray(val)
      ? val.filter((item): item is string => typeof item === 'string').slice(0, 20)
      : [];
  const feedback =
    typeof obj.feedback === 'string' && obj.feedback.trim()
      ? obj.feedback.slice(0, 4000)
      : 'Restored saved evaluation.';
  const completed = verifiedCompletion && Boolean(obj.completed);
  return {
    sessionId: typeof obj.sessionId === 'string' ? obj.sessionId.slice(0, 80) : scenario.challengeId,
    resultStatus,
    correct: resultStatus === 'correct' && Boolean(obj.correct),
    scorePercent,
    score,
    pointsAwarded: 0,
    maxScore: scenario.maxScore,
    hintsUsed,
    hintPenalty: hintsUsed * 75,
    feedback,
    whatYouGotRight: sanitizeStrList(obj.whatYouGotRight ?? obj.keyPointsCovered),
    whatYouMissed: sanitizeStrList(obj.whatYouMissed ?? obj.keyPointsMissed),
    keyPointsCovered: sanitizeStrList(obj.keyPointsCovered ?? obj.whatYouGotRight),
    keyPointsMissed: sanitizeStrList(obj.keyPointsMissed ?? obj.whatYouMissed),
    recommendedNextSteps: sanitizeStrList(obj.recommendedNextSteps),
    attemptsUsed,
    maxAttempts,
    attemptsRemaining: completed ? 0 : Math.max(0, maxAttempts - attemptsUsed),
    canRetry: !completed && attemptsUsed < maxAttempts,
    completed,
    gaveUp: verifiedCompletion && Boolean(obj.gaveUp),
    alreadySubmitted: true,
    solutionBreakdown: null,
  };
}

export function sanitizeRehydrationSnapshot(params: {
  rawSnapshot: unknown;
  scenario: SavedScenarioRecord;
  uid: string;
  defaultMaxAttempts: number;
  maxAnswerChars: number;
  verifiedCompletion: boolean;
}): {
  entry: Omit<UserSavedChallengeEntry, 'entryId'>;
  attempts: SavedChallengeAttemptRecord[];
} {
  const { rawSnapshot, scenario, uid, defaultMaxAttempts, maxAnswerChars, verifiedCompletion } = params;
  const obj =
    rawSnapshot && typeof rawSnapshot === 'object' && !Array.isArray(rawSnapshot)
      ? (rawSnapshot as Record<string, unknown>)
      : {};
  const maxAttempts = clampInt(obj.maxAttempts, 1, 10, defaultMaxAttempts);
  const attemptsCount = clampInt(obj.attemptsCount, 0, maxAttempts, 0);
  const hintsRevealed = clampInt(obj.hintsRevealed, 0, 3, 0);
  const bestScore = clampInt(obj.bestScore, 0, scenario.maxScore, 0);
  const bestScorePercent = clampInt(obj.bestScorePercent, 0, 100, 0);
  const replayCount = clampInt(obj.replayCount, 0, 500, 0);
  const lastPlayedAt = sanitizeIsoTimestamp(obj.lastPlayedAt, scenario.generatedAt);

  // Security: Only server-signed completionProof (verified HMAC) may unlock completed status & solution breakdown
  const solved = verifiedCompletion && Boolean(obj.solved);
  const gaveUp = verifiedCompletion && Boolean(obj.gaveUp);
  const wantsCompleted = verifiedCompletion;
  const status: 'unfinished' | 'completed' = wantsCompleted ? 'completed' : 'unfinished';
  const solutionUnlocked = verifiedCompletion;
  const completedAt = wantsCompleted
    ? sanitizeIsoTimestamp(obj.completedAt, lastPlayedAt)
    : null;

  const draftState = sanitizeRehydrationDraft(obj.draftState, maxAnswerChars);
  const latestEvaluation = sanitizeRehydrationEvaluation(
    obj.latestEvaluation,
    scenario,
    verifiedCompletion
  );
  const lastSubmittedAnswer =
    typeof obj.lastSubmittedAnswer === 'string'
      ? obj.lastSubmittedAnswer.slice(0, maxAnswerChars)
      : null;

  const rawAttempts = Array.isArray(obj.attemptHistory) ? obj.attemptHistory : [];
  const attempts: SavedChallengeAttemptRecord[] = [];
  for (const item of rawAttempts.slice(-25)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const evalObj = sanitizeRehydrationEvaluation(rec.evaluation, scenario, verifiedCompletion);
    if (!evalObj) continue;
    attempts.push({
      attemptId:
        typeof rec.attemptId === 'string' && rec.attemptId.trim()
          ? rec.attemptId.slice(0, 64)
          : crypto.randomUUID(),
      challengeId: scenario.challengeId,
      sessionId:
        typeof rec.sessionId === 'string' && rec.sessionId.trim()
          ? rec.sessionId.slice(0, 64)
          : scenario.challengeId,
      uid,
      runMode: rec.runMode === 'replay' ? 'replay' : 'primary',
      attemptNumber: clampInt(rec.attemptNumber, 1, maxAttempts, 1),
      submittedAnswer:
        typeof rec.submittedAnswer === 'string'
          ? rec.submittedAnswer.slice(0, maxAnswerChars)
          : '',
      evaluation: evalObj,
      createdAt: sanitizeIsoTimestamp(rec.createdAt, lastPlayedAt),
    });
  }

  return {
    entry: {
      challengeId: scenario.challengeId,
      uid,
      incidentId: scenario.incidentId,
      title: scenario.title,
      domain: scenario.domain,
      difficulty: scenario.difficulty as ChallengeDifficulty,
      severity: scenario.severity,
      environment: scenario.environment,
      maxScore: scenario.maxScore,
      source: scenario.source,
      version: scenario.version,
      generatedAt: scenario.generatedAt,
      status,
      solved,
      gaveUp,
      solutionUnlocked,
      bestScore,
      bestScorePercent,
      attemptsCount,
      maxAttempts,
      replayCount,
      hintsRevealed,
      favorite: Boolean(obj.favorite),
      lastPlayedAt,
      completedAt,
      activeSessionId: null,
      draftState,
      latestEvaluation,
      lastSubmittedAnswer,
    },
    attempts,
  };
}
