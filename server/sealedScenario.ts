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
import {
  normalizeRawDynamicSelectionTasks,
  type DynamicFieldEvaluation,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from './dynamicGrader';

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

const DIFFICULTY_DEFAULT_MAX_SCORE: Record<ChallengeDifficulty, number> = {
  Easy: 600,
  Medium: 800,
  Hard: 1000,
  Expert: 1200,
};

function deriveSealKey(secret: string): Buffer {
  return crypto
    .createHmac('sha256', secret)
    .update('breachroom:sealed-scenario:v1')
    .digest();
}

export type ScenarioSealConfig = Pick<ServerConfig, 'isProduction' | 'geminiApiKey'> & {
  scenarioSealSecret?: string;
  scenarioSealPreviousSecrets?: string[];
};

function resolveCandidateSealSecretKeys(
  config: ScenarioSealConfig
): Buffer[] {
  const rawSecrets: string[] = [];
  const pushUnique = (val: string | undefined | null) => {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed && !rawSecrets.includes(trimmed)) {
      rawSecrets.push(trimmed);
    }
  };

  // 1. Dedicated primary seal secret (required for cross-environment Preview <-> Published stability)
  const configuredPrimary =
    config.scenarioSealSecret !== undefined
      ? config.scenarioSealSecret
      : process.env.SCENARIO_SEAL_SECRET;
  pushUnique(configuredPrimary);

  // 2. Optional rotated/previous secrets (comma-separated) for seamless zero-downtime key rotation
  const configuredPrevious =
    config.scenarioSealPreviousSecrets !== undefined
      ? config.scenarioSealPreviousSecrets
      : typeof process.env.SCENARIO_SEAL_PREVIOUS_SECRETS === 'string'
        ? process.env.SCENARIO_SEAL_PREVIOUS_SECRETS.split(',')
        : [];
  for (const part of configuredPrevious.slice(0, 10)) {
    pushUnique(part);
  }

  // 3. Fallback to GEMINI_API_KEY so challenges sealed before SCENARIO_SEAL_SECRET was introduced remain recoverable
  pushUnique(config.geminiApiKey);

  if (rawSecrets.length === 0) {
    if (config.isProduction) {
      throw new InvalidSealedScenarioError(
        'Server scenario sealing secret is not configured in production.',
        'seal_secret_missing'
      );
    }
    return [deriveSealKey(NONPROD_FALLBACK_SEAL_KEY)];
  }

  const keys = rawSecrets.map(deriveSealKey);
  if (!config.isProduction) {
    keys.push(deriveSealKey(NONPROD_FALLBACK_SEAL_KEY));
  }
  return keys;
}

