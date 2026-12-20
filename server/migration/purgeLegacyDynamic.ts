import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  gradeDynamicSelectionSubmission,
  validateDynamicSelectionTasks,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from '../dynamicGrader';
import type { ChallengeDifficulty } from '../entitlements';
import type {
  DynamicChallengeSession,
  DynamicChallengeStats,
  SavedChallengeAttemptRecord,
  SavedScenarioRecord,
  UserSavedChallengeEntry,
} from '../store';
import type { ValidatedPoolScenario } from '../fallbackPool';
import {
  hasExplicitLegacyDynamicMarker,
  hasValidSelectionFields,
  isLegacyAnswerFormatValue,
} from '../../shared/dynamicSelection';

export interface PurgeClassification {
  isLegacy: boolean;
  reason: string;
  strictValidationValid: boolean;
  strictIssues: string[];
}

export interface PurgeInventoryItem {
  id: string;
  collection: string;
  uid?: string;
  challengeId?: string;
  title?: string;
  difficulty?: string;
  status?: string;
  isLegacy: boolean;
  reason: string;
  strictValidationValid: boolean;
  strictIssues: string[];
}

export interface StatsReconciliationPreview {
  subjectKey: string;
  docId: string;
  uid?: string;
  before: DynamicChallengeStats | null;
  after: DynamicChallengeStats;
  remainingValidChallenges: number;
  changed: boolean;
}

export type LegacyPurgeMode = 'dry-run' | 'apply' | 'verify';

export interface LegacyPurgeReport {
  startedAt: string;
  completedAt: string;
  mode: LegacyPurgeMode;
  dryRun: boolean;
  verifiedClean: boolean;
  backupDir: string | null;
  dataDir: string | null;
  firestoreScanned: boolean;
  localScanned: boolean;
  totals: {
    identified: number;
    deleted: number;
    skipped: number;
    failed: number;
  };
  batchErrors: string[];
  counts: {
    savedScenarios: { total: number; legacy: number; preserved: number };
    validatedFallbackPool: { total: number; legacy: number; preserved: number };
    userSavedChallenges: { total: number; legacy: number; orphaned: number; preserved: number };
    usersSavedChallenges: { total: number; legacy: number; preserved: number };
    dynamicSessions: { total: number; legacy: number; preserved: number };
    dynamicChallengeAttempts: { total: number; legacy: number; preserved: number };
    dynamicTutorThreads: { total: number; legacy: number; preserved: number };
    dynamicStats: { total: number; updated: number; zeroedOrphans: number; unchanged: number };
    tombstonesUpdated: number;
    campaignUntouchedVerified: boolean;
    academyUntouchedVerified: boolean;
  };
  flaggedItems: PurgeInventoryItem[];
  preservedItems: PurgeInventoryItem[];
  statsChanges: StatsReconciliationPreview[];
  warnings: string[];
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function normalizeDifficulty(raw: unknown): ChallengeDifficulty {
  if (raw === 'Easy' || raw === 'Medium' || raw === 'Hard' || raw === 'Expert') {
    return raw;
  }
  return 'Medium';
}

function extractSessionChallengeId(data: Record<string, unknown>): string {
  if (typeof data.challengeId === 'string' && data.challengeId.trim()) {
    return data.challengeId.trim();
  }
  if (typeof data.savedChallengeId === 'string' && data.savedChallengeId.trim()) {
    return data.savedChallengeId.trim();
  }
  return '';
}

export function hasPlayableSelectionFields(fields: unknown): fields is DynamicInvestigationField[] {
  return hasValidSelectionFields(fields);
}

export function canGradeDynamicSelectionDeterministically(
  fieldsRaw: unknown,
  rulesRaw: unknown
): { ok: boolean; reason?: string } {
  if (!hasPlayableSelectionFields(fieldsRaw)) {
    return { ok: false, reason: 'missing_or_invalid_selection_fields' };
  }
  if (!Array.isArray(rulesRaw) || rulesRaw.length === 0) {
    return { ok: false, reason: 'missing_grading_rules' };
  }
  const rules = rulesRaw as DynamicFieldGradingRule[];
  const ruleByFieldId = new Map<string, DynamicFieldGradingRule>();
  for (const r of rules) {
    if (isPlainObject(r) && typeof r.fieldId === 'string' && r.fieldId.trim()) {
      ruleByFieldId.set(r.fieldId, r);
    }
  }

  const canonicalSubmission: Record<string, string | string[]> = {};
  for (const field of fieldsRaw) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      return { ok: false, reason: `missing_rule_for_field:${field.id}` };
    }
    const validIds = new Set(field.options.map((o) => o.id.trim().toLowerCase()));
    const canonicalList = (
      Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]
    )
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim());
    if (canonicalList.length === 0) {
      return { ok: false, reason: `empty_canonical_answer:${field.id}` };
    }
    for (const cid of canonicalList) {
      if (!validIds.has(cid.toLowerCase())) {
        return { ok: false, reason: `unknown_canonical_option:${field.id}:${cid}` };
      }
    }
    canonicalSubmission[field.id] =
      field.type === 'multi_select' ? canonicalList : canonicalList[0];
  }

  // Ensure positive total weight so deterministic scoring functions cleanly
  const totalWeight = fieldsRaw.reduce(
    (sum, f) => sum + (typeof f.weight === 'number' && Number.isFinite(f.weight) && f.weight > 0 ? f.weight : 0),
    0
  );
  if (totalWeight <= 0) {
    return { ok: false, reason: 'invalid_field_weights' };
  }

  const gradeCheck = gradeDynamicSelectionSubmission({
    investigationFields: fieldsRaw,
    gradingRules: rules,
    submittedAnswers: canonicalSubmission,
  });
  if (!gradeCheck.correct || gradeCheck.scorePercent < 100) {
    return {
      ok: false,
      reason: `canonical_grade_failed:${gradeCheck.scorePercent}`,
    };
  }
  return { ok: true };
}

export function classifyServerScenarioRecord(data: unknown): PurgeClassification {
  if (!isPlainObject(data)) {
    return {
      isLegacy: true,
      reason: 'invalid_record',
      strictValidationValid: false,
      strictIssues: ['invalid_record'],
    };
  }
  if (data.isLegacyFreeText === true || isLegacyAnswerFormatValue(data.answerFormat)) {
    return {
      isLegacy: true,
      reason: data.isLegacyFreeText === true ? 'explicit_legacy_flag' : 'legacy_answer_format',
      strictValidationValid: false,
      strictIssues: [data.isLegacyFreeText === true ? 'explicit_legacy_flag' : 'legacy_answer_format'],
    };
  }
  const deterministicCheck = canGradeDynamicSelectionDeterministically(
    data.investigationFields,
    data.gradingRules
  );
  const strict = validateDynamicSelectionTasks({
    difficulty: normalizeDifficulty(data.difficulty),
    investigationFields: Array.isArray(data.investigationFields)
      ? (data.investigationFields as DynamicInvestigationField[])
      : undefined,
    gradingRules: Array.isArray(data.gradingRules)
      ? (data.gradingRules as DynamicFieldGradingRule[])
      : undefined,
  });
  const strictIssues = strict.issues.map((i) => `${i.code}:${i.fieldId ?? 'global'}`);

  if (!deterministicCheck.ok) {
    return {
      isLegacy: true,
      reason: deterministicCheck.reason || 'non_selection_legacy',
      strictValidationValid: strict.valid,
      strictIssues,
    };
  }

  return {
    isLegacy: false,
    reason: 'selection_based',
    strictValidationValid: strict.valid,
    strictIssues,
  };
}

