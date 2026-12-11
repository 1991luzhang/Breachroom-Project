import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ServerConfig } from './config';
import {
  CAMPAIGN_ROOM_SPECS,
  type ServerRoomCompletionRecord,
  VALID_INTEL_IDS,
  calculateCampaignRoomScore,
  computeServerAchievements,
} from './campaignSpecs';
import type { ChallengeDifficulty, SubscriptionEntitlementRecord } from './entitlements';

export type DynamicSessionStatus = 'active' | 'grading' | 'completed' | 'failed';

export interface DynamicEvidenceItem {
  id: string;
  label: string;
  category: string;
  content: string;
}

export interface DynamicEvaluationPayload {
  sessionId: string;
  correct: boolean;
  score: number;
  pointsAwarded: number;
  maxScore: number;
  hintsUsed: number;
  hintPenalty: number;
  feedback: string;
  keyPointsCovered: string[];
  keyPointsMissed: string[];
  alreadySubmitted: boolean;
}

export interface DynamicChallengeSession {
  sessionId: string;
  ownerType: 'user' | 'guest';
  ownerId: string;
  createdAt: number;
  expiresAt: number;
  difficulty: ChallengeDifficulty;
  domain: string;
  title: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  hints: [string, string, string];
  hintsRevealed: number;
  expectedAnswer: string;
  evaluationCriteria: string[];
  explanation: string;
  maxScore: number;
  status: DynamicSessionStatus;
  gradingStartedAt: number | null;
  retryCount: number;
  cachedEvaluation: DynamicEvaluationPayload | null;
}

export interface UsageQuotaRecord {
  subjectKey: string;
  dailyDate: string;
  dailyCount: number;
  monthlyDate: string;
  monthlyCount: number;
  totalTokens: number;
  updatedAt: string;
}

export interface VerifiedLeaderboardEntry {
  uid: string;
  callsign: string;
  score: number;
  roomsCleared: number;
  totalTimeSeconds: number;
  hintsUsed: number;
  achievementsUnlocked: number;
  verified: true;
  updatedAt: string;
}

export interface UserServerProgress {
  uid: string;
  callsign: string;
  completedRooms: Record<number, ServerRoomCompletionRecord>;
  unlockedAchievements: string[];
  readIntelIds: string[];
  migratedLocalAt: string | null;
  updatedAt: string;
}

export interface RevealHintResult {
  status: 'ok' | 'not_found' | 'forbidden' | 'expired' | 'locked' | 'all_revealed';
  hintsRevealed?: number;
  revealedHints?: string[];
  hintPenalty?: number;
}

export interface BeginGradingResult {
  status: 'acquired' | 'not_found' | 'forbidden' | 'expired' | 'already_completed' | 'in_progress' | 'retry_exhausted';
  session?: DynamicChallengeSession;
  cachedEvaluation?: DynamicEvaluationPayload;
}

export interface QuotaCheckResult {
  allowed: boolean;
  reason?: string;
  dailyUsed: number;
  dailyLimit: number;
  monthlyUsed: number;
  monthlyLimit: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

export interface PersistenceStore {
  readonly mode: 'local-atomic' | 'firestore-admin';
  healthCheck(): Promise<{ ok: boolean; mode: string }>;
  consumeRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult>;
  getUsageQuota(subjectKey: string): Promise<UsageQuotaRecord>;
  checkAndConsumeGenerationQuota(subjectKey: string, dailyLimit: number, monthlyLimit: number): Promise<QuotaCheckResult>;
  refundGenerationQuota(subjectKey: string): Promise<void>;
  recordTokenUsage(subjectKey: string, tokens: number): Promise<void>;
  getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null>;
  createDynamicSession(session: DynamicChallengeSession): Promise<void>;
  getRecentSessionTitles(limit?: number): Promise<string[]>;
  revealDynamicHint(sessionId: string, ownerType: 'user' | 'guest', ownerId: string): Promise<RevealHintResult>;
  beginSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    maxRetries: number
  ): Promise<BeginGradingResult>;
  completeSessionGrading(sessionId: string, evaluation: DynamicEvaluationPayload): Promise<void>;
  failSessionGrading(sessionId: string): Promise<void>;
  getUserProgress(uid: string): Promise<UserServerProgress | null>;
  recordCampaignCompletion(params: {
    uid: string;
    callsign?: string;
    roomId: number;
    elapsedSeconds: number;
    hintsUsed: number;
    mistakes: number;
  }): Promise<{
    progress: UserServerProgress;
    roomScore: number;
    newlyUnlocked: string[];
    leaderboardRank: number | null;
  }>;
  markIntelRead(uid: string, intelId: string): Promise<UserServerProgress>;
  migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    completedRooms: Record<string, { elapsedSeconds: number; hintsUsed: number; mistakes?: number }>;
    readIntelIds: string[];
  }): Promise<{
    progress: UserServerProgress;
    importedRoomsCount: number;
    skippedRoomsCount: number;
    alreadyMigrated: boolean;
  }>;
  updateCallsignAndPublish(uid: string, callsign: string): Promise<{
    entries: VerifiedLeaderboardEntry[];
    rank: number | null;
    progress: UserServerProgress;
  }>;
  getLeaderboard(limit?: number): Promise<VerifiedLeaderboardEntry[]>;
  flush(): Promise<void>;
}

const CALLSIGN_REGEX = /^[a-zA-Z0-9 _.-]{2,24}$/;

