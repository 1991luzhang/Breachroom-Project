import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  type Timestamp,
} from 'firebase/firestore';
import { fetchJsonWithTimeout } from './fetchWithTimeout';
import { db, isFirestorePermissionError } from './firebase';

export type ActivityMode = 'campaign' | 'academy' | 'dynamic' | 'tutor';

export interface AdminUserSummary {
  uid: string;
  callsign: string;
  displayName: string | null;
  email: string | null;
  createdAtMs: number | null;
  updatedAtMs: number | null;
  lastActivityAtMs: number | null;
  campaignRoomsCleared: number;
  campaignScore: number | null;
  campaignRank: number | null;
  academyCompleted: number;
  academyInProgress: number;
  dynamicCompleted: number;
  dynamicUnfinished: number;
  tutorThreadsCount: number;
  tutorMessagesCount: number;
}

export interface AdminActivityEvent {
  id: string;
  uid: string;
  userLabel: string;
  userEmail: string | null;
  mode: ActivityMode;
  title: string;
  status: string;
  detail: string;
  scoreLabel: string | null;
  timestampMs: number;
}

export interface AdminCampaignRoomRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  outcome: string;
  forfeited: boolean;
  completedAtMs: number | null;
}

export interface AdminAcademyRecord {
  challengeId: string;
  topicSlug: string;
  status: string;
  completed: boolean;
  solutionViewed: boolean;
  attemptsCount: number;
  bestScorePercent: number;
  lastPlayedAtMs: number | null;
}

export interface AdminDynamicRecord {
  challengeId: string;
  title: string;
  domain: string;
  difficulty: string;
  status: string;
  solved: boolean;
  gaveUp: boolean;
  bestScore: number;
  bestScorePercent: number | null;
  attemptsCount: number;
  replayCount: number;
  lastPlayedAtMs: number | null;
}

export interface AdminTutorThreadRecord {
  threadId: string;
  challengeType: string;
  challengeTitle: string;
  domain: string;
  messageCount: number;
  lastMode: string;
  updatedAtMs: number | null;
}

export interface AdminOperationalMetrics {
  ok: boolean;
  databaseMode: string;
  uptimeSeconds: number;
  dailyAiRequests: number;
  dailyAiRequestsLimit: number;
  monthlyAiRequests: number;
  monthlyAiRequestsLimit: number;
  dailyAiTokens: number;
  dailyAiTokensLimit: number;
  monthlyAiTokens: number;
  monthlyAiTokensLimit: number;
  httpErrors: number;
  geminiErrors: number;
  unhealthyModels: number;
}

export interface AdminUserDetail {
  uid: string;
  email: string | null;
  displayName: string | null;
  callsign: string | null;
  readIntelCount: number;
  achievements: string[];
  rooms: AdminCampaignRoomRecord[];
  academy: AdminAcademyRecord[];
  dynamic: AdminDynamicRecord[];
  tutorThreads: AdminTutorThreadRecord[];
}

export interface AdminOverviewMetrics {
  totalUsers: number;
  activeLast7Days: number;
  campaignCompletions: number;
  academyAttempts: number;
  academyCompletions: number;
  dynamicChallenges: number;
  dynamicCompletions: number;
  tutorThreads: number;
  tutorMessages: number;
}

export interface AdminActivitySnapshot {
  loadedAtMs: number;
  sourceMode: 'collection_group' | 'per_user_fallback';
  users: AdminUserSummary[];
  events: AdminActivityEvent[];
  metrics: AdminOverviewMetrics;
  warnings: string[];
}