export function classifyClientSavedChallenge(
  data: unknown,
  serverScenarioClassification?: PurgeClassification
): PurgeClassification {
  if (!isPlainObject(data)) {
    return {
      isLegacy: true,
      reason: 'invalid_record',
      strictValidationValid: false,
      strictIssues: ['invalid_record'],
    };
  }
  if (hasExplicitLegacyDynamicMarker(data)) {
    return {
      isLegacy: true,
      reason: data.isLegacyFreeText === true ? 'explicit_legacy_flag' : 'legacy_answer_format',
      strictValidationValid: false,
      strictIssues: [data.isLegacyFreeText === true ? 'explicit_legacy_flag' : 'legacy_answer_format'],
    };
  }
  if (serverScenarioClassification?.isLegacy) {
    return {
      isLegacy: true,
      reason: `server_scenario_legacy:${serverScenarioClassification.reason}`,
      strictValidationValid: false,
      strictIssues: serverScenarioClassification.strictIssues,
    };
  }
  if (!hasPlayableSelectionFields(data.investigationFields)) {
    return {
      isLegacy: true,
      reason: 'missing_selection_fields',
      strictValidationValid: false,
      strictIssues: ['missing_selection_fields'],
    };
  }

  // Client docs store sealedScenario rather than plaintext gradingRules,
  // so verify playable selection fields + optional server classification.
  return {
    isLegacy: false,
    reason: 'selection_based',
    strictValidationValid: serverScenarioClassification?.strictValidationValid ?? true,
    strictIssues: serverScenarioClassification?.strictIssues ?? [],
  };
}

interface ChallengeStatContribution {
  challengeId: string;
  attempted: boolean;
  solved: boolean;
  bestScore: number;
  evaluated: boolean;
  bestScorePercent: number;
}

export function reconcileDynamicStatsFromRemaining(params: {
  entries: Array<Partial<UserSavedChallengeEntry> & { challengeId: string; maxScore?: number }>;
  sessions?: Array<Partial<DynamicChallengeSession> & { challengeId?: string }>;
  nowMs?: number;
}): { stats: DynamicChallengeStats; remainingValidChallenges: number } {
  const nowMs = params.nowMs ?? Date.now();
  const byChallenge = new Map<string, ChallengeStatContribution>();

  for (const entry of params.entries) {
    if (!entry || typeof entry.challengeId !== 'string' || !entry.challengeId) continue;
    const maxScore = typeof entry.maxScore === 'number' && entry.maxScore > 0 ? entry.maxScore : 1000;
    const bestScore =
      typeof entry.bestScore === 'number' && Number.isFinite(entry.bestScore)
        ? Math.max(0, Math.round(entry.bestScore))
        : 0;
    const rawEvalPct =
      entry.latestEvaluation &&
      !entry.latestEvaluation.gaveUp &&
      typeof entry.latestEvaluation.scorePercent === 'number' &&
      Number.isFinite(entry.latestEvaluation.scorePercent)
        ? Math.min(100, Math.max(0, Math.round(entry.latestEvaluation.scorePercent)))
        : 0;
    const rawEntryPct =
      typeof entry.bestScorePercent === 'number' && Number.isFinite(entry.bestScorePercent)
        ? Math.min(100, Math.max(0, Math.round(entry.bestScorePercent)))
        : 0;
    const resolvedPct =
      Math.max(rawEntryPct, rawEvalPct) > 0
        ? Math.max(rawEntryPct, rawEvalPct)
        : bestScore > 0
          ? Math.min(100, Math.max(0, Math.round((bestScore / maxScore) * 100)))
          : 0;

    const hasScoredEvaluation = Boolean(
      (entry.latestEvaluation && !entry.latestEvaluation.gaveUp) ||
        bestScore > 0 ||
        rawEntryPct > 0 ||
        (typeof entry.attemptsCount === 'number' && entry.attemptsCount > 0)
    );
    const attempted = Boolean(
      hasScoredEvaluation ||
        entry.solved ||
        entry.gaveUp ||
        entry.status === 'completed' ||
        (typeof entry.lastSubmittedAnswer === 'string' && entry.lastSubmittedAnswer.trim().length > 0)
    );
    const solved = Boolean(entry.solved || entry.latestEvaluation?.correct);

    byChallenge.set(entry.challengeId, {
      challengeId: entry.challengeId,
      attempted,
      solved,
      bestScore,
      evaluated: hasScoredEvaluation,
      bestScorePercent: hasScoredEvaluation ? resolvedPct : 0,
    });
  }

  for (const session of params.sessions ?? []) {
    if (!session || session.isReplay || session.runMode === 'replay') continue;
    const key = session.challengeId || session.sessionId || '';
    if (!key) continue;

    const existing = byChallenge.get(key);
    const bestScore =
      typeof session.bestPointsAwarded === 'number' && Number.isFinite(session.bestPointsAwarded)
        ? Math.max(0, Math.round(session.bestPointsAwarded))
        : session.cachedEvaluation && !session.cachedEvaluation.gaveUp
          ? Math.max(0, Math.round(session.cachedEvaluation.score ?? 0))
          : 0;
    const hasEval =
      typeof session.bestScorePercent === 'number' ||
      Boolean(session.cachedEvaluation && !session.cachedEvaluation.gaveUp);
    const evalPct =
      typeof session.bestScorePercent === 'number' && Number.isFinite(session.bestScorePercent)
        ? Math.min(100, Math.max(0, Math.round(session.bestScorePercent)))
        : session.cachedEvaluation &&
            !session.cachedEvaluation.gaveUp &&
            typeof session.cachedEvaluation.scorePercent === 'number'
          ? Math.min(100, Math.max(0, Math.round(session.cachedEvaluation.scorePercent)))
          : 0;
    const attempted = Boolean(
      existing?.attempted ||
        session.statsAttemptRecorded ||
        hasEval ||
        session.gaveUp ||
        session.status === 'completed'
    );
    const solved = Boolean(
      existing?.solved || session.statsSolvedRecorded || session.cachedEvaluation?.correct
    );

    byChallenge.set(key, {
      challengeId: key,
      attempted,
      solved,
      bestScore: Math.max(existing?.bestScore ?? 0, bestScore),
      evaluated: Boolean(existing?.evaluated || hasEval),
      bestScorePercent: Math.max(existing?.bestScorePercent ?? 0, hasEval ? evalPct : 0),
    });
  }

  let challengesAttempted = 0;
  let challengesSolved = 0;
  let totalPoints = 0;
  let evaluatedSessionsCount = 0;
  let totalScorePercentSum = 0;

  for (const item of byChallenge.values()) {
    if (item.attempted) challengesAttempted += 1;
    if (item.solved) challengesSolved += 1;
    totalPoints += item.bestScore;
    if (item.evaluated) {
      evaluatedSessionsCount += 1;
      totalScorePercentSum += item.bestScorePercent;
    }
  }

  return {
    remainingValidChallenges: byChallenge.size,
    stats: {
      challengesAttempted,
      challengesSolved,
      totalPoints,
      evaluatedSessionsCount,
      totalScorePercentSum,
      averageScorePercent:
        evaluatedSessionsCount > 0 ? Math.round(totalScorePercentSum / evaluatedSessionsCount) : 0,
      updatedAt: new Date(nowMs).toISOString(),
    },
  };
}