export function isValidCallsign(raw: string): boolean {
  return CALLSIGN_REGEX.test(raw.trim());
}

function getDateKeys(now = new Date()): { dailyDate: string; monthlyDate: string } {
  const iso = now.toISOString();
  return {
    dailyDate: iso.slice(0, 10),
    monthlyDate: iso.slice(0, 7),
  };
}

function sortLeaderboard(entries: VerifiedLeaderboardEntry[]): VerifiedLeaderboardEntry[] {
  return [...entries].sort((a, b) => {
    if (b.roomsCleared !== a.roomsCleared) return b.roomsCleared - a.roomsCleared;
    if (b.score !== a.score) return b.score - a.score;
    return a.totalTimeSeconds - b.totalTimeSeconds;
  });
}

function summarizeProgressForLeaderboard(progress: UserServerProgress): Omit<VerifiedLeaderboardEntry, 'verified'> {
  const records = Object.values(progress.completedRooms);
  return {
    uid: progress.uid,
    callsign: progress.callsign,
    score: records.reduce((sum, r) => sum + r.bestScore, 0),
    roomsCleared: records.length,
    totalTimeSeconds: records.reduce((sum, r) => sum + r.bestTimeSeconds, 0),
    hintsUsed: records.reduce((sum, r) => sum + r.hintsUsed, 0),
    achievementsUnlocked: progress.unlockedAchievements.length,
    updatedAt: new Date().toISOString(),
  };
}

export class LocalAtomicStore implements PersistenceStore {
  public readonly mode = 'local-atomic' as const;
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly sessions = new Map<string, DynamicChallengeSession>();
  private readonly rateLimits = new Map<string, { count: number; windowStart: number }>();
  private readonly quotas = new Map<string, UsageQuotaRecord>();
  private readonly entitlements = new Map<string, SubscriptionEntitlementRecord>();
  private readonly users = new Map<string, UserServerProgress>();
  private readonly leaderboard = new Map<string, VerifiedLeaderboardEntry>();
  private readonly recentTitles: string[] = [];

  private readonly files: {
    sessions: string;
    quotas: string;
    entitlements: string;
    users: string;
    leaderboard: string;
  };

  constructor(private readonly config: ServerConfig) {
    this.files = {
      sessions: path.join(config.dataDir, 'dynamic-sessions.json'),
      quotas: path.join(config.dataDir, 'usage-quotas.json'),
      entitlements: path.join(config.dataDir, 'entitlements.json'),
      users: path.join(config.dataDir, 'users-progress.json'),
      leaderboard: path.join(config.dataDir, 'verified-leaderboard.json'),
    };
    this.ensureDir();
    this.hydrateFromDisk();
  }

  private ensureDir(): void {
    if (!fs.existsSync(this.config.dataDir)) {
      fs.mkdirSync(this.config.dataDir, { recursive: true });
    }
  }