const MAX_USERS = 100;
const MAX_LEADERBOARD = 100;
const MAX_ACTIVITY_DOCS = 100;
const MAX_FALLBACK_USERS = 25;
const MAX_PROFILE_ENRICH_USERS = 30;
const MAX_USER_DETAIL_DOCS = 50;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export function toMillis(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === 'object') {
    const maybeTs = value as Partial<Timestamp> & { seconds?: number; nanoseconds?: number };
    if (typeof maybeTs.toMillis === 'function') {
      try {
        const ms = maybeTs.toMillis();
        return Number.isFinite(ms) ? ms : null;
      } catch {
        return null;
      }
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000 + Math.floor((maybeTs.nanoseconds ?? 0) / 1e6);
    }
  }
  return null;
}

export function formatActivityTimestamp(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  try {
    return new Date(ms).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function formatRelativeTime(ms: number | null, nowMs: number = Date.now()): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86_400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604_800) return `${Math.floor(diffSec / 86_400)}d ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isMissingIndexError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
  const message = err instanceof Error ? err.message : '';
  return code === 'failed-precondition' || /requires an index/i.test(message);
}

function resolveUserLabel(user: {
  displayName?: string | null;
  callsign?: string | null;
  email?: string | null;
  uid: string;
}): string {
  const display = user.displayName?.trim();
  if (display) return display;
  const callsign = user.callsign?.trim();
  if (callsign) return callsign;
  const email = user.email?.trim();
  if (email) return email;
  return user.uid.slice(0, 8);
}

function extractUidFromDocPath(path: string, dataUid: unknown): string {
  if (typeof dataUid === 'string' && dataUid.trim()) return dataUid.trim();
  const match = path.match(/^users\/([^/]+)\//);
  return match?.[1] ?? '';
}

function humanizeSlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

export function computeAdminOverviewMetrics(
  users: AdminUserSummary[],
  roomsCount: number,
  academyRecords: { attemptsCount: number; completed: boolean }[],
  dynamicRecords: { status: string }[],
  tutorRecords: { messageCount: number }[],
  nowMs: number = Date.now()
): AdminOverviewMetrics {
  const cutoff = nowMs - SEVEN_DAYS_MS;
  let activeLast7Days = 0;
  for (const user of users) {
    const latest = Math.max(user.lastActivityAtMs ?? 0, user.updatedAtMs ?? 0, user.createdAtMs ?? 0);
    if (latest >= cutoff) {
      activeLast7Days += 1;
    }
  }
  const academyAttempts = academyRecords.reduce((sum, r) => sum + Math.max(0, r.attemptsCount), 0);
  const academyCompletions = academyRecords.filter((r) => r.completed).length;
  const dynamicCompletions = dynamicRecords.filter((r) => r.status === 'completed').length;
  const tutorMessages = tutorRecords.reduce((sum, r) => sum + Math.max(0, r.messageCount), 0);

  return {
    totalUsers: users.length,
    activeLast7Days,
    campaignCompletions: roomsCount,
    academyAttempts,
    academyCompletions,
    dynamicChallenges: dynamicRecords.length,
    dynamicCompletions,
    tutorThreads: tutorRecords.length,
    tutorMessages,
  };
}

export function buildAdminActivitySnapshot(params: {
  nowMs?: number;
  sourceMode: 'collection_group' | 'per_user_fallback';
  rawUsers: Array<{
    uid: string;
    callsign: string;
    displayName: string | null;
    email: string | null;
    createdAtMs: number | null;
    updatedAtMs: number | null;
  }>;
  leaderboardByUid: Map<string, { rank: number; score: number; roomsCleared: number }>;
  rawRooms: Array<AdminCampaignRoomRecord & { uid: string }>;
  rawAcademy: Array<AdminAcademyRecord & { uid: string }>;
  rawDynamic: Array<AdminDynamicRecord & { uid: string }>;
  rawTutor: Array<AdminTutorThreadRecord & { uid: string }>;
  warnings: string[];
}): AdminActivitySnapshot {
  const nowMs = params.nowMs ?? Date.now();
  const userMap = new Map<string, AdminUserSummary>();

  for (const u of params.rawUsers) {
    const lb = params.leaderboardByUid.get(u.uid);
    userMap.set(u.uid, {
      uid: u.uid,
      callsign: u.callsign,
      displayName: u.displayName,
      email: u.email,
      createdAtMs: u.createdAtMs,
      updatedAtMs: u.updatedAtMs,
      lastActivityAtMs: u.updatedAtMs ?? u.createdAtMs,
      campaignRoomsCleared: lb?.roomsCleared ?? 0,
      campaignScore: lb?.score ?? null,
      campaignRank: lb?.rank ?? null,
      academyCompleted: 0,
      academyInProgress: 0,
      dynamicCompleted: 0,
      dynamicUnfinished: 0,
      tutorThreadsCount: 0,
      tutorMessagesCount: 0,
    });
  }

  const ensureUser = (uid: string): AdminUserSummary => {
    let summary = userMap.get(uid);
    if (!summary) {
      const lb = params.leaderboardByUid.get(uid);
      summary = {
        uid,
        callsign: '',
        displayName: null,
        email: null,
        createdAtMs: null,
        updatedAtMs: null,
        lastActivityAtMs: null,
        campaignRoomsCleared: lb?.roomsCleared ?? 0,
        campaignScore: lb?.score ?? null,
        campaignRank: lb?.rank ?? null,
        academyCompleted: 0,
        academyInProgress: 0,
        dynamicCompleted: 0,
        dynamicUnfinished: 0,
        tutorThreadsCount: 0,
        tutorMessagesCount: 0,
      };
      userMap.set(uid, summary);
    }
    return summary;
  };

  const bumpActivity = (summary: AdminUserSummary, ts: number | null) => {
    if (ts && (!summary.lastActivityAtMs || ts > summary.lastActivityAtMs)) {
      summary.lastActivityAtMs = ts;
    }
  };

  const events: AdminActivityEvent[] = [];
  const roomCountByUid = new Map<string, number>();

  for (const r of params.rawRooms) {
    if (!r.uid) continue;
    const summary = ensureUser(r.uid);
    if (r.outcome !== 'unsuccessful') {
      roomCountByUid.set(r.uid, (roomCountByUid.get(r.uid) ?? 0) + 1);
    }
    bumpActivity(summary, r.completedAtMs);
    events.push({
      id: `campaign:${r.uid}:${r.roomId}`,
      uid: r.uid,
      userLabel: resolveUserLabel(summary),
      userEmail: summary.email,
      mode: 'campaign',
      title: `Campaign Room ${r.roomId}`,
      status: r.forfeited
        ? 'View Solution'
        : r.outcome === 'unsuccessful'
        ? 'Unsuccessful'
        : 'Solved',
      detail: `${r.attempts} ${r.attempts === 1 ? 'attempt' : 'attempts'} · ${r.hintsUsed} ${
        r.hintsUsed === 1 ? 'hint' : 'hints'
      }`,
      scoreLabel: `${r.bestScore} pts`,
      timestampMs: r.completedAtMs ?? summary.updatedAtMs ?? 0,
    });
  }

  for (const [uid, count] of roomCountByUid.entries()) {
    const summary = ensureUser(uid);
    summary.campaignRoomsCleared = Math.max(summary.campaignRoomsCleared, count);
  }

  for (const a of params.rawAcademy) {
    if (!a.uid) continue;
    const summary = ensureUser(a.uid);
    if (a.completed) {
      summary.academyCompleted += 1;
    } else if (a.status === 'in_progress') {
      summary.academyInProgress += 1;
    }
    bumpActivity(summary, a.lastPlayedAtMs);
    events.push({
      id: `academy:${a.uid}:${a.challengeId}`,
      uid: a.uid,
      userLabel: resolveUserLabel(summary),
      userEmail: summary.email,
      mode: 'academy',
      title: humanizeSlug(a.challengeId),
      status: a.completed
        ? a.solutionViewed
          ? 'Completed (solution)'
          : 'Completed'
        : a.status === 'in_progress'
        ? 'In progress'
        : 'Not started',
      detail: `${humanizeSlug(a.topicSlug)} · ${a.attemptsCount} ${
        a.attemptsCount === 1 ? 'attempt' : 'attempts'
      }`,
      scoreLabel: a.bestScorePercent > 0 ? `${a.bestScorePercent}%` : null,
      timestampMs: a.lastPlayedAtMs ?? summary.updatedAtMs ?? 0,
    });
  }

  for (const d of params.rawDynamic) {
    if (!d.uid) continue;
    const summary = ensureUser(d.uid);
    if (d.status === 'completed') {
      summary.dynamicCompleted += 1;
    } else {
      summary.dynamicUnfinished += 1;
    }
    bumpActivity(summary, d.lastPlayedAtMs);
    events.push({
      id: `dynamic:${d.uid}:${d.challengeId}`,
      uid: d.uid,
      userLabel: resolveUserLabel(summary),
      userEmail: summary.email,
      mode: 'dynamic',
      title: d.title || d.challengeId,
      status:
        d.status === 'completed'
          ? d.gaveUp
            ? 'View Solution'
            : d.solved
            ? 'Solved'
            : 'Completed'
          : 'In progress',
      detail: `${d.difficulty} · ${d.domain} · ${d.attemptsCount} ${
        d.attemptsCount === 1 ? 'attempt' : 'attempts'
      }`,
      scoreLabel:
        d.bestScorePercent !== null && d.bestScorePercent > 0
          ? `${d.bestScorePercent}%`
          : d.bestScore > 0
          ? `${d.bestScore} pts`
          : null,
      timestampMs: d.lastPlayedAtMs ?? summary.updatedAtMs ?? 0,
    });
  }

  for (const t of params.rawTutor) {
    if (!t.uid) continue;
    const summary = ensureUser(t.uid);
    summary.tutorThreadsCount += 1;
    summary.tutorMessagesCount += t.messageCount;
    bumpActivity(summary, t.updatedAtMs);
    events.push({
      id: `tutor:${t.uid}:${t.threadId}`,
      uid: t.uid,
      userLabel: resolveUserLabel(summary),
      userEmail: summary.email,
      mode: 'tutor',
      title: t.challengeTitle || 'AI Tutor Thread',
      status: t.lastMode === 'post_completion' ? 'Review Q&A' : 'Active Q&A',
      detail: `${humanizeSlug(t.challengeType)} · ${t.messageCount} ${
        t.messageCount === 1 ? 'message' : 'messages'
      }`,
      scoreLabel: null,
      timestampMs: t.updatedAtMs ?? summary.updatedAtMs ?? 0,
    });
  }

  const users = Array.from(userMap.values()).sort((a, b) => {
    const ta = a.lastActivityAtMs ?? a.updatedAtMs ?? a.createdAtMs ?? 0;
    const tb = b.lastActivityAtMs ?? b.updatedAtMs ?? b.createdAtMs ?? 0;
    return tb - ta;
  });

  events.sort((a, b) => b.timestampMs - a.timestampMs);

  const metrics = computeAdminOverviewMetrics(
    users,
    params.rawRooms.length,
    params.rawAcademy,
    params.rawDynamic,
    params.rawTutor,
    nowMs
  );

  return {
    loadedAtMs: nowMs,
    sourceMode: params.sourceMode,
    users,
    events: events.slice(0, 150),
    metrics,
    warnings: params.warnings,
  };
}

function parseRoomDoc(docId: string, path: string, data: Record<string, unknown>) {
  return {
    uid: extractUidFromDocPath(path, data.uid),
    roomId: asNumber(data.roomId, Number(docId) || 0),
    bestScore: asNumber(data.bestScore, 0),
    bestTimeSeconds: asNumber(data.bestTimeSeconds, 0),
    hintsUsed: asNumber(data.hintsUsed, 0),
    attempts: asNumber(data.attempts, 0),
    outcome: asString(data.outcome, 'solved'),
    forfeited: Boolean(data.forfeited),
    completedAtMs: toMillis(data.completedAt),
  };
}

function parseActivitySummaryDoc(docId: string, path: string, data: Record<string, unknown>): {
  mode: 'academy' | 'dynamic';
  academy?: AdminAcademyRecord & { uid: string };
  dynamic?: AdminDynamicRecord & { uid: string };
} | null {
  const uid = extractUidFromDocPath(path, data.uid);
  const mode = data.mode === 'academy' ? 'academy' : data.mode === 'dynamic' ? 'dynamic' : null;
  if (!uid || !mode) return null;
  const itemId = asString(data.itemId, docId.replace(/^(academy|dynamic)_/, ''));
  const lastPlayedAtMs = toMillis(data.lastPlayedAt) ?? toMillis(data.updatedAt);

  if (mode === 'academy') {
    return {
      mode: 'academy',
      academy: {
        uid,
        challengeId: itemId,
        topicSlug: asString(data.topicOrDomain, ''),
        status: asString(data.status, 'not_started'),
        completed: Boolean(data.completed),
        solutionViewed: Boolean(data.solutionViewed),
        attemptsCount: asNumber(data.attemptsCount, 0),
        bestScorePercent: asNumber(data.bestScorePercent, 0),
        lastPlayedAtMs,
      },
    };
  }

  return {
    mode: 'dynamic',
    dynamic: {
      uid,
      challengeId: itemId,
      title: asString(data.title, itemId),
      domain: asString(data.topicOrDomain, 'General'),
      difficulty: asString(data.difficulty, 'Medium'),
      status: asString(data.status, 'unfinished'),
      solved: Boolean(data.solved),
      gaveUp: Boolean(data.gaveUp),
      bestScore: asNumber(data.bestScore, 0),
      bestScorePercent:
        typeof data.bestScorePercent === 'number' && Number.isFinite(data.bestScorePercent)
          ? data.bestScorePercent
          : null,
      attemptsCount: asNumber(data.attemptsCount, 0),
      replayCount: asNumber(data.replayCount, 0),
      lastPlayedAtMs,
    },
  };
}

function parseTutorThreadDoc(docId: string, path: string, data: Record<string, unknown>) {
  return {
    uid: extractUidFromDocPath(path, data.uid),
    threadId: docId,
    challengeType: asString(data.challengeType, 'dynamic'),
    challengeTitle: asString(data.challengeTitle, 'AI Tutor Thread'),
    domain: asString(data.domain, ''),
    messageCount: asNumber(data.messageCount, 0),
    lastMode: asString(data.lastMode, 'active_learning'),
    updatedAtMs: toMillis(data.updatedAt) ?? toMillis(data.createdAt),
  };
}

async function fetchPrivateInfoMap(uids: string[]): Promise<Map<string, { email: string | null; displayName: string | null }>> {
  const result = new Map<string, { email: string | null; displayName: string | null }>();
  const slice = uids.slice(0, MAX_PROFILE_ENRICH_USERS);
  const settled = await Promise.allSettled(
    slice.map((uid) => getDoc(doc(db, 'users', uid, 'private', 'info')))
  );
  settled.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled' && outcome.value.exists()) {
      const data = outcome.value.data() as Record<string, unknown>;
      result.set(slice[index], {
        email: typeof data.email === 'string' ? data.email : null,
        displayName: typeof data.displayName === 'string' ? data.displayName : null,
      });
    }
  });
  return result;
}

export async function fetchAdminActivitySnapshot(): Promise<AdminActivitySnapshot> {
  const warnings: string[] = [];

  // 1. Fetch public user profiles & verified leaderboard in parallel
  const [usersSnap, leaderboardSnap] = await Promise.all([
    getDocs(query(collection(db, 'users'), limit(MAX_USERS))),
    getDocs(query(collection(db, 'leaderboard'), limit(MAX_LEADERBOARD))).catch((err) => {
      warnings.push(
        isFirestorePermissionError(err)
          ? 'Could not read leaderboard entries (permission denied).'
          : 'Could not read leaderboard entries.'
      );
      return null;
    }),
  ]);

  const rawUsersBase = usersSnap.docs.map((d) => {
    const data = d.data() as Record<string, unknown>;
    return {
      uid: d.id,
      callsign: asString(data.callsign, ''),
      createdAtMs: toMillis(data.createdAt),
      updatedAtMs: toMillis(data.updatedAt),
    };
  });

  rawUsersBase.sort((a, b) => {
    const ta = a.updatedAtMs ?? a.createdAtMs ?? 0;
    const tb = b.updatedAtMs ?? b.createdAtMs ?? 0;
    return tb - ta;
  });

  // 2. Enrich top profiles with private/info (email + displayName)
  const privateMap = await fetchPrivateInfoMap(rawUsersBase.map((u) => u.uid));
  const rawUsers = rawUsersBase.map((u) => ({
    ...u,
    displayName: privateMap.get(u.uid)?.displayName ?? null,
    email: privateMap.get(u.uid)?.email ?? null,
  }));

  const leaderboardByUid = new Map<string, { rank: number; score: number; roomsCleared: number }>();
  if (leaderboardSnap) {
    const lbRows = leaderboardSnap.docs
      .map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          uid: d.id,
          roomsCleared: asNumber(data.roomsCleared, 0),
          score: asNumber(data.score, 0),
          hintsUsed: asNumber(data.hintsUsed, 0),
        };
      })
      .sort((a, b) => {
        if (b.roomsCleared !== a.roomsCleared) return b.roomsCleared - a.roomsCleared;
        if (b.score !== a.score) return b.score - a.score;
        return a.hintsUsed - b.hintsUsed;
      });
    lbRows.forEach((row, index) => {
      leaderboardByUid.set(row.uid, {
        rank: index + 1,
        score: row.score,
        roomsCleared: row.roomsCleared,
      });
    });
  }

  // 3. Query only sanitized metadata collections (rooms, activitySummaries, tutorThreads metadata).
  // Private notes, answer drafts, and AI Assistant message transcripts are never queried by admins.
  let sourceMode: 'collection_group' | 'per_user_fallback' = 'collection_group';
  let rawRooms: Array<AdminCampaignRoomRecord & { uid: string }> = [];
  let rawAcademy: Array<AdminAcademyRecord & { uid: string }> = [];
  let rawDynamic: Array<AdminDynamicRecord & { uid: string }> = [];
  let rawTutor: Array<AdminTutorThreadRecord & { uid: string }> = [];

  try {
    const [roomsSnap, summariesSnap, tutorSnap] = await Promise.all([
      getDocs(query(collectionGroup(db, 'rooms'), limit(MAX_ACTIVITY_DOCS))),
      getDocs(query(collectionGroup(db, 'activitySummaries'), limit(MAX_ACTIVITY_DOCS * 2))),
      getDocs(query(collectionGroup(db, 'tutorThreads'), limit(MAX_ACTIVITY_DOCS))),
    ]);

    rawRooms = roomsSnap.docs.map((d) =>
      parseRoomDoc(d.id, d.ref.path, d.data() as Record<string, unknown>)
    );
    for (const d of summariesSnap.docs) {
      const parsed = parseActivitySummaryDoc(d.id, d.ref.path, d.data() as Record<string, unknown>);
      if (parsed?.academy) rawAcademy.push(parsed.academy);
      if (parsed?.dynamic) rawDynamic.push(parsed.dynamic);
    }
    rawTutor = tutorSnap.docs.map((d) =>
      parseTutorThreadDoc(d.id, d.ref.path, d.data() as Record<string, unknown>)
    );
  } catch (err) {
    if (!isMissingIndexError(err) && !isFirestorePermissionError(err)) {
      throw err;
    }
    sourceMode = 'per_user_fallback';
    warnings.push(
      isMissingIndexError(err)
        ? 'Showing activity for the 25 most recently active users (collection-group index unavailable).'
        : 'Showing per-user activity fallback because cross-user activity listing was restricted.'
    );
    const targetUids = rawUsers.slice(0, MAX_FALLBACK_USERS).map((u) => u.uid);
    const perUserSettled = await Promise.allSettled(
      targetUids.map(async (uid) => {
        const [rSnap, sSnap, tSnap] = await Promise.all([
          getDocs(query(collection(db, 'users', uid, 'rooms'), limit(25))),
          getDocs(query(collection(db, 'users', uid, 'activitySummaries'), limit(50))),
          getDocs(query(collection(db, 'users', uid, 'tutorThreads'), limit(25))),
        ]);
        const academy: Array<AdminAcademyRecord & { uid: string }> = [];
        const dynamic: Array<AdminDynamicRecord & { uid: string }> = [];
        for (const d of sSnap.docs) {
          const parsed = parseActivitySummaryDoc(
            d.id,
            d.ref.path,
            d.data() as Record<string, unknown>
          );
          if (parsed?.academy) academy.push(parsed.academy);
          if (parsed?.dynamic) dynamic.push(parsed.dynamic);
        }
        return {
          rooms: rSnap.docs.map((d) =>
            parseRoomDoc(d.id, d.ref.path, d.data() as Record<string, unknown>)
          ),
          academy,
          dynamic,
          tutor: tSnap.docs.map((d) =>
            parseTutorThreadDoc(d.id, d.ref.path, d.data() as Record<string, unknown>)
          ),
        };
      })
    );
    for (const entry of perUserSettled) {
      if (entry.status === 'fulfilled') {
        rawRooms.push(...entry.value.rooms);
        rawAcademy.push(...entry.value.academy);
        rawDynamic.push(...entry.value.dynamic);
        rawTutor.push(...entry.value.tutor);
      }
    }
  }

  return buildAdminActivitySnapshot({
    sourceMode,
    rawUsers,
    leaderboardByUid,
    rawRooms,
    rawAcademy,
    rawDynamic,
    rawTutor,
    warnings,
  });
}

export async function fetchAdminUserDetail(uid: string): Promise<AdminUserDetail> {
  const [userDoc, infoDoc, progressDoc, roomsSnap, summariesSnap, tutorSnap] = await Promise.all([
    getDoc(doc(db, 'users', uid)).catch(() => null),
    getDoc(doc(db, 'users', uid, 'private', 'info')).catch(() => null),
    getDoc(doc(db, 'users', uid, 'progress', 'campaign')).catch(() => null),
    getDocs(query(collection(db, 'users', uid, 'rooms'), limit(MAX_USER_DETAIL_DOCS))),
    getDocs(query(collection(db, 'users', uid, 'activitySummaries'), limit(MAX_USER_DETAIL_DOCS * 2))),
    getDocs(query(collection(db, 'users', uid, 'tutorThreads'), limit(MAX_USER_DETAIL_DOCS))),
  ]);

  const userData = (userDoc?.exists() ? userDoc.data() : {}) as Record<string, unknown>;
  const infoData = (infoDoc?.exists() ? infoDoc.data() : {}) as Record<string, unknown>;
  const progressData = (progressDoc?.exists() ? progressDoc.data() : {}) as Record<string, unknown>;

  const readIntelIds = Array.isArray(progressData.readIntelIds) ? progressData.readIntelIds : [];
  const achievements = Array.isArray(progressData.unlockedAchievements)
    ? progressData.unlockedAchievements.filter((v): v is string => typeof v === 'string')
    : [];

  const academy: AdminAcademyRecord[] = [];
  const dynamic: AdminDynamicRecord[] = [];
  for (const d of summariesSnap.docs) {
    const parsed = parseActivitySummaryDoc(d.id, d.ref.path, d.data() as Record<string, unknown>);
    if (parsed?.academy) academy.push(parsed.academy);
    if (parsed?.dynamic) dynamic.push(parsed.dynamic);
  }

  return {
    uid,
    callsign: typeof userData.callsign === 'string' ? userData.callsign : null,
    email: typeof infoData.email === 'string' ? infoData.email : null,
    displayName: typeof infoData.displayName === 'string' ? infoData.displayName : null,
    readIntelCount: readIntelIds.length,
    achievements,
    rooms: roomsSnap.docs
      .map((d) => parseRoomDoc(d.id, d.ref.path, d.data() as Record<string, unknown>))
      .sort((a, b) => a.roomId - b.roomId),
    academy: academy.sort((a, b) => (b.lastPlayedAtMs ?? 0) - (a.lastPlayedAtMs ?? 0)),
    dynamic: dynamic.sort((a, b) => (b.lastPlayedAtMs ?? 0) - (a.lastPlayedAtMs ?? 0)),
    tutorThreads: tutorSnap.docs
      .map((d) => parseTutorThreadDoc(d.id, d.ref.path, d.data() as Record<string, unknown>))
      .sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0)),
  };
}

export async function fetchAdminOperationalMetrics(
  idToken: string
): Promise<AdminOperationalMetrics | null> {
  if (!idToken) return null;
  try {
    const { response, data } = await fetchJsonWithTimeout<Record<string, unknown>>('/api/metrics', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      timeoutMs: 10_000,
    });
    if (!response.ok || !data) return null;

    const aiCost =
      data.aiCostSummary && typeof data.aiCostSummary === 'object'
        ? (data.aiCostSummary as Record<string, unknown>)
        : {};
    const metricsSnap =
      data.metrics && typeof data.metrics === 'object'
        ? (data.metrics as Record<string, unknown>)
        : {};
    const counters =
      metricsSnap.counters && typeof metricsSnap.counters === 'object'
        ? (metricsSnap.counters as Record<string, unknown>)
        : {};
    const modelHealth =
      data.modelHealth && typeof data.modelHealth === 'object'
        ? (data.modelHealth as Record<string, unknown>)
        : {};

    let httpErrors = 0;
    let geminiErrors = 0;
    for (const [key, val] of Object.entries(counters)) {
      const n = asNumber(val, 0);
      if (/5xx|error/i.test(key) && /http/i.test(key)) httpErrors += n;
      if (/gemini/i.test(key) && /error|fail/i.test(key)) geminiErrors += n;
    }

    let unhealthyModels = 0;
    for (const entry of Object.values(modelHealth)) {
      if (entry && typeof entry === 'object' && (entry as { healthy?: unknown }).healthy === false) {
        unhealthyModels += 1;
      }
    }

    return {
      ok: Boolean(data.ok),
      databaseMode: asString(data.databaseMode, 'unknown'),
      uptimeSeconds: asNumber(data.uptimeSeconds, 0),
      dailyAiRequests: asNumber(aiCost.dailyRequestsUsed, 0),
      dailyAiRequestsLimit: asNumber(aiCost.dailyRequestsLimit, 0),
      monthlyAiRequests: asNumber(aiCost.monthlyRequestsUsed, 0),
      monthlyAiRequestsLimit: asNumber(aiCost.monthlyRequestsLimit, 0),
      dailyAiTokens: asNumber(aiCost.dailyTokensUsed, 0),
      dailyAiTokensLimit: asNumber(aiCost.dailyTokensLimit, 0),
      monthlyAiTokens: asNumber(aiCost.monthlyTokensUsed, 0),
      monthlyAiTokensLimit: asNumber(aiCost.monthlyTokensLimit, 0),
      httpErrors,
      geminiErrors,
      unhealthyModels,
    };
  } catch {
    return null;
  }
}