function resolveSealSecretKey(config: ScenarioSealConfig): Buffer {
  return resolveCandidateSealSecretKeys(config)[0];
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
  config: ScenarioSealConfig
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

function normalizeUnsealedScenarioRecord(
  parsed: unknown,
  expectedUid: string,
  expectedChallengeId: string
): SavedScenarioRecord | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  if (rec.ownerUid !== expectedUid || rec.challengeId !== expectedChallengeId) return null;
  if (typeof rec.title !== 'string' || !rec.title.trim()) return null;
  if (typeof rec.domain !== 'string' || !rec.domain.trim()) return null;
  if (
    rec.difficulty !== 'Easy' &&
    rec.difficulty !== 'Medium' &&
    rec.difficulty !== 'Hard' &&
    rec.difficulty !== 'Expert'
  ) {
    return null;
  }
  if (typeof rec.briefing !== 'string' || typeof rec.objective !== 'string') return null;
  if (!Array.isArray(rec.evidence)) return null;
  if (
    !Array.isArray(rec.hints) ||
    rec.hints.length < 1 ||
    rec.hints.length > 3 ||
    !rec.hints.every((h) => typeof h === 'string')
  ) {
    return null;
  }
  if (typeof rec.expectedAnswer !== 'string' || !Array.isArray(rec.evaluationCriteria)) {
    return null;
  }

  const difficulty = rec.difficulty as ChallengeDifficulty;
  const sanitizeStrings = (val: unknown): string[] =>
    Array.isArray(val) ? val.filter((item): item is string => typeof item === 'string') : [];
  const defaultMaxScore = DIFFICULTY_DEFAULT_MAX_SCORE[difficulty] ?? 1000;
  const maxScore =
    typeof rec.maxScore === 'number' && Number.isFinite(rec.maxScore) && rec.maxScore > 0
      ? Math.round(rec.maxScore)
      : defaultMaxScore;
  const generatedAt = sanitizeIsoTimestamp(rec.generatedAt, new Date().toISOString());
  const source: SavedScenarioRecord['source'] =
    rec.source === 'offline_practice' ? 'offline_practice' : 'live_generated';
  const severity: SavedScenarioRecord['severity'] =
    rec.severity === 'Low' ||
    rec.severity === 'Medium' ||
    rec.severity === 'High' ||
    rec.severity === 'Critical'
      ? rec.severity
      : 'Medium';
  const incidentId =
    typeof rec.incidentId === 'string' && rec.incidentId.trim()
      ? rec.incidentId.trim()
      : `INC-${expectedChallengeId.slice(0, 8).toUpperCase()}`;
  const environment =
    typeof rec.environment === 'string' && rec.environment.trim()
      ? rec.environment.trim()
      : 'Enterprise Environment';
  const rawHints = rec.hints as string[];
  const normalizedHints: [string, string, string] = [
    rawHints[0] ?? 'Review the primary incident evidence carefully.',
    rawHints[1] ?? rawHints[0] ?? 'Correlate timestamps and identifiers across artifacts.',
    rawHints[2] ?? rawHints[rawHints.length - 1] ?? 'Verify containment and remediation steps.',
  ];

  let investigationFields: DynamicInvestigationField[] | undefined;
  let gradingRules: DynamicFieldGradingRule[] | undefined;
  if (Array.isArray(rec.investigationFields) && rec.investigationFields.length > 0) {
    const rawRules = Array.isArray(rec.gradingRules)
      ? (rec.gradingRules as DynamicFieldGradingRule[])
      : [];
    const ruleMap = new Map(
      rawRules
        .filter((r): r is DynamicFieldGradingRule => Boolean(r && typeof r.fieldId === 'string'))
        .map((r) => [r.fieldId, r])
    );
    const mergedRaw = (rec.investigationFields as Array<Record<string, unknown>>).map((field) => {
      const rule = typeof field.id === 'string' ? ruleMap.get(field.id) : undefined;
      return {
        ...field,
        ...(rule
          ? {
              canonicalAnswer: rule.canonicalAnswer,
              optionExplanations: rule.optionExplanations,
              missedGuidance: rule.missedGuidance,
              correctFeedback: rule.correctFeedback,
              critical: rule.critical,
            }
          : {}),
      };
    });
    const normalizedTasks = normalizeRawDynamicSelectionTasks(mergedRaw);
    if (normalizedTasks.investigationFields.length > 0) {
      investigationFields = normalizedTasks.investigationFields;
      gradingRules = normalizedTasks.gradingRules;
    }
  }

  return {
    ...(rec as unknown as SavedScenarioRecord),
    ownerUid: expectedUid,
    challengeId: expectedChallengeId,
    incidentId,
    environment,
    severity,
    title: rec.title,
    domain: rec.domain,
    difficulty,
    briefing: rec.briefing,
    objective: rec.objective,
    evidence: rec.evidence as SavedScenarioRecord['evidence'],
    topology: (rec.topology as SavedScenarioRecord['topology']) ?? null,
    ...(investigationFields ? { investigationFields } : {}),
    ...(gradingRules ? { gradingRules } : {}),
    hints: normalizedHints,
    expectedAnswer: rec.expectedAnswer,
    evaluationCriteria: sanitizeStrings(rec.evaluationCriteria),
    explanation: typeof rec.explanation === 'string' ? rec.explanation : rec.expectedAnswer,
    stepByStepExplanation: sanitizeStrings(rec.stepByStepExplanation),
    keyEvidenceSupportingSolution: sanitizeStrings(rec.keyEvidenceSupportingSolution),
    cybersecurityConcepts: sanitizeStrings(rec.cybersecurityConcepts),
    defensiveRecommendations: sanitizeStrings(rec.defensiveRecommendations),
    recommendedReportSections: Array.isArray(rec.recommendedReportSections)
      ? sanitizeStrings(rec.recommendedReportSections)
      : undefined,
    maxScore,
    source,
    version: typeof rec.version === 'number' && Number.isFinite(rec.version) ? rec.version : 1,
    generatedAt,
  };
}