function statsDiffer(before: DynamicChallengeStats | null, after: DynamicChallengeStats): boolean {
  if (!before) return false;
  return (
    (before.challengesAttempted ?? 0) !== after.challengesAttempted ||
    (before.challengesSolved ?? 0) !== after.challengesSolved ||
    (before.totalPoints ?? 0) !== after.totalPoints ||
    (before.evaluatedSessionsCount ?? 0) !== after.evaluatedSessionsCount ||
    (before.totalScorePercentSum ?? 0) !== after.totalScorePercentSum ||
    (before.averageScorePercent ?? 0) !== after.averageScorePercent
  );
}

// Lightweight structural interface compatible with both firebase-admin Firestore and test mocks.
export interface PurgeDocSnapshot {
  id: string;
  exists: boolean;
  ref: PurgeDocRef;
  data(): Record<string, unknown> | undefined;
}

export interface PurgeQuerySnapshot {
  docs: PurgeDocSnapshot[];
  size: number;
}

export interface PurgeDocRef {
  id: string;
  path?: string;
  get(): Promise<PurgeDocSnapshot>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  delete(): Promise<unknown>;
  collection?(name: string): PurgeCollectionRef;
}

export interface PurgeCollectionRef {
  doc(id: string): PurgeDocRef;
  get(): Promise<PurgeQuerySnapshot>;
}

export interface PurgeWriteBatch {
  set(ref: PurgeDocRef, data: Record<string, unknown>, options?: { merge?: boolean }): void;
  delete(ref: PurgeDocRef): void;
  commit(): Promise<unknown>;
}

export interface PurgeFirestoreDb {
  collection(name: string): PurgeCollectionRef;
  collectionGroup?(name: string): { get(): Promise<PurgeQuerySnapshot> };
  batch(): PurgeWriteBatch;
}

interface PendingBatchOp {
  type: 'delete' | 'set';
  ref: PurgeDocRef;
  data?: Record<string, unknown>;
  merge?: boolean;
}

interface BatchCommitResult {
  deleted: number;
  failed: number;
  errors: string[];
}