  private readJsonFile<T>(filePath: string, fallback: T): T {
    try {
      if (!fs.existsSync(filePath)) return fallback;
      const raw = fs.readFileSync(filePath, 'utf-8');
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private writeJsonAtomic(filePath: string, data: unknown): void {
    this.ensureDir();
    const tmp = `${filePath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmp, filePath);
  }

  private hydrateFromDisk(): void {
    const now = Date.now();
    const rawSessions = this.readJsonFile<DynamicChallengeSession[]>(this.files.sessions, []);
    for (const s of rawSessions) {
      if (s && typeof s.sessionId === 'string' && s.expiresAt > now) {
        // Recover stale in-flight grading locks cleanly after a crash/restart
        if (s.status === 'grading') {
          s.status = 'failed';
          s.gradingStartedAt = null;
        }
        this.sessions.set(s.sessionId, s);
      }
    }

    const rawQuotas = this.readJsonFile<UsageQuotaRecord[]>(this.files.quotas, []);
    for (const q of rawQuotas) {
      if (q && typeof q.subjectKey === 'string') this.quotas.set(q.subjectKey, q);
    }

    const rawEnts = this.readJsonFile<SubscriptionEntitlementRecord[]>(this.files.entitlements, []);
    for (const e of rawEnts) {
      if (e && typeof e.uid === 'string') this.entitlements.set(e.uid, e);
    }

    const rawUsers = this.readJsonFile<UserServerProgress[]>(this.files.users, []);
    for (const u of rawUsers) {
      if (u && typeof u.uid === 'string') this.users.set(u.uid, u);
    }

    const rawLb = this.readJsonFile<VerifiedLeaderboardEntry[]>(this.files.leaderboard, []);
    for (const entry of rawLb) {
      if (entry && typeof entry.uid === 'string' && entry.verified === true) {
        this.leaderboard.set(entry.uid, entry);
      }
    }
  }

  private persistSessions(): void {
    this.writeJsonAtomic(this.files.sessions, Array.from(this.sessions.values()));
  }

  private persistQuotas(): void {
    this.writeJsonAtomic(this.files.quotas, Array.from(this.quotas.values()));
  }

  private persistUsers(): void {
    this.writeJsonAtomic(this.files.users, Array.from(this.users.values()));
  }

  private persistLeaderboard(): void {
    this.writeJsonAtomic(
      this.files.leaderboard,
      sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, 200)
    );
  }

  private async runWithLock<T>(key: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => current);
    this.locks.set(key, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }

  private pruneSessions(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (session.expiresAt + 60_000 <= now) {
        this.sessions.delete(id);
      }
    }
    while (this.sessions.size >= this.config.maxDynamicSessions) {
      const oldest = this.sessions.keys().next().value;
      if (!oldest) break;
      this.sessions.delete(oldest);
    }
  }

  async healthCheck(): Promise<{ ok: boolean; mode: string }> {
    this.ensureDir();
    return { ok: true, mode: this.mode };
  }

  async consumeRateLimit(bucketKey: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    return this.runWithLock(`rl:${bucketKey}`, () => {
      const now = Date.now();
      const current = this.rateLimits.get(bucketKey);
      if (!current || now - current.windowStart >= windowMs) {
        this.rateLimits.set(bucketKey, { count: 1, windowStart: now });
        return {
          allowed: true,
          retryAfterSeconds: Math.ceil(windowMs / 1000),
          remaining: Math.max(0, limit - 1),
        };
      }
      if (current.count >= limit) {
        const retryAfterSeconds = Math.max(1, Math.ceil((current.windowStart + windowMs - now) / 1000));
        return { allowed: false, retryAfterSeconds, remaining: 0 };
      }
      current.count += 1;
      return {
        allowed: true,
        retryAfterSeconds: Math.max(1, Math.ceil((current.windowStart + windowMs - now) / 1000)),
        remaining: Math.max(0, limit - current.count),
      };
    });
  }

  async getUsageQuota(subjectKey: string): Promise<UsageQuotaRecord> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys();
      const existing = this.quotas.get(subjectKey);
      if (!existing) {
        return {
          subjectKey,
          dailyDate,
          dailyCount: 0,
          monthlyDate,
          monthlyCount: 0,
          totalTokens: 0,
          updatedAt: new Date().toISOString(),
        };
      }
      return {
        ...existing,
        dailyDate,
        dailyCount: existing.dailyDate === dailyDate ? existing.dailyCount : 0,
        monthlyDate,
        monthlyCount: existing.monthlyDate === monthlyDate ? existing.monthlyCount : 0,
      };
    });
  }

  async checkAndConsumeGenerationQuota(
    subjectKey: string,
    dailyLimit: number,
    monthlyLimit: number
  ): Promise<QuotaCheckResult> {
    return this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys();
      const prev = this.quotas.get(subjectKey);
      const dailyUsed = prev && prev.dailyDate === dailyDate ? prev.dailyCount : 0;
      const monthlyUsed = prev && prev.monthlyDate === monthlyDate ? prev.monthlyCount : 0;

      if (dailyUsed >= dailyLimit) {
        return {
          allowed: false,
          reason: `Daily challenge limit reached (${dailyLimit}/day).`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
          monthlyLimit,
        };
      }

      if (monthlyUsed >= monthlyLimit) {
        return {
          allowed: false,
          reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
          dailyUsed,
          dailyLimit,
          monthlyUsed,
          monthlyLimit,
        };
      }

      const next: UsageQuotaRecord = {
        subjectKey,
        dailyDate,
        dailyCount: dailyUsed + 1,
        monthlyDate,
        monthlyCount: monthlyUsed + 1,
        totalTokens: prev?.totalTokens ?? 0,
        updatedAt: new Date().toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();

      return {
        allowed: true,
        dailyUsed: next.dailyCount,
        dailyLimit,
        monthlyUsed: next.monthlyCount,
        monthlyLimit,
      };
    });
  }

  async refundGenerationQuota(subjectKey: string): Promise<void> {
    await this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys();
      const prev = this.quotas.get(subjectKey);
      if (!prev) return;
      const next: UsageQuotaRecord = {
        ...prev,
        dailyCount: prev.dailyDate === dailyDate ? Math.max(0, prev.dailyCount - 1) : 0,
        monthlyCount: prev.monthlyDate === monthlyDate ? Math.max(0, prev.monthlyCount - 1) : 0,
        updatedAt: new Date().toISOString(),
      };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();
    });
  }

  async recordTokenUsage(subjectKey: string, tokens: number): Promise<void> {
    if (!Number.isFinite(tokens) || tokens <= 0) return;
    await this.runWithLock(`quota:${subjectKey}`, () => {
      const { dailyDate, monthlyDate } = getDateKeys();
      const prev = this.quotas.get(subjectKey);
      const next: UsageQuotaRecord = prev
        ? {
            ...prev,
            totalTokens: prev.totalTokens + Math.round(tokens),
            updatedAt: new Date().toISOString(),
          }
        : {
            subjectKey,
            dailyDate,
            dailyCount: 0,
            monthlyDate,
            monthlyCount: 0,
            totalTokens: Math.round(tokens),
            updatedAt: new Date().toISOString(),
          };
      this.quotas.set(subjectKey, next);
      this.persistQuotas();
    });
  }

  async getEntitlement(uid: string): Promise<SubscriptionEntitlementRecord | null> {
    return this.entitlements.get(uid) ?? null;
  }

  async createDynamicSession(session: DynamicChallengeSession): Promise<void> {
    await this.runWithLock('sessions:global', () => {
      this.pruneSessions();
      this.sessions.set(session.sessionId, session);
      this.recentTitles.push(session.title);
      if (this.recentTitles.length > 20) this.recentTitles.shift();
      this.persistSessions();
    });
  }

  async getRecentSessionTitles(limit = 6): Promise<string[]> {
    return this.recentTitles.slice(-limit);
  }

  async revealDynamicHint(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string
  ): Promise<RevealHintResult> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        this.pruneSessions();
        return { status: 'not_found' };
      }
      if (session.expiresAt <= Date.now()) {
        this.sessions.delete(sessionId);
        this.pruneSessions();
        this.persistSessions();
        return { status: 'expired' };
      }
      this.pruneSessions();
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return { status: 'forbidden' };
      }
      if (session.status === 'completed' || session.status === 'grading') {
        return {
          status: 'locked',
          hintsRevealed: session.hintsRevealed,
          revealedHints: session.hints.slice(0, session.hintsRevealed),
          hintPenalty: session.hintsRevealed * 75,
        };
      }
      if (session.hintsRevealed >= 3) {
        return {
          status: 'all_revealed',
          hintsRevealed: 3,
          revealedHints: [...session.hints],
          hintPenalty: 3 * 75,
        };
      }
      session.hintsRevealed += 1;
      this.persistSessions();
      return {
        status: 'ok',
        hintsRevealed: session.hintsRevealed,
        revealedHints: session.hints.slice(0, session.hintsRevealed),
        hintPenalty: session.hintsRevealed * 75,
      };
    });
  }

  async beginSessionGrading(
    sessionId: string,
    ownerType: 'user' | 'guest',
    ownerId: string,
    maxRetries: number
  ): Promise<BeginGradingResult> {
    return this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) {
        this.pruneSessions();
        return { status: 'not_found' };
      }
      if (session.expiresAt <= Date.now()) {
        this.sessions.delete(sessionId);
        this.pruneSessions();
        this.persistSessions();
        return { status: 'expired' };
      }
      this.pruneSessions();
      if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
        return { status: 'forbidden' };
      }
      if (session.status === 'completed' && session.cachedEvaluation) {
        return {
          status: 'already_completed',
          cachedEvaluation: {
            ...session.cachedEvaluation,
            pointsAwarded: 0,
            alreadySubmitted: true,
          },
        };
      }
      if (session.status === 'grading') {
        return { status: 'in_progress' };
      }
      if (session.status === 'failed' && session.retryCount >= maxRetries) {
        return { status: 'retry_exhausted' };
      }

      session.status = 'grading';
      session.gradingStartedAt = Date.now();
      this.persistSessions();
      return { status: 'acquired', session: { ...session } };
    });
  }

  async completeSessionGrading(sessionId: string, evaluation: DynamicEvaluationPayload): Promise<void> {
    await this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      session.status = 'completed';
      session.gradingStartedAt = null;
      session.cachedEvaluation = evaluation;
      this.persistSessions();
    });
  }

  async failSessionGrading(sessionId: string): Promise<void> {
    await this.runWithLock(`session:${sessionId}`, () => {
      const session = this.sessions.get(sessionId);
      if (!session) return;
      session.status = 'failed';
      session.gradingStartedAt = null;
      session.retryCount += 1;
      this.persistSessions();
    });
  }

  private getOrCreateUser(uid: string): UserServerProgress {
    const existing = this.users.get(uid);
    if (existing) return existing;
    const created: UserServerProgress = {
      uid,
      callsign: '',
      completedRooms: {},
      unlockedAchievements: [],
      readIntelIds: [],
      migratedLocalAt: null,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(uid, created);
    return created;
  }

  async getUserProgress(uid: string): Promise<UserServerProgress | null> {
    return this.users.get(uid) ?? null;
  }

  async recordCampaignCompletion(params: {
    uid: string;
    callsign?: string;
    roomId: number;
    elapsedSeconds: number;
    hintsUsed: number;
    mistakes: number;
  }) {
    return this.runWithLock(`user:${params.uid}`, () => {
      const profile = this.getOrCreateUser(params.uid);
      if (params.callsign && isValidCallsign(params.callsign)) {
        profile.callsign = params.callsign.trim();
      }

      const roomScore = calculateCampaignRoomScore({
        roomId: params.roomId,
        elapsedSeconds: params.elapsedSeconds,
        hintsUsed: params.hintsUsed,
        mistakes: params.mistakes,
      });
      const safeElapsed = Math.min(86_400, Math.max(1, Math.round(params.elapsedSeconds)));
      const safeHints = Math.min(3, Math.max(0, Math.round(params.hintsUsed)));
      const prev = profile.completedRooms[params.roomId];

      profile.completedRooms[params.roomId] = {
        roomId: params.roomId,
        bestScore: prev ? Math.max(prev.bestScore, roomScore) : roomScore,
        bestTimeSeconds: prev ? Math.min(prev.bestTimeSeconds, safeElapsed) : safeElapsed,
        hintsUsed: prev ? Math.min(prev.hintsUsed, safeHints) : safeHints,
        attempts: (prev?.attempts ?? 0) + 1,
        completedAt: new Date().toISOString(),
      };

      const prevAch = new Set(profile.unlockedAchievements);
      const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
        roomId: params.roomId,
        elapsedSeconds: safeElapsed,
        hintsUsed: safeHints,
        mistakes: params.mistakes,
      });
      for (const a of prevAch) {
        if (!nextAch.includes(a)) nextAch.push(a);
      }
      const newlyUnlocked = nextAch.filter((a) => !prevAch.has(a));
      profile.unlockedAchievements = nextAch;
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      let leaderboardRank: number | null = null;
      if (isValidCallsign(profile.callsign)) {
        const entry: VerifiedLeaderboardEntry = {
          ...summarizeProgressForLeaderboard(profile),
          verified: true,
        };
        this.leaderboard.set(profile.uid, entry);
        this.persistLeaderboard();
        const sorted = sortLeaderboard(Array.from(this.leaderboard.values()));
        const idx = sorted.findIndex((e) => e.uid === profile.uid);
        leaderboardRank = idx >= 0 ? idx + 1 : null;
      }

      return {
        progress: { ...profile },
        roomScore,
        newlyUnlocked,
        leaderboardRank,
      };
    });
  }

  async markIntelRead(uid: string, intelId: string): Promise<UserServerProgress> {
    return this.runWithLock(`user:${uid}`, () => {
      const profile = this.getOrCreateUser(uid);
      if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
        profile.readIntelIds = [...profile.readIntelIds, intelId];
        profile.unlockedAchievements = Array.from(
          new Set([
            ...profile.unlockedAchievements,
            ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
          ])
        );
        profile.updatedAt = new Date().toISOString();
        this.persistUsers();
      }
      return { ...profile };
    });
  }

  async migrateLocalProgress(params: {
    uid: string;
    callsign?: string;
    completedRooms: Record<string, { elapsedSeconds: number; hintsUsed: number; mistakes?: number }>;
    readIntelIds: string[];
  }) {
    return this.runWithLock(`user:${params.uid}`, () => {
      const profile = this.getOrCreateUser(params.uid);
      if (profile.migratedLocalAt) {
        return {
          progress: { ...profile },
          importedRoomsCount: 0,
          skippedRoomsCount: Object.keys(params.completedRooms).length,
          alreadyMigrated: true,
        };
      }

      if (!profile.callsign && params.callsign && isValidCallsign(params.callsign)) {
        profile.callsign = params.callsign.trim();
      }

      let importedRoomsCount = 0;
      let skippedRoomsCount = 0;

      for (const [rawId, item] of Object.entries(params.completedRooms)) {
        const roomId = Number(rawId);
        if (!CAMPAIGN_ROOM_SPECS[roomId] || !item || typeof item !== 'object') {
          skippedRoomsCount += 1;
          continue;
        }
        // Never overwrite an existing server record during migration
        if (profile.completedRooms[roomId]) {
          skippedRoomsCount += 1;
          continue;
        }

        const elapsed = Number(item.elapsedSeconds);
        const hints = Number(item.hintsUsed ?? 0);
        const mistakes = Number(item.mistakes ?? 0);
        if (!Number.isFinite(elapsed) || elapsed < 5 || elapsed > 86_400) {
          skippedRoomsCount += 1;
          continue;
        }

        const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
        const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
        const serverScore = calculateCampaignRoomScore({
          roomId,
          elapsedSeconds: elapsed,
          hintsUsed: safeHints,
          mistakes: safeMistakes,
        });

        profile.completedRooms[roomId] = {
          roomId,
          bestScore: serverScore,
          bestTimeSeconds: Math.round(elapsed),
          hintsUsed: safeHints,
          attempts: 1,
          completedAt: new Date().toISOString(),
        };
        importedRoomsCount += 1;
      }

      for (const intelId of params.readIntelIds) {
        if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
          profile.readIntelIds.push(intelId);
        }
      }

      // Compute achievements server-side only (never trust client-sent achievement lists)
      profile.unlockedAchievements = computeServerAchievements(
        profile.completedRooms,
        profile.readIntelIds
      );
      profile.migratedLocalAt = new Date().toISOString();
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      if (isValidCallsign(profile.callsign) && Object.keys(profile.completedRooms).length > 0) {
        this.leaderboard.set(profile.uid, {
          ...summarizeProgressForLeaderboard(profile),
          verified: true,
        });
        this.persistLeaderboard();
      }

      return {
        progress: { ...profile },
        importedRoomsCount,
        skippedRoomsCount,
        alreadyMigrated: false,
      };
    });
  }

  async updateCallsignAndPublish(uid: string, callsign: string) {
    return this.runWithLock(`user:${uid}`, () => {
      const cleanCallsign = callsign.trim();
      const profile = this.getOrCreateUser(uid);
      profile.callsign = cleanCallsign;
      profile.updatedAt = new Date().toISOString();
      this.persistUsers();

      const entry: VerifiedLeaderboardEntry = {
        ...summarizeProgressForLeaderboard(profile),
        verified: true,
      };
      this.leaderboard.set(uid, entry);
      this.persistLeaderboard();

      const sorted = sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, 100);
      const idx = sorted.findIndex((e) => e.uid === uid);
      return {
        entries: sorted,
        rank: idx >= 0 ? idx + 1 : null,
        progress: { ...profile },
      };
    });
  }

  async getLeaderboard(limit = 100): Promise<VerifiedLeaderboardEntry[]> {
    return sortLeaderboard(Array.from(this.leaderboard.values())).slice(0, limit);
  }

  async flush(): Promise<void> {
    this.persistSessions();
    this.persistQuotas();
    this.persistUsers();
    this.persistLeaderboard();
  }
}

/**
 * Cloud Run multi-instance Firestore store using atomic transactions.
 * Activated ONLY when FIRESTORE_ADMIN_ENABLED=true on a user-owned GCP project
 * where the runtime service account has roles/datastore.user IAM permissions.
 */
export async function createPersistenceStore(config: ServerConfig): Promise<PersistenceStore> {
  if (!config.firestoreAdminEnabled) {
    return new LocalAtomicStore(config);
  }

  const { getApp, getApps, initializeApp } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().length
    ? getApp()
    : initializeApp({ projectId: config.firebaseProjectId || undefined });
  const db =
    config.firebaseDatabaseId && config.firebaseDatabaseId !== '(default)'
      ? getFirestore(app, config.firebaseDatabaseId)
      : getFirestore(app);

  // Delegate non-Firestore local helper logic via shared transactional Firestore methods
  const fallback = new LocalAtomicStore(config);

  const firestoreStore: PersistenceStore = {
    mode: 'firestore-admin',
    async healthCheck() {
      await db.collection('systemHealth').doc('ping').get();
      return { ok: true, mode: 'firestore-admin' };
    },
    async consumeRateLimit(bucketKey, limit, windowMs) {
      const ref = db.collection('rateLimits').doc(crypto.createHash('sha256').update(bucketKey).digest('hex'));
      return db.runTransaction(async (tx) => {
        const now = Date.now();
        const snap = await tx.get(ref);
        const data = snap.data() as { count?: number; windowStart?: number } | undefined;
        if (!data || !data.windowStart || now - data.windowStart >= windowMs) {
          tx.set(ref, { count: 1, windowStart: now, expiresAt: new Date(now + windowMs * 2) });
          return {
            allowed: true,
            retryAfterSeconds: Math.ceil(windowMs / 1000),
            remaining: Math.max(0, limit - 1),
          };
        }
        const currentCount = data.count ?? 0;
        if (currentCount >= limit) {
          return {
            allowed: false,
            retryAfterSeconds: Math.max(1, Math.ceil((data.windowStart + windowMs - now) / 1000)),
            remaining: 0,
          };
        }
        tx.update(ref, { count: currentCount + 1 });
        return {
          allowed: true,
          retryAfterSeconds: Math.max(1, Math.ceil((data.windowStart + windowMs - now) / 1000)),
          remaining: Math.max(0, limit - (currentCount + 1)),
        };
      });
    },
    async getUsageQuota(subjectKey) {
      const { dailyDate, monthlyDate } = getDateKeys();
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const snap = await db.collection('usageQuotas').doc(docId).get();
      const data = snap.data() as Partial<UsageQuotaRecord> | undefined;
      return {
        subjectKey,
        dailyDate,
        dailyCount: data?.dailyDate === dailyDate ? data.dailyCount ?? 0 : 0,
        monthlyDate,
        monthlyCount: data?.monthlyDate === monthlyDate ? data.monthlyCount ?? 0 : 0,
        totalTokens: data?.totalTokens ?? 0,
        updatedAt: data?.updatedAt ?? new Date().toISOString(),
      };
    },
    async checkAndConsumeGenerationQuota(subjectKey, dailyLimit, monthlyLimit) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      return db.runTransaction(async (tx) => {
        const { dailyDate, monthlyDate } = getDateKeys();
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        const dailyUsed = prev?.dailyDate === dailyDate ? prev.dailyCount ?? 0 : 0;
        const monthlyUsed = prev?.monthlyDate === monthlyDate ? prev.monthlyCount ?? 0 : 0;
        if (dailyUsed >= dailyLimit) {
          return {
            allowed: false,
            reason: `Daily challenge limit reached (${dailyLimit}/day).`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
            monthlyLimit,
          };
        }
        if (monthlyUsed >= monthlyLimit) {
          return {
            allowed: false,
            reason: `Monthly challenge limit reached (${monthlyLimit}/month).`,
            dailyUsed,
            dailyLimit,
            monthlyUsed,
            monthlyLimit,
          };
        }
        tx.set(ref, {
          subjectKey,
          dailyDate,
          dailyCount: dailyUsed + 1,
          monthlyDate,
          monthlyCount: monthlyUsed + 1,
          totalTokens: prev?.totalTokens ?? 0,
          updatedAt: new Date().toISOString(),
        });
        return {
          allowed: true,
          dailyUsed: dailyUsed + 1,
          dailyLimit,
          monthlyUsed: monthlyUsed + 1,
          monthlyLimit,
        };
      });
    },
    async refundGenerationQuota(subjectKey) {
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const { dailyDate, monthlyDate } = getDateKeys();
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const prev = snap.data() as Partial<UsageQuotaRecord>;
        tx.set(
          ref,
          {
            dailyCount: prev.dailyDate === dailyDate ? Math.max(0, (prev.dailyCount ?? 0) - 1) : 0,
            monthlyCount: prev.monthlyDate === monthlyDate ? Math.max(0, (prev.monthlyCount ?? 0) - 1) : 0,
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      });
    },
    async recordTokenUsage(subjectKey, tokens) {
      if (!Number.isFinite(tokens) || tokens <= 0) return;
      const docId = crypto.createHash('sha256').update(subjectKey).digest('hex');
      const ref = db.collection('usageQuotas').doc(docId);
      await db.runTransaction(async (tx) => {
        const { dailyDate, monthlyDate } = getDateKeys();
        const snap = await tx.get(ref);
        const prev = snap.data() as Partial<UsageQuotaRecord> | undefined;
        tx.set(
          ref,
          {
            subjectKey,
            dailyDate: prev?.dailyDate ?? dailyDate,
            dailyCount: prev?.dailyCount ?? 0,
            monthlyDate: prev?.monthlyDate ?? monthlyDate,
            monthlyCount: prev?.monthlyCount ?? 0,
            totalTokens: (prev?.totalTokens ?? 0) + Math.round(tokens),
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );
      });
    },
    async getEntitlement(uid) {
      const snap = await db.collection('entitlements').doc(uid).get();
      return snap.exists ? (snap.data() as SubscriptionEntitlementRecord) : null;
    },
    async createDynamicSession(session) {
      const ref = db.collection('dynamicSessions').doc(session.sessionId);
      await ref.set({
        ...session,
        expiresAtTimestamp: new Date(session.expiresAt),
      });
    },
    async getRecentSessionTitles(limit = 6) {
      const snap = await db
        .collection('dynamicSessions')
        .orderBy('createdAt', 'desc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => String(d.data().title || '')).filter(Boolean);
    },
    async revealDynamicHint(sessionId, ownerType, ownerId) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as DynamicChallengeSession;
        if (session.expiresAt <= Date.now()) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
          return { status: 'forbidden' };
        }
        if (session.status === 'completed' || session.status === 'grading') {
          return {
            status: 'locked',
            hintsRevealed: session.hintsRevealed,
            revealedHints: session.hints.slice(0, session.hintsRevealed),
            hintPenalty: session.hintsRevealed * 75,
          };
        }
        if (session.hintsRevealed >= 3) {
          return {
            status: 'all_revealed',
            hintsRevealed: 3,
            revealedHints: [...session.hints],
            hintPenalty: 225,
          };
        }
        const nextHints = session.hintsRevealed + 1;
        tx.update(ref, { hintsRevealed: nextHints });
        return {
          status: 'ok',
          hintsRevealed: nextHints,
          revealedHints: session.hints.slice(0, nextHints),
          hintPenalty: nextHints * 75,
        };
      });
    },
    async beginSessionGrading(sessionId, ownerType, ownerId, maxRetries) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return { status: 'not_found' };
        const session = snap.data() as DynamicChallengeSession;
        if (session.expiresAt <= Date.now()) {
          tx.delete(ref);
          return { status: 'expired' };
        }
        if (session.ownerType !== ownerType || session.ownerId !== ownerId) {
          return { status: 'forbidden' };
        }
        if (session.status === 'completed' && session.cachedEvaluation) {
          return {
            status: 'already_completed',
            cachedEvaluation: {
              ...session.cachedEvaluation,
              pointsAwarded: 0,
              alreadySubmitted: true,
            },
          };
        }
        if (session.status === 'grading') {
          return { status: 'in_progress' };
        }
        if (session.status === 'failed' && session.retryCount >= maxRetries) {
          return { status: 'retry_exhausted' };
        }
        tx.update(ref, { status: 'grading', gradingStartedAt: Date.now() });
        return { status: 'acquired', session: { ...session, status: 'grading' } };
      });
    },
    async completeSessionGrading(sessionId, evaluation) {
      await db.collection('dynamicSessions').doc(sessionId).update({
        status: 'completed',
        gradingStartedAt: null,
        cachedEvaluation: evaluation,
      });
    },
    async failSessionGrading(sessionId) {
      const ref = db.collection('dynamicSessions').doc(sessionId);
      await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) return;
        const session = snap.data() as DynamicChallengeSession;
        tx.update(ref, {
          status: 'failed',
          gradingStartedAt: null,
          retryCount: (session.retryCount ?? 0) + 1,
        });
      });
    },
    async getUserProgress(uid) {
      const snap = await db.collection('userCampaignProgress').doc(uid).get();
      return snap.exists ? (snap.data() as UserServerProgress) : null;
    },
    async recordCampaignCompletion(params) {
      const userRef = db.collection('userCampaignProgress').doc(params.uid);
      const lbRef = db.collection('leaderboard').doc(params.uid);
      const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid: params.uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        if (params.callsign && isValidCallsign(params.callsign)) {
          profile.callsign = params.callsign.trim();
        }
        const roomScore = calculateCampaignRoomScore({
          roomId: params.roomId,
          elapsedSeconds: params.elapsedSeconds,
          hintsUsed: params.hintsUsed,
          mistakes: params.mistakes,
        });
        const safeElapsed = Math.min(86_400, Math.max(1, Math.round(params.elapsedSeconds)));
        const safeHints = Math.min(3, Math.max(0, Math.round(params.hintsUsed)));
        const prev = profile.completedRooms[params.roomId];
        profile.completedRooms[params.roomId] = {
          roomId: params.roomId,
          bestScore: prev ? Math.max(prev.bestScore, roomScore) : roomScore,
          bestTimeSeconds: prev ? Math.min(prev.bestTimeSeconds, safeElapsed) : safeElapsed,
          hintsUsed: prev ? Math.min(prev.hintsUsed, safeHints) : safeHints,
          attempts: (prev?.attempts ?? 0) + 1,
          completedAt: new Date().toISOString(),
        };
        const prevAch = new Set(profile.unlockedAchievements);
        const nextAch = computeServerAchievements(profile.completedRooms, profile.readIntelIds, {
          roomId: params.roomId,
          elapsedSeconds: safeElapsed,
          hintsUsed: safeHints,
          mistakes: params.mistakes,
        });
        for (const a of prevAch) {
          if (!nextAch.includes(a)) nextAch.push(a);
        }
        profile.unlockedAchievements = nextAch;
        profile.updatedAt = new Date().toISOString();
        tx.set(userRef, profile);
        if (isValidCallsign(profile.callsign)) {
          tx.set(lbRef, { ...summarizeProgressForLeaderboard(profile), verified: true });
        }
        return {
          progress: profile,
          roomScore,
          newlyUnlocked: nextAch.filter((a) => !prevAch.has(a)),
        };
      });
      const entries = await firestoreStore.getLeaderboard(100);
      const idx = entries.findIndex((e) => e.uid === params.uid);
      return { ...result, leaderboardRank: idx >= 0 ? idx + 1 : null };
    },
    async markIntelRead(uid, intelId) {
      const ref = db.collection('userCampaignProgress').doc(uid);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
          profile.readIntelIds = [...profile.readIntelIds, intelId];
          profile.unlockedAchievements = Array.from(
            new Set([
              ...profile.unlockedAchievements,
              ...computeServerAchievements(profile.completedRooms, profile.readIntelIds),
            ])
          );
          profile.updatedAt = new Date().toISOString();
          tx.set(ref, profile);
        }
        return profile;
      });
    },
    async migrateLocalProgress(params) {
      const userRef = db.collection('userCampaignProgress').doc(params.uid);
      const lbRef = db.collection('leaderboard').doc(params.uid);
      return db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        const profile: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid: params.uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        if (profile.migratedLocalAt) {
          return {
            progress: profile,
            importedRoomsCount: 0,
            skippedRoomsCount: Object.keys(params.completedRooms).length,
            alreadyMigrated: true,
          };
        }
        if (!profile.callsign && params.callsign && isValidCallsign(params.callsign)) {
          profile.callsign = params.callsign.trim();
        }
        let importedRoomsCount = 0;
        let skippedRoomsCount = 0;
        for (const [rawId, item] of Object.entries(params.completedRooms)) {
          const roomId = Number(rawId);
          if (!CAMPAIGN_ROOM_SPECS[roomId] || !item || typeof item !== 'object' || profile.completedRooms[roomId]) {
            skippedRoomsCount += 1;
            continue;
          }
          const elapsed = Number(item.elapsedSeconds);
          const hints = Number(item.hintsUsed ?? 0);
          const mistakes = Number(item.mistakes ?? 0);
          if (!Number.isFinite(elapsed) || elapsed < 5 || elapsed > 86_400) {
            skippedRoomsCount += 1;
            continue;
          }
          const safeHints = Number.isFinite(hints) ? Math.min(3, Math.max(0, Math.round(hints))) : 0;
          const safeMistakes = Number.isFinite(mistakes) ? Math.min(50, Math.max(0, Math.round(mistakes))) : 0;
          profile.completedRooms[roomId] = {
            roomId,
            bestScore: calculateCampaignRoomScore({
              roomId,
              elapsedSeconds: elapsed,
              hintsUsed: safeHints,
              mistakes: safeMistakes,
            }),
            bestTimeSeconds: Math.round(elapsed),
            hintsUsed: safeHints,
            attempts: 1,
            completedAt: new Date().toISOString(),
          };
          importedRoomsCount += 1;
        }
        for (const intelId of params.readIntelIds) {
          if (VALID_INTEL_IDS.has(intelId) && !profile.readIntelIds.includes(intelId)) {
            profile.readIntelIds.push(intelId);
          }
        }
        profile.unlockedAchievements = computeServerAchievements(profile.completedRooms, profile.readIntelIds);
        profile.migratedLocalAt = new Date().toISOString();
        profile.updatedAt = new Date().toISOString();
        tx.set(userRef, profile);
        if (isValidCallsign(profile.callsign) && Object.keys(profile.completedRooms).length > 0) {
          tx.set(lbRef, { ...summarizeProgressForLeaderboard(profile), verified: true });
        }
        return { progress: profile, importedRoomsCount, skippedRoomsCount, alreadyMigrated: false };
      });
    },
    async updateCallsignAndPublish(uid, callsign) {
      const userRef = db.collection('userCampaignProgress').doc(uid);
      const lbRef = db.collection('leaderboard').doc(uid);
      const profile = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        const current: UserServerProgress = snap.exists
          ? (snap.data() as UserServerProgress)
          : {
              uid,
              callsign: '',
              completedRooms: {},
              unlockedAchievements: [],
              readIntelIds: [],
              migratedLocalAt: null,
              updatedAt: new Date().toISOString(),
            };
        current.callsign = callsign.trim();
        current.updatedAt = new Date().toISOString();
        tx.set(userRef, current);
        tx.set(lbRef, { ...summarizeProgressForLeaderboard(current), verified: true });
        return current;
      });
      const entries = await firestoreStore.getLeaderboard(100);
      const idx = entries.findIndex((e) => e.uid === uid);
      return { entries, rank: idx >= 0 ? idx + 1 : null, progress: profile };
    },
    async getLeaderboard(limit = 100) {
      const snap = await db
        .collection('leaderboard')
        .orderBy('roomsCleared', 'desc')
        .orderBy('score', 'desc')
        .orderBy('totalTimeSeconds', 'asc')
        .limit(limit)
        .get();
      return snap.docs.map((d) => d.data() as VerifiedLeaderboardEntry);
    },
    async flush() {
      await fallback.flush();
    },
  };

  return firestoreStore;
}