export function unsealScenarioRecord(
  token: string,
  expectedUid: string,
  expectedChallengeId: string,
  config: ScenarioSealConfig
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

  const candidateKeys = resolveCandidateSealSecretKeys(config);
  const aad = buildAad(expectedUid, expectedChallengeId);
  let inflated: Buffer | null = null;
  for (const key of candidateKeys) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(aad);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      inflated = zlib.inflateSync(decrypted, { maxOutputLength: 1024 * 1024 });
      break;
    } catch {
      // Try next candidate key if configured (supports seamless key rotation)
    }
  }
  if (!inflated) {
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

  const normalized = normalizeUnsealedScenarioRecord(parsed, expectedUid, expectedChallengeId);
  if (!normalized) {
    throw new InvalidSealedScenarioError('Sealed scenario failed ownership or schema validation.');
  }

  return normalized;
}

export function isSealedWithPrimaryKey(
  token: unknown,
  expectedUid: string,
  expectedChallengeId: string,
  config: ScenarioSealConfig
): boolean {
  if (
    typeof token !== 'string' ||
    token.length < 20 ||
    token.length > MAX_SEALED_TOKEN_CHARS
  ) {
    return false;
  }
  const parts = token.split('.');
  if (parts.length !== 4 || parts[0] !== SEALED_SCENARIO_PREFIX) {
    return false;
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
    return false;
  }
  if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length < 1) {
    return false;
  }

  try {
    const primaryKey = resolveSealSecretKey(config);
    const decipher = crypto.createDecipheriv('aes-256-gcm', primaryKey, iv);
    decipher.setAAD(buildAad(expectedUid, expectedChallengeId));
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const inflated = zlib.inflateSync(decrypted, { maxOutputLength: 1024 * 1024 });
    const parsed = JSON.parse(inflated.toString('utf8'));
    return normalizeUnsealedScenarioRecord(parsed, expectedUid, expectedChallengeId) !== null;
  } catch {
    return false;
  }
}