async function commitBatchedOps(
  db: PurgeFirestoreDb,
  ops: PendingBatchOp[],
  chunkSize = 400
): Promise<BatchCommitResult> {
  const safeChunkSize = Math.min(450, Math.max(1, Math.floor(chunkSize)));
  // Deduplicate ops targeting the same path while executing deletes strictly before sets
  const dedupedDeletes = new Map<string, PendingBatchOp>();
  const dedupedSets = new Map<string, PendingBatchOp>();
  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    const key = op.ref.path || `${op.type}:${op.ref.id}:${i}`;
    if (op.type === 'delete') {
      dedupedDeletes.set(key, op);
      dedupedSets.delete(key);
    } else if (!dedupedDeletes.has(key)) {
      dedupedSets.set(key, op);
    }
  }
  const orderedOps: PendingBatchOp[] = [
    ...Array.from(dedupedDeletes.values()),
    ...Array.from(dedupedSets.values()),
  ];

  let deleted = 0;
  let failed = 0;
  const errors: string[] = [];

  for (let i = 0; i < orderedOps.length; i += safeChunkSize) {
    const chunk = orderedOps.slice(i, i + safeChunkSize);
    const batch = db.batch();
    let chunkDeleteCount = 0;
    for (const op of chunk) {
      if (op.type === 'delete') {
        batch.delete(op.ref);
        chunkDeleteCount += 1;
      } else if (op.data) {
        batch.set(op.ref, op.data, op.merge ? { merge: true } : undefined);
      }
    }
    try {
      await batch.commit();
      deleted += chunkDeleteCount;
    } catch (err) {
      failed += chunkDeleteCount;
      errors.push(
        `Batch ${Math.floor(i / safeChunkSize) + 1} (${chunk.length} ops) failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  return { deleted, failed, errors };
}

function readJsonIfExists<T>(filePath: string): { exists: boolean; data: T | null } {
  if (!fs.existsSync(filePath)) return { exists: false, data: null };
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    if (!raw.trim()) return { exists: true, data: null };
    return { exists: true, data: JSON.parse(raw) as T };
  } catch {
    return { exists: true, data: null };
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

function extractUidFromPath(docPath: string | undefined, fallback?: string): string {
  if (docPath) {
    const parts = docPath.split('/');
    const usersIdx = parts.indexOf('users');
    if (usersIdx >= 0 && parts[usersIdx + 1]) {
      return parts[usersIdx + 1];
    }
  }
  return fallback || 'unknown';
}

function extractDynamicChallengeIdFromThread(threadDoc: Record<string, unknown>, threadId: string): string | null {
  if (threadDoc.challengeType !== 'dynamic') return null;
  const threadKey = typeof threadDoc.threadKey === 'string' ? threadDoc.threadKey : '';
  if (threadKey.startsWith('dynamic:')) {
    return threadKey.slice('dynamic:'.length).trim() || null;
  }
  if (threadId.startsWith('dynamic_')) {
    return threadId.slice('dynamic_'.length).trim() || null;
  }
  return null;
}

export async function runLegacyDynamicPurge(params: {
  db?: PurgeFirestoreDb | null;
  dataDir?: string | null;
  mode?: LegacyPurgeMode;
  dryRun?: boolean;
  backupDir?: string | null;
  batchSize?: number;
  nowMs?: number;
}): Promise<LegacyPurgeReport> {
  const nowMs = params.nowMs ?? Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const mode: LegacyPurgeMode = params.mode
    ? params.mode
    : params.dryRun === false
      ? 'apply'
      : 'dry-run';
  const dryRun = mode !== 'apply';
  const backupDir =
    params.backupDir && params.backupDir.trim()
      ? path.resolve(params.backupDir.trim())
      : !dryRun
        ? path.resolve(
            process.cwd(),
            '.backups',
            `legacy-dynamic-purge-${startedAt.replace(/[:.]/g, '-')}`
          )
        : null;

  const warnings: string[] = [];
  const batchErrors: string[] = [];
  const flaggedItems: PurgeInventoryItem[] = [];
  const preservedItems: PurgeInventoryItem[] = [];
  const statsChanges: StatsReconciliationPreview[] = [];

  const totals = {
    identified: 0,
    deleted: 0,
    skipped: 0,
    failed: 0,
  };

  const counts: LegacyPurgeReport['counts'] = {
    savedScenarios: { total: 0, legacy: 0, preserved: 0 },
    validatedFallbackPool: { total: 0, legacy: 0, preserved: 0 },
    userSavedChallenges: { total: 0, legacy: 0, orphaned: 0, preserved: 0 },
    usersSavedChallenges: { total: 0, legacy: 0, preserved: 0 },
    dynamicSessions: { total: 0, legacy: 0, preserved: 0 },
    dynamicChallengeAttempts: { total: 0, legacy: 0, preserved: 0 },
    dynamicTutorThreads: { total: 0, legacy: 0, preserved: 0 },
    dynamicStats: { total: 0, updated: 0, zeroedOrphans: 0, unchanged: 0 },
    tombstonesUpdated: 0,
    campaignUntouchedVerified: true,
    academyUntouchedVerified: true,
  };

  let firestoreScanned = false;
  let localScanned = false;

  if (params.db) {
    firestoreScanned = true;
    const db = params.db;

    const [
      savedScenariosSnap,
      poolSnap,
      userSavedSnap,
      sessionsSnap,
      attemptsSnap,
      statsSnap,
      usersSnap,
    ] = await Promise.all([
      db.collection('savedScenarios').get(),
      db.collection('validatedFallbackPool').get(),
      db.collection('userSavedChallenges').get(),
      db.collection('dynamicSessions').get(),
      db.collection('dynamicChallengeAttempts').get(),
      db.collection('dynamicStats').get(),
      db.collection('users').get(),
    ]);

    // 1. Classify savedScenarios
    const scenarioClassMap = new Map<string, PurgeClassification>();
    const removedChallengeIds = new Set<string>();
    const validSelectionChallengeIds = new Set<string>();
    const removedChallengeIdsByUid = new Map<string, Set<string>>();
    const allKnownUids = new Set<string>();

    const trackUidRemovedChallenge = (uid: string | undefined, challengeId: string) => {
      if (!uid || uid === 'unknown' || !challengeId) return;
      allKnownUids.add(uid);
      let set = removedChallengeIdsByUid.get(uid);
      if (!set) {
        set = new Set<string>();
        removedChallengeIdsByUid.set(uid, set);
      }
      set.add(challengeId);
    };

    for (const uDoc of usersSnap.docs) {
      allKnownUids.add(uDoc.id);
    }

    const ops: PendingBatchOp[] = [];
    const backupPayload: Record<string, unknown[]> = {
      savedScenarios: [],
      validatedFallbackPool: [],
      userSavedChallenges: [],
      usersSavedChallenges: [],
      dynamicSessions: [],
      dynamicChallengeAttempts: [],
      tutorThreads: [],
      dynamicStatsBefore: [],
      deletedChallengesBefore: [],
    };

    for (const docSnap of savedScenariosSnap.docs) {
      counts.savedScenarios.total += 1;
      const data = docSnap.data() ?? {};
      const challengeId = typeof data.challengeId === 'string' && data.challengeId ? data.challengeId : docSnap.id;
      const ownerUid = typeof data.ownerUid === 'string' ? data.ownerUid : undefined;
      if (ownerUid) allKnownUids.add(ownerUid);
      const cls = classifyServerScenarioRecord(data);
      scenarioClassMap.set(challengeId, cls);

      const invItem: PurgeInventoryItem = {
        id: docSnap.id,
        collection: 'savedScenarios',
        uid: ownerUid,
        challengeId,
        title: typeof data.title === 'string' ? data.title : undefined,
        difficulty: typeof data.difficulty === 'string' ? data.difficulty : undefined,
        isLegacy: cls.isLegacy,
        reason: cls.reason,
        strictValidationValid: cls.strictValidationValid,
        strictIssues: cls.strictIssues,
      };

      if (cls.isLegacy) {
        counts.savedScenarios.legacy += 1;
        removedChallengeIds.add(challengeId);
        trackUidRemovedChallenge(ownerUid, challengeId);
        flaggedItems.push(invItem);
        backupPayload.savedScenarios.push({ docId: docSnap.id, ...data });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.savedScenarios.preserved += 1;
        validSelectionChallengeIds.add(challengeId);
        preservedItems.push(invItem);
      }
    }

    // 2. Classify validatedFallbackPool
    for (const docSnap of poolSnap.docs) {
      counts.validatedFallbackPool.total += 1;
      const data = docSnap.data() ?? {};
      const cls = classifyServerScenarioRecord(data);
      const invItem: PurgeInventoryItem = {
        id: docSnap.id,
        collection: 'validatedFallbackPool',
        title: typeof data.title === 'string' ? data.title : undefined,
        difficulty: typeof data.difficulty === 'string' ? data.difficulty : undefined,
        isLegacy: cls.isLegacy,
        reason: cls.reason,
        strictValidationValid: cls.strictValidationValid,
        strictIssues: cls.strictIssues,
      };
      if (cls.isLegacy) {
        counts.validatedFallbackPool.legacy += 1;
        flaggedItems.push(invItem);
        backupPayload.validatedFallbackPool.push({ docId: docSnap.id, ...data });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.validatedFallbackPool.preserved += 1;
        preservedItems.push(invItem);
      }
    }

    // 3. Gather users/*/savedChallenges (prefer collectionGroup if available, else per-user subcollection)
    const clientSavedDocs: PurgeDocSnapshot[] = [];
    if (typeof db.collectionGroup === 'function') {
      const groupSnap = await db.collectionGroup('savedChallenges').get();
      clientSavedDocs.push(...groupSnap.docs);
    } else {
      for (const uid of Array.from(allKnownUids)) {
        const userDocRef = db.collection('users').doc(uid);
        if (typeof userDocRef.collection === 'function') {
          const subSnap = await userDocRef.collection('savedChallenges').get();
          clientSavedDocs.push(...subSnap.docs);
        }
      }
    }

    const validClientSavedByUid = new Map<string, Map<string, Record<string, unknown>>>();

    for (const docSnap of clientSavedDocs) {
      counts.usersSavedChallenges.total += 1;
      const data = docSnap.data() ?? {};
      const uid = extractUidFromPath(
        docSnap.ref.path,
        typeof data.uid === 'string' ? data.uid : undefined
      );
      allKnownUids.add(uid);
      const challengeId =
        typeof data.challengeId === 'string' && data.challengeId ? data.challengeId : docSnap.id;
      const serverCls = scenarioClassMap.get(challengeId);
      const cls = classifyClientSavedChallenge(data, serverCls);

      const invItem: PurgeInventoryItem = {
        id: docSnap.ref.path || `${uid}/savedChallenges/${docSnap.id}`,
        collection: 'users/*/savedChallenges',
        uid,
        challengeId,
        title: typeof data.title === 'string' ? data.title : undefined,
        difficulty: typeof data.difficulty === 'string' ? data.difficulty : undefined,
        status: typeof data.status === 'string' ? data.status : undefined,
        isLegacy: cls.isLegacy,
        reason: cls.reason,
        strictValidationValid: cls.strictValidationValid,
        strictIssues: cls.strictIssues,
      };

      const isRemovedForUser = Boolean(
        removedChallengeIds.has(challengeId) || removedChallengeIdsByUid.get(uid)?.has(challengeId)
      );
      if (cls.isLegacy || isRemovedForUser) {
        counts.usersSavedChallenges.legacy += 1;
        trackUidRemovedChallenge(uid, challengeId);
        flaggedItems.push(invItem);
        backupPayload.usersSavedChallenges.push({
          path: docSnap.ref.path || `users/${uid}/savedChallenges/${docSnap.id}`,
          docId: docSnap.id,
          uid,
          ...data,
        });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.usersSavedChallenges.preserved += 1;
        validSelectionChallengeIds.add(challengeId);
        let mapForUser = validClientSavedByUid.get(uid);
        if (!mapForUser) {
          mapForUser = new Map();
          validClientSavedByUid.set(uid, mapForUser);
        }
        mapForUser.set(challengeId, { ...data, challengeId });
        preservedItems.push(invItem);
      }
    }

    // 4. Classify userSavedChallenges
    const remainingUserSavedByUid = new Map<string, Array<UserSavedChallengeEntry>>();
    for (const docSnap of userSavedSnap.docs) {
      counts.userSavedChallenges.total += 1;
      const data = (docSnap.data() ?? {}) as Partial<UserSavedChallengeEntry> & Record<string, unknown>;
      const uid = typeof data.uid === 'string' ? data.uid : 'unknown';
      allKnownUids.add(uid);
      const challengeId = typeof data.challengeId === 'string' ? data.challengeId : '';

      const isKnownLegacy =
        removedChallengeIds.has(challengeId) ||
        Boolean(removedChallengeIdsByUid.get(uid)?.has(challengeId)) ||
        scenarioClassMap.get(challengeId)?.isLegacy === true ||
        hasExplicitLegacyDynamicMarker(data);
      const isOrphanedNonSelection =
        !isKnownLegacy && !validSelectionChallengeIds.has(challengeId);

      if (isKnownLegacy || isOrphanedNonSelection) {
        if (isOrphanedNonSelection) {
          counts.userSavedChallenges.orphaned += 1;
        } else {
          counts.userSavedChallenges.legacy += 1;
        }
        if (challengeId) {
          removedChallengeIds.add(challengeId);
          trackUidRemovedChallenge(uid, challengeId);
        }
        flaggedItems.push({
          id: docSnap.id,
          collection: 'userSavedChallenges',
          uid,
          challengeId,
          title: typeof data.title === 'string' ? data.title : undefined,
          difficulty: typeof data.difficulty === 'string' ? data.difficulty : undefined,
          status: typeof data.status === 'string' ? data.status : undefined,
          isLegacy: true,
          reason: isKnownLegacy ? 'legacy_scenario_or_draft' : 'orphaned_without_selection_scenario',
          strictValidationValid: false,
          strictIssues: [],
        });
        backupPayload.userSavedChallenges.push({ docId: docSnap.id, ...data });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.userSavedChallenges.preserved += 1;
        const list = remainingUserSavedByUid.get(uid) ?? [];
        list.push(data as UserSavedChallengeEntry);
        remainingUserSavedByUid.set(uid, list);
      }
    }

    // 5. Classify dynamicSessions
    const removedSessionIds = new Set<string>();
    const remainingSessionsBySubject = new Map<string, DynamicChallengeSession[]>();
    const allKnownSubjects = new Set<string>();

    for (const uid of Array.from(allKnownUids)) {
      allKnownSubjects.add(`user:${uid}`);
    }

    for (const docSnap of sessionsSnap.docs) {
      counts.dynamicSessions.total += 1;
      const data = (docSnap.data() ?? {}) as Partial<DynamicChallengeSession> & Record<string, unknown>;
      const sessionId = typeof data.sessionId === 'string' && data.sessionId ? data.sessionId : docSnap.id;
      const ownerType = data.ownerType === 'guest' ? 'guest' : 'user';
      const ownerId = typeof data.ownerId === 'string' ? data.ownerId : '';
      const subjectKey = ownerId ? `${ownerType}:${ownerId}` : '';
      if (subjectKey) allKnownSubjects.add(subjectKey);
      if (ownerType === 'user' && ownerId) allKnownUids.add(ownerId);

      const challengeId = extractSessionChallengeId(data);
      const cls = classifyServerScenarioRecord(data);
      const isRemovedForOwner = Boolean(
        challengeId &&
          (removedChallengeIds.has(challengeId) ||
            (ownerType === 'user' && ownerId && removedChallengeIdsByUid.get(ownerId)?.has(challengeId)))
      );
      const isLegacy = cls.isLegacy || isRemovedForOwner;

      if (isLegacy) {
        counts.dynamicSessions.legacy += 1;
        removedSessionIds.add(sessionId);
        if (challengeId) {
          removedChallengeIds.add(challengeId);
          if (ownerType === 'user' && ownerId) trackUidRemovedChallenge(ownerId, challengeId);
        }
        flaggedItems.push({
          id: docSnap.id,
          collection: 'dynamicSessions',
          uid: ownerType === 'user' ? ownerId : undefined,
          challengeId: challengeId || undefined,
          title: typeof data.title === 'string' ? data.title : undefined,
          difficulty: typeof data.difficulty === 'string' ? data.difficulty : undefined,
          status: typeof data.status === 'string' ? data.status : undefined,
          isLegacy: true,
          reason:
            cls.isLegacy
              ? cls.reason
              : `linked_legacy_challenge:${challengeId}`,
          strictValidationValid: cls.strictValidationValid,
          strictIssues: cls.strictIssues,
        });
        backupPayload.dynamicSessions.push({ docId: docSnap.id, ...data });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.dynamicSessions.preserved += 1;
        if (subjectKey) {
          const list = remainingSessionsBySubject.get(subjectKey) ?? [];
          list.push(data as DynamicChallengeSession);
          remainingSessionsBySubject.set(subjectKey, list);
        }
      }
    }

    // 6. Classify dynamicChallengeAttempts
    for (const docSnap of attemptsSnap.docs) {
      counts.dynamicChallengeAttempts.total += 1;
      const data = (docSnap.data() ?? {}) as Partial<SavedChallengeAttemptRecord> & Record<string, unknown>;
      const challengeId = typeof data.challengeId === 'string' ? data.challengeId : '';
      const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
      const uid = typeof data.uid === 'string' ? data.uid : undefined;
      if (uid) {
        allKnownUids.add(uid);
        allKnownSubjects.add(`user:${uid}`);
      }

      const isLegacy =
        (challengeId && removedChallengeIds.has(challengeId)) ||
        (sessionId && removedSessionIds.has(sessionId)) ||
        (challengeId && !validSelectionChallengeIds.has(challengeId));

      if (isLegacy) {
        counts.dynamicChallengeAttempts.legacy += 1;
        flaggedItems.push({
          id: docSnap.id,
          collection: 'dynamicChallengeAttempts',
          uid,
          challengeId: challengeId || undefined,
          isLegacy: true,
          reason: removedChallengeIds.has(challengeId)
            ? 'legacy_challenge_attempt'
            : removedSessionIds.has(sessionId)
              ? 'legacy_session_attempt'
              : 'orphaned_attempt',
          strictValidationValid: false,
          strictIssues: [],
        });
        backupPayload.dynamicChallengeAttempts.push({ docId: docSnap.id, ...data });
        ops.push({ type: 'delete', ref: docSnap.ref });
      } else {
        counts.dynamicChallengeAttempts.preserved += 1;
      }
    }

    // 7. Clean dynamic-only tutorThreads linked to removed legacy challenges (never Campaign/Academy/General)
    const threadDocs: PurgeDocSnapshot[] = [];
    if (typeof db.collectionGroup === 'function') {
      const tSnap = await db.collectionGroup('tutorThreads').get();
      threadDocs.push(...tSnap.docs);
    } else {
      for (const uid of Array.from(allKnownUids)) {
        const userDocRef = db.collection('users').doc(uid);
        if (typeof userDocRef.collection === 'function') {
          const tSnap = await userDocRef.collection('tutorThreads').get();
          threadDocs.push(...tSnap.docs);
        }
      }
    }

    for (const threadDoc of threadDocs) {
      const data = threadDoc.data() ?? {};
      if (data.challengeType !== 'dynamic') continue;
      counts.dynamicTutorThreads.total += 1;
      const uid = extractUidFromPath(
        threadDoc.ref.path,
        typeof data.uid === 'string' ? data.uid : undefined
      );
      const cid = extractDynamicChallengeIdFromThread(data, threadDoc.id);
      const isRemovedForThreadOwner = Boolean(
        cid &&
          (removedChallengeIds.has(cid) || removedChallengeIdsByUid.get(uid)?.has(cid))
      );
      if (isRemovedForThreadOwner) {
        counts.dynamicTutorThreads.legacy += 1;
        flaggedItems.push({
          id: threadDoc.ref.path || `${uid}/tutorThreads/${threadDoc.id}`,
          collection: 'users/*/tutorThreads',
          uid,
          challengeId: cid ?? undefined,
          isLegacy: true,
          reason: 'tutor_thread_for_removed_legacy_challenge',
          strictValidationValid: false,
          strictIssues: [],
        });

        let archivedMessages: unknown[] = [];
        if (typeof threadDoc.ref.collection === 'function') {
          const msgSnap = await threadDoc.ref.collection('messages').get();
          archivedMessages = msgSnap.docs.map((m) => ({ docId: m.id, ...(m.data() ?? {}) }));
          for (const mDoc of msgSnap.docs) {
            ops.push({ type: 'delete', ref: mDoc.ref });
          }
        }
        backupPayload.tutorThreads.push({
          path: threadDoc.ref.path || `users/${uid}/tutorThreads/${threadDoc.id}`,
          docId: threadDoc.id,
          uid,
          thread: data,
          messages: archivedMessages,
        });
        ops.push({ type: 'delete', ref: threadDoc.ref });
      } else {
        counts.dynamicTutorThreads.preserved += 1;
      }
    }

    // 8. Reconcile dynamicStats across all known subjects + orphaned stats docs
    const existingStatsByDocId = new Map<string, PurgeDocSnapshot>();
    for (const sDoc of statsSnap.docs) {
      counts.dynamicStats.total += 1;
      existingStatsByDocId.set(sDoc.id, sDoc);
    }

    const matchedStatsDocIds = new Set<string>();
    for (const subjectKey of Array.from(allKnownSubjects).sort()) {
      const docId = sha256Hex(subjectKey);
      const statsSnapDoc = existingStatsByDocId.get(docId);
      const before = statsSnapDoc?.exists
        ? (statsSnapDoc.data() as unknown as DynamicChallengeStats)
        : null;
      if (statsSnapDoc) matchedStatsDocIds.add(docId);

      const uid = subjectKey.startsWith('user:') ? subjectKey.slice('user:'.length) : undefined;

      // Merge remaining valid userSavedChallenges + users/*/savedChallenges for UID
      const mergedByChallenge = new Map<
        string,
        Partial<UserSavedChallengeEntry> & { challengeId: string; maxScore?: number }
      >();
      if (uid) {
        for (const entry of remainingUserSavedByUid.get(uid) ?? []) {
          mergedByChallenge.set(entry.challengeId, { ...entry });
        }
        for (const [cid, clientRec] of validClientSavedByUid.get(uid)?.entries() ?? []) {
          const existing = mergedByChallenge.get(cid);
          if (!existing) {
            mergedByChallenge.set(cid, {
              ...(clientRec as Partial<UserSavedChallengeEntry>),
              challengeId: cid,
            });
          } else {
            mergedByChallenge.set(cid, {
              ...existing,
              solved: Boolean(existing.solved || clientRec.solved),
              gaveUp: Boolean(existing.gaveUp || clientRec.gaveUp),
              bestScore: Math.max(
                Number(existing.bestScore ?? 0),
                Number(clientRec.bestScore ?? 0)
              ),
              bestScorePercent: Math.max(
                Number(existing.bestScorePercent ?? 0),
                Number(clientRec.bestScorePercent ?? 0)
              ),
              attemptsCount: Math.max(
                Number(existing.attemptsCount ?? 0),
                Number(clientRec.attemptsCount ?? 0)
              ),
              latestEvaluation:
                existing.latestEvaluation ??
                ((clientRec.latestEvaluation as UserSavedChallengeEntry['latestEvaluation']) ?? null),
            });
          }
        }
      }

      const reconciled = reconcileDynamicStatsFromRemaining({
        entries: Array.from(mergedByChallenge.values()),
        sessions: remainingSessionsBySubject.get(subjectKey) ?? [],
        nowMs,
      });

      const changed = Boolean(before && statsDiffer(before, reconciled.stats));
      if (before || reconciled.remainingValidChallenges > 0) {
        statsChanges.push({
          subjectKey,
          docId,
          uid,
          before,
          after: reconciled.stats,
          remainingValidChallenges: reconciled.remainingValidChallenges,
          changed,
        });
      }

      if (before && changed) {
        counts.dynamicStats.updated += 1;
        backupPayload.dynamicStatsBefore.push({ docId, subjectKey, before });
        ops.push({
          type: 'set',
          ref: statsSnapDoc!.ref,
          data: reconciled.stats as unknown as Record<string, unknown>,
        });
      } else if (before) {
        counts.dynamicStats.unchanged += 1;
      }
    }

    // Also inspect any remaining unmatched dynamicStats doc (e.g., anonymous/guest hash with no active sessions)
    for (const [docId, statsDoc] of existingStatsByDocId.entries()) {
      if (matchedStatsDocIds.has(docId)) continue;
      const before = (statsDoc.data() ?? null) as DynamicChallengeStats | null;
      const hasNonZero =
        before &&
        ((before.challengesAttempted ?? 0) > 0 ||
          (before.challengesSolved ?? 0) > 0 ||
          (before.totalPoints ?? 0) > 0 ||
          (before.evaluatedSessionsCount ?? 0) > 0);
      if (hasNonZero) {
        const emptyStats = reconcileDynamicStatsFromRemaining({ entries: [], sessions: [], nowMs }).stats;
        counts.dynamicStats.zeroedOrphans += 1;
        statsChanges.push({
          subjectKey: `unmatched_hash:${docId}`,
          docId,
          before,
          after: emptyStats,
          remainingValidChallenges: 0,
          changed: true,
        });
        backupPayload.dynamicStatsBefore.push({ docId, subjectKey: `unmatched_hash:${docId}`, before });
        ops.push({
          type: 'set',
          ref: statsDoc.ref,
          data: emptyStats as unknown as Record<string, unknown>,
        });
      } else {
        counts.dynamicStats.unchanged += 1;
      }
    }

    // 9. Update users/{uid}/private/deletedChallenges tombstones for deleted user challenges (capped <= 250 per firestore.rules)
    for (const [uid, cidSet] of removedChallengeIdsByUid.entries()) {
      const userDocRef = db.collection('users').doc(uid);
      if (typeof userDocRef.collection !== 'function' || cidSet.size === 0) continue;
      const deletedRef = userDocRef.collection('private').doc('deletedChallenges');
      try {
        const snap = await deletedRef.get();
        const existingData = snap.exists ? snap.data() ?? {} : null;
        const existingIds = Array.isArray(existingData?.deletedIds)
          ? existingData!.deletedIds.filter((id): id is string => typeof id === 'string')
          : [];
        const mergedIds = Array.from(
          new Set([...existingIds, ...Array.from(cidSet)].filter((id) => id.length > 0 && id.length <= 64))
        ).slice(-250);
        const nowDate = new Date(nowMs);
        backupPayload.deletedChallengesBefore.push({
          uid,
          exists: snap.exists,
          data: existingData,
        });
        counts.tombstonesUpdated += 1;
        ops.push({
          type: 'set',
          ref: deletedRef,
          data: {
            uid,
            deletedIds: mergedIds,
            createdAt: existingData?.createdAt ?? nowDate,
            updatedAt: nowDate,
          },
        });
      } catch (err) {
        warnings.push(
          `Failed reading tombstones for uid=${uid}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }

    if (backupDir) {
      writeJsonAtomic(path.join(backupDir, 'firestore-backup.json'), backupPayload);
    }

    if (!dryRun && ops.length > 0) {
      const commitResult = await commitBatchedOps(db, ops, params.batchSize);
      totals.deleted += commitResult.deleted;
      totals.failed += commitResult.failed;
      batchErrors.push(...commitResult.errors);
    }
  }

  // Optional local dataDir cleanup (never touches campaign-sessions.json, users-progress.json, verified-leaderboard.json)
  if (params.dataDir && fs.existsSync(params.dataDir)) {
    const dataDir = path.resolve(params.dataDir);
    const localBackup: Record<string, unknown> = {};
    const savedScenariosPath = path.join(dataDir, 'saved-scenarios.json');
    const poolPath = path.join(dataDir, 'validated-fallback-pool.json');
    const userSavedPath = path.join(dataDir, 'user-saved-challenges.json');
    const sessionsPath = path.join(dataDir, 'dynamic-sessions.json');
    const attemptsPath = path.join(dataDir, 'dynamic-attempts.json');
    const statsPath = path.join(dataDir, 'dynamic-stats.json');

    const savedScenariosFile = readJsonIfExists<SavedScenarioRecord[]>(savedScenariosPath);
    const poolFile = readJsonIfExists<ValidatedPoolScenario[]>(poolPath);
    const userSavedFile = readJsonIfExists<UserSavedChallengeEntry[]>(userSavedPath);
    const sessionsFile = readJsonIfExists<DynamicChallengeSession[]>(sessionsPath);
    const attemptsFile = readJsonIfExists<unknown>(attemptsPath);
    const statsFile = readJsonIfExists<Record<string, DynamicChallengeStats>>(statsPath);

    if (
      savedScenariosFile.exists ||
      poolFile.exists ||
      userSavedFile.exists ||
      sessionsFile.exists ||
      attemptsFile.exists ||
      statsFile.exists
    ) {
      localScanned = true;
      const localRemovedChallengeIds = new Set<string>();
      const localValidChallengeIds = new Set<string>();
      const localRemovedSessionIds = new Set<string>();

      const nextScenarios: SavedScenarioRecord[] = [];
      for (const sc of savedScenariosFile.data ?? []) {
        counts.savedScenarios.total += 1;
        const cls = classifyServerScenarioRecord(sc);
        if (cls.isLegacy) {
          counts.savedScenarios.legacy += 1;
          if (sc.challengeId) localRemovedChallengeIds.add(sc.challengeId);
          flaggedItems.push({
            id: sc.challengeId || 'unknown',
            collection: 'local:saved-scenarios.json',
            uid: sc.ownerUid,
            challengeId: sc.challengeId,
            title: sc.title,
            difficulty: sc.difficulty,
            isLegacy: true,
            reason: cls.reason,
            strictValidationValid: cls.strictValidationValid,
            strictIssues: cls.strictIssues,
          });
        } else {
          counts.savedScenarios.preserved += 1;
          if (sc.challengeId) localValidChallengeIds.add(sc.challengeId);
          nextScenarios.push(sc);
        }
      }

      const nextPool: ValidatedPoolScenario[] = [];
      for (const p of poolFile.data ?? []) {
        counts.validatedFallbackPool.total += 1;
        const cls = classifyServerScenarioRecord(p);
        if (cls.isLegacy) {
          counts.validatedFallbackPool.legacy += 1;
          flaggedItems.push({
            id: p.title || 'unknown',
            collection: 'local:validated-fallback-pool.json',
            title: p.title,
            difficulty: p.difficulty,
            isLegacy: true,
            reason: cls.reason,
            strictValidationValid: cls.strictValidationValid,
            strictIssues: cls.strictIssues,
          });
        } else {
          counts.validatedFallbackPool.preserved += 1;
          nextPool.push(p);
        }
      }

      const nextUserSaved: UserSavedChallengeEntry[] = [];
      const localRemainingByUid = new Map<string, UserSavedChallengeEntry[]>();
      const localSubjects = new Set<string>();
      for (const entry of userSavedFile.data ?? []) {
        counts.userSavedChallenges.total += 1;
        localSubjects.add(`user:${entry.uid}`);
        const isLegacy =
          localRemovedChallengeIds.has(entry.challengeId) ||
          !localValidChallengeIds.has(entry.challengeId) ||
          hasExplicitLegacyDynamicMarker(entry);
        if (isLegacy) {
          counts.userSavedChallenges.legacy += 1;
          if (entry.challengeId) localRemovedChallengeIds.add(entry.challengeId);
          flaggedItems.push({
            id: entry.entryId,
            collection: 'local:user-saved-challenges.json',
            uid: entry.uid,
            challengeId: entry.challengeId,
            title: entry.title,
            difficulty: entry.difficulty,
            status: entry.status,
            isLegacy: true,
            reason: 'local_legacy_or_orphaned',
            strictValidationValid: false,
            strictIssues: [],
          });
        } else {
          counts.userSavedChallenges.preserved += 1;
          nextUserSaved.push(entry);
          const list = localRemainingByUid.get(entry.uid) ?? [];
          list.push(entry);
          localRemainingByUid.set(entry.uid, list);
        }
      }

      const nextSessions: DynamicChallengeSession[] = [];
      const localSessionsBySubject = new Map<string, DynamicChallengeSession[]>();
      for (const sess of sessionsFile.data ?? []) {
        counts.dynamicSessions.total += 1;
        const subjectKey = `${sess.ownerType}:${sess.ownerId}`;
        localSubjects.add(subjectKey);
        const cls = classifyServerScenarioRecord(sess);
        const sessChallengeId = extractSessionChallengeId(sess as unknown as Record<string, unknown>);
        const isLegacy =
          cls.isLegacy ||
          Boolean(sessChallengeId && localRemovedChallengeIds.has(sessChallengeId));
        if (isLegacy) {
          counts.dynamicSessions.legacy += 1;
          localRemovedSessionIds.add(sess.sessionId);
          flaggedItems.push({
            id: sess.sessionId,
            collection: 'local:dynamic-sessions.json',
            uid: sess.ownerType === 'user' ? sess.ownerId : undefined,
            challengeId: sess.challengeId,
            title: sess.title,
            difficulty: sess.difficulty,
            isLegacy: true,
            reason: cls.isLegacy ? cls.reason : 'linked_legacy_challenge',
            strictValidationValid: cls.strictValidationValid,
            strictIssues: cls.strictIssues,
          });
        } else {
          counts.dynamicSessions.preserved += 1;
          nextSessions.push(sess);
          const list = localSessionsBySubject.get(subjectKey) ?? [];
          list.push(sess);
          localSessionsBySubject.set(subjectKey, list);
        }
      }

      // Store dynamic-attempts.json as SavedChallengeAttemptRecord[] (matching LocalAtomicStore).
      // Also recover safely if an older migration run wrote a keyed object map.
      const rawAttemptsList: SavedChallengeAttemptRecord[] = Array.isArray(attemptsFile.data)
        ? attemptsFile.data
        : isPlainObject(attemptsFile.data)
          ? Object.values(attemptsFile.data).flatMap((v) =>
              Array.isArray(v) ? (v as SavedChallengeAttemptRecord[]) : []
            )
          : [];
      const nextAttempts: SavedChallengeAttemptRecord[] = [];
      let localAttemptsDeleted = 0;
      for (const att of rawAttemptsList) {
        if (!att || typeof att !== 'object') continue;
        counts.dynamicChallengeAttempts.total += 1;
        const isRemoved =
          (att.challengeId && localRemovedChallengeIds.has(att.challengeId)) ||
          (att.sessionId && localRemovedSessionIds.has(att.sessionId)) ||
          (att.challengeId && !localValidChallengeIds.has(att.challengeId));
        if (isRemoved) {
          counts.dynamicChallengeAttempts.legacy += 1;
          localAttemptsDeleted += 1;
        } else {
          counts.dynamicChallengeAttempts.preserved += 1;
          nextAttempts.push(att);
        }
      }

      const nextStats: Record<string, DynamicChallengeStats> = { ...(statsFile.data ?? {}) };
      for (const key of Object.keys(nextStats)) {
        localSubjects.add(key);
      }
      for (const subjectKey of Array.from(localSubjects).sort()) {
        const before = statsFile.data?.[subjectKey] ?? null;
        if (before) counts.dynamicStats.total += 1;
        const uid = subjectKey.startsWith('user:') ? subjectKey.slice('user:'.length) : undefined;
        const reconciled = reconcileDynamicStatsFromRemaining({
          entries: uid ? localRemainingByUid.get(uid) ?? [] : [],
          sessions: localSessionsBySubject.get(subjectKey) ?? [],
          nowMs,
        });
        const changed = Boolean(before && statsDiffer(before, reconciled.stats));
        if (before) {
          nextStats[subjectKey] = changed ? reconciled.stats : before;
          statsChanges.push({
            subjectKey,
            docId: `local:${subjectKey}`,
            uid,
            before,
            after: reconciled.stats,
            remainingValidChallenges: reconciled.remainingValidChallenges,
            changed,
          });
          if (changed) counts.dynamicStats.updated += 1;
          else counts.dynamicStats.unchanged += 1;
        }
      }

      if (backupDir) {
        localBackup.savedScenarios = savedScenariosFile.data;
        localBackup.validatedFallbackPool = poolFile.data;
        localBackup.userSavedChallenges = userSavedFile.data;
        localBackup.dynamicSessions = sessionsFile.data;
        localBackup.dynamicChallengeAttempts = attemptsFile.data;
        localBackup.dynamicStats = statsFile.data;
        writeJsonAtomic(path.join(backupDir, 'local-store-backup.json'), localBackup);
      }

      if (!dryRun) {
        try {
          if (savedScenariosFile.exists) writeJsonAtomic(savedScenariosPath, nextScenarios);
          if (poolFile.exists) writeJsonAtomic(poolPath, nextPool);
          if (userSavedFile.exists) writeJsonAtomic(userSavedPath, nextUserSaved);
          if (sessionsFile.exists) writeJsonAtomic(sessionsPath, nextSessions);
          if (attemptsFile.exists) writeJsonAtomic(attemptsPath, nextAttempts);
          if (statsFile.exists) writeJsonAtomic(statsPath, nextStats);
          totals.deleted +=
            flaggedItems.filter((item) => item.collection.startsWith('local:')).length +
            localAttemptsDeleted;
        } catch (err) {
          const msg = `Local dataDir write failed: ${err instanceof Error ? err.message : String(err)}`;
          batchErrors.push(msg);
          totals.failed +=
            flaggedItems.filter((item) => item.collection.startsWith('local:')).length +
            localAttemptsDeleted;
        }
      }
    }
  }

  totals.identified = flaggedItems.length;
  totals.skipped = preservedItems.length;
  if (dryRun) {
    totals.deleted = 0;
  }

  const verifiedClean =
    flaggedItems.length === 0 &&
    statsChanges.every((s) => !s.changed) &&
    batchErrors.length === 0;

  const completedAt = new Date().toISOString();
  const report: LegacyPurgeReport = {
    startedAt,
    completedAt,
    mode,
    dryRun,
    verifiedClean,
    backupDir,
    dataDir: params.dataDir ?? null,
    firestoreScanned,
    localScanned,
    totals,
    batchErrors,
    counts,
    flaggedItems,
    preservedItems,
    statsChanges,
    warnings,
  };

  if (backupDir) {
    writeJsonAtomic(path.join(backupDir, 'report.json'), report);
  }

  return report;
}