export function signCompletionProof(
  uid: string,
  challengeId: string,
  config: ScenarioSealConfig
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
  config: ScenarioSealConfig
): boolean {
  if (typeof proof !== 'string' || !proof.trim()) return false;
  const trimmed = proof.trim();
  const a = Buffer.from(trimmed, 'utf8');
  let candidateKeys: Buffer[];
  try {
    candidateKeys = resolveCandidateSealSecretKeys(config);
  } catch {
    return false;
  }
  for (const key of candidateKeys) {
    const expected = crypto
      .createHmac('sha256', key)
      .update(`completed:${uid}:${challengeId}`)
      .digest('base64url');
    const b = Buffer.from(expected, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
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
  const answerFormat: SavedInvestigationDraft['answerFormat'] =
    obj.answerFormat === 'selection'
      ? 'selection'
      : obj.answerFormat === 'structured'
        ? 'structured'
        : 'freeform';
  let selectedAnswers: Record<string, string | string[]> | undefined;
  if (
    obj.selectedAnswers &&
    typeof obj.selectedAnswers === 'object' &&
    !Array.isArray(obj.selectedAnswers)
  ) {
    const cleanSelected: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(obj.selectedAnswers as Record<string, unknown>).slice(0, 20)) {
      const key = k.trim().slice(0, 64);
      if (!key) continue;
      if (typeof v === 'string') {
        cleanSelected[key] = v.trim().slice(0, 128);
      } else if (Array.isArray(v)) {
        cleanSelected[key] = v
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 128))
          .slice(0, 16);
      }
    }
    if (Object.keys(cleanSelected).length > 0) {
      selectedAnswers = cleanSelected;
    }
  }
  let optionOrderByField: Record<string, string[]> | undefined;
  if (
    obj.optionOrderByField &&
    typeof obj.optionOrderByField === 'object' &&
    !Array.isArray(obj.optionOrderByField)
  ) {
    const cleanOrder: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(obj.optionOrderByField as Record<string, unknown>).slice(0, 20)) {
      const key = k.trim().slice(0, 64);
      if (!key || !Array.isArray(v)) continue;
      const ids = v
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 128))
        .slice(0, 16);
      if (ids.length > 0) {
        cleanOrder[key] = ids;
      }
    }
    if (Object.keys(cleanOrder).length > 0) {
      optionOrderByField = cleanOrder;
    }
  }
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
  const playMode =
    obj.playMode === 'timed' || obj.playMode === 'learning' ? obj.playMode : undefined;
  const rawElapsed = obj.elapsedSeconds !== undefined ? Number(obj.elapsedSeconds) : undefined;
  const elapsedSeconds =
    rawElapsed !== undefined && Number.isFinite(rawElapsed)
      ? Math.min(86_400, Math.max(0, Math.round(rawElapsed)))
      : undefined;
  return {
    answer,
    answerFormat,
    ...(selectedAnswers ? { selectedAnswers } : {}),
    ...(optionOrderByField ? { optionOrderByField } : {}),
    ...(structuredReport ? { structuredReport } : {}),
    notes,
    bookmarkedEvidenceIds,
    markedLines,
    ...(elapsedSeconds !== undefined ? { elapsedSeconds } : {}),
    ...(playMode !== undefined ? { playMode } : {}),
    ...(typeof obj.completed === 'boolean' ? { completed: obj.completed } : {}),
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
  const pointsAwarded = clampInt(obj.pointsAwarded, 0, scenario.maxScore, 0);
  const maxAttempts = clampInt(obj.maxAttempts, 1, 10, 3);
  const attemptsUsed = clampInt(obj.attemptsUsed, 0, maxAttempts, 0);
  const hintsUsed = clampInt(obj.hintsUsed, 0, Math.max(1, scenario.hints.length), 0);
  const resultStatus =
    obj.resultStatus === 'correct' || obj.resultStatus === 'partially_correct'
      ? obj.resultStatus
      : 'incorrect';
  const sanitizeStrList = (val: unknown) =>
    Array.isArray(val)
      ? val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).slice(0, 20)
      : [];
  const unsupportedAssumptions = sanitizeStrList(obj.unsupportedAssumptions);
  const dangerousRecommendations = sanitizeStrList(obj.dangerousRecommendations);
  const rubricBreakdown = Array.isArray(obj.rubricBreakdown)
    ? obj.rubricBreakdown
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .slice(0, 12)
        .map((item) => {
          const category =
            typeof item.category === 'string' && item.category.trim()
              ? item.category.trim().slice(0, 120)
              : null;
          if (!category) return null;
          const pct = clampInt(item.scorePercent, 0, 100, 0);
          const assessment: 'strong' | 'partial' | 'missing' | 'incorrect' =
            item.assessment === 'strong' ||
            item.assessment === 'partial' ||
            item.assessment === 'missing' ||
            item.assessment === 'incorrect'
              ? item.assessment
              : pct >= 80
                ? 'strong'
                : pct >= 40
                  ? 'partial'
                  : 'missing';
          return {
            category,
            maxWeight: clampInt(item.maxWeight ?? item.weight, 0, 100, 0),
            scorePercent: pct,
            assessment,
            rationale:
              typeof item.rationale === 'string' ? item.rationale.slice(0, 800) : '',
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];
  const fieldResults: DynamicFieldEvaluation[] = Array.isArray(obj.fieldResults)
    ? obj.fieldResults
        .filter((item): item is Record<string, unknown> =>
          Boolean(item && typeof item === 'object' && !Array.isArray(item))
        )
        .slice(0, 12)
        .map((item) => {
          const fieldId =
            typeof item.fieldId === 'string' && item.fieldId.trim()
              ? item.fieldId.trim().slice(0, 64)
              : null;
          const label =
            typeof item.label === 'string' && item.label.trim()
              ? item.label.trim().slice(0, 120)
              : null;
          if (!fieldId || !label) return null;
          const status: DynamicFieldEvaluation['status'] =
            item.status === 'correct' ||
            item.status === 'partial' ||
            item.status === 'incorrect' ||
            item.status === 'missing'
              ? item.status
              : 'incorrect';
          return {
            fieldId,
            label,
            earnedWeight: Number.isFinite(Number(item.earnedWeight)) ? Number(item.earnedWeight) : 0,
            maxWeight: clampInt(item.maxWeight, 0, 100, 0),
            scorePercent: clampInt(item.scorePercent, 0, 100, 0),
            status,
            feedback: typeof item.feedback === 'string' ? item.feedback.slice(0, 800) : '',
            ...(typeof item.critical === 'boolean' ? { critical: item.critical } : {}),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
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
    ...(typeof obj.passingScorePercent === 'number'
      ? { passingScorePercent: clampInt(obj.passingScorePercent, 1, 100, 80) }
      : {}),
    ...(obj.criticalGateFailed === true ? { criticalGateFailed: true } : {}),
    ...(Array.isArray(obj.criticalRequirementsFailed) && obj.criticalRequirementsFailed.length > 0
      ? { criticalRequirementsFailed: sanitizeStrList(obj.criticalRequirementsFailed) }
      : {}),
    ...(fieldResults.length > 0 ? { fieldResults } : {}),
    score,
    pointsAwarded,
    maxScore: scenario.maxScore,
    hintsUsed,
    hintPenalty: hintsUsed * 75,
    feedback,
    whatYouGotRight: sanitizeStrList(obj.whatYouGotRight ?? obj.keyPointsCovered),
    whatYouMissed: sanitizeStrList(obj.whatYouMissed ?? obj.keyPointsMissed),
    ...(unsupportedAssumptions.length > 0 ? { unsupportedAssumptions } : {}),
    ...(dangerousRecommendations.length > 0 ? { dangerousRecommendations } : {}),
    ...(rubricBreakdown.length > 0 ? { rubricBreakdown } : {}),
    keyPointsCovered: sanitizeStrList(obj.keyPointsCovered ?? obj.whatYouGotRight),
    keyPointsMissed: sanitizeStrList(obj.keyPointsMissed ?? obj.whatYouMissed),
    recommendedNextSteps: sanitizeStrList(obj.recommendedNextSteps),
    attemptsUsed,
    maxAttempts,
    attemptsRemaining: 0,
    canRetry: !completed,
    completed,
    gaveUp: verifiedCompletion && Boolean(obj.gaveUp),
    alreadySubmitted: completed,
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
  const maxHints = Math.max(1, scenario.hints.length);
  const legacyRevealedHintsLen = Array.isArray(obj.revealedHints) ? obj.revealedHints.length : 0;
  const hintsRevealed = clampInt(
    obj.hintsRevealed ?? legacyRevealedHintsLen,
    0,
    maxHints,
    0
  );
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

  const primaryDraftState = sanitizeRehydrationDraft(obj.draftState, maxAnswerChars);
  const legacyReplayDraftState = sanitizeRehydrationDraft(obj.replayDraftState, maxAnswerChars);
  const draftState = (() => {
    if (!primaryDraftState && !legacyReplayDraftState) return null;
    if (!primaryDraftState) return legacyReplayDraftState;
    if (!legacyReplayDraftState) return primaryDraftState;
    const primaryTs = primaryDraftState.updatedAt ? Date.parse(primaryDraftState.updatedAt) : NaN;
    const replayTs = legacyReplayDraftState.updatedAt
      ? Date.parse(legacyReplayDraftState.updatedAt)
      : NaN;
    return Number.isFinite(replayTs) && (!Number.isFinite(primaryTs) || replayTs >= primaryTs)
      ? legacyReplayDraftState
      : primaryDraftState;
  })();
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

  const rawAttemptsCount = clampInt(
    obj.attemptsCount ?? obj.attemptsUsed ?? latestEvaluation?.attemptsUsed ?? attempts.length,
    0,
    maxAttempts,
    0
  );
  const attemptsCount = Math.min(
    maxAttempts,
    Math.max(rawAttemptsCount, latestEvaluation?.attemptsUsed ?? 0, attempts.filter((a) => a.runMode !== 'replay').length)
  );
  const bestScore = Math.max(
    clampInt(obj.bestScore, 0, scenario.maxScore, 0),
    latestEvaluation?.score ?? 0
  );
  const maxAttemptScorePercent = attempts.reduce(
    (maxPct, att) =>
      att.runMode === 'replay' ? maxPct : Math.max(maxPct, att.evaluation?.scorePercent ?? 0),
    0
  );
  const directBestScorePercent = Math.max(
    clampInt(obj.bestScorePercent, 0, 100, 0),
    latestEvaluation?.scorePercent ?? 0,
    maxAttemptScorePercent
  );
  const bestScorePercent =
    directBestScorePercent > 0
      ? directBestScorePercent
      : bestScore > 0 && scenario.maxScore > 0
        ? clampInt(Math.round((bestScore / scenario.maxScore) * 100), 0, 100, 0)
        : 0;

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
      hintsRevealed: Math.min(maxHints, Math.max(hintsRevealed, latestEvaluation?.hintsUsed ?? 0)),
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
