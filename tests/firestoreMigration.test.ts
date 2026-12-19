import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';
import {
  buildUserSavedEntryId,
  migrateLocalStoreToFirestore,
  normalizeScenarioKey,
  sha256Hex,
  verifyFirestoreAdminPermissions,
} from '../server/migration/localToFirestore';
import { createPersistenceStore, type SavedScenarioRecord } from '../server/store';
import {
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';

type DocMap = Map<string, Record<string, unknown>>;

const fakeDbState = {
  docs: new Map<string, DocMap>(),
  txChain: Promise.resolve(),
  pingGetError: null as (Error & { code?: string }) | null,
  pingSetError: null as (Error & { code?: string }) | null,
  pingGetByDb: null as ((dbId: string) => Error | null) | null,
  requestedDbIds: [] as string[],
  writeCount: 0,
};

function getCollectionMap(name: string): DocMap {
  let map = fakeDbState.docs.get(name);
  if (!map) {
    map = new Map<string, Record<string, unknown>>();
    fakeDbState.docs.set(name, map);
  }
  return map;
}

function deepClone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (Array.isArray(value)) return value.map(deepClone) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepClone(v);
    }
    return out as T;
  }
  return value;
}

function assertNoUndefinedForFirestore(value: unknown, pathLabel = 'data'): void {
  if (value === undefined) {
    throw new Error(
      `Cannot use "undefined" as a Firestore value (found in field "${pathLabel}").`
    );
  }
  if (value === null || typeof value !== 'object') return;
  if (value instanceof Date) return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null && !Array.isArray(value)) return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoUndefinedForFirestore(item, `${pathLabel}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    assertNoUndefinedForFirestore(v, `${pathLabel}.${k}`);
  }
}

function makeFakeFirestore(dbId = '(default)') {
  const buildQueryObj = (
    colMap: DocMap,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    orderField?: string,
    orderDir: 'asc' | 'desc' = 'asc',
    limitCount?: number
  ) => {
    const queryObj = {
      where(field: string, op: string, value: unknown) {
        return buildQueryObj(
          colMap,
          [...filters, { field, op, value }],
          orderField,
          orderDir,
          limitCount
        );
      },
      orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
        return buildQueryObj(colMap, filters, field, dir, limitCount);
      },
      limit(n: number) {
        return buildQueryObj(colMap, filters, orderField, orderDir, n);
      },
      async get() {
        let entries = Array.from(colMap.entries()).filter(([, docData]) =>
          filters.every(({ field, op, value }) => {
            const v = docData[field];
            if (op === '==') return v === value;
            if (op === '<=') return typeof v === 'number' && typeof value === 'number' && v <= value;
            return true;
          })
        );
        if (orderField) {
          entries = entries.sort(([, a], [, b]) => {
            const av = a[orderField];
            const bv = b[orderField];
            const cmp =
              typeof av === 'number' && typeof bv === 'number'
                ? av - bv
                : String(av ?? '').localeCompare(String(bv ?? ''));
            return orderDir === 'desc' ? -cmp : cmp;
          });
        }
        if (typeof limitCount === 'number') {
          entries = entries.slice(0, limitCount);
        }
        const docs = entries.map(([id, docData]) => ({
          id,
          data: () => deepClone(docData),
        }));
        return { empty: docs.length === 0, size: docs.length, docs };
      },
    };
    return queryObj;
  };

  return {
    settings() {
      // no-op for fake DB
    },
    collection(colName: string) {
      const colMap = getCollectionMap(colName);
      return {
        doc(docId: string) {
          return {
            id: docId,
            __colName: colName,
            async get() {
              if (colName === 'systemHealth' && docId === 'ping') {
                const dbErr = fakeDbState.pingGetByDb?.(dbId);
                if (dbErr) throw dbErr;
                if (fakeDbState.pingGetError) throw fakeDbState.pingGetError;
              }
              const data = colMap.get(docId);
              return {
                id: docId,
                exists: data !== undefined,
                data: () => (data ? deepClone(data) : undefined),
              };
            },
            async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
              if (colName === 'systemHealth' && docId === 'ping' && fakeDbState.pingSetError) {
                throw fakeDbState.pingSetError;
              }
              assertNoUndefinedForFirestore(data, `${colName}/${docId}`);
              fakeDbState.writeCount += 1;
              const existing = opts?.merge ? colMap.get(docId) ?? {} : {};
              colMap.set(docId, { ...deepClone(existing), ...deepClone(data) });
            },
            async update(patch: Record<string, unknown>) {
              assertNoUndefinedForFirestore(patch, `${colName}/${docId}`);
              fakeDbState.writeCount += 1;
              const existing = colMap.get(docId) ?? {};
              colMap.set(docId, { ...deepClone(existing), ...deepClone(patch) });
            },
            async delete() {
              fakeDbState.writeCount += 1;
              colMap.delete(docId);
            },
          };
        },
        where(field: string, op: string, value: unknown) {
          return buildQueryObj(colMap).where(field, op, value);
        },
        orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
          return buildQueryObj(colMap).orderBy(field, dir);
        },
        limit(n: number) {
          return buildQueryObj(colMap).limit(n);
        },
        async get() {
          return buildQueryObj(colMap).get();
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(
          ref: { id: string; __colName: string },
          data: Record<string, unknown>,
          opts?: { merge?: boolean }
        ) {
          assertNoUndefinedForFirestore(data, `${ref.__colName}/${ref.id}`);
          ops.push(() => {
            fakeDbState.writeCount += 1;
            const colMap = getCollectionMap(ref.__colName);
            const existing = opts?.merge ? colMap.get(ref.id) ?? {} : {};
            colMap.set(ref.id, { ...deepClone(existing), ...deepClone(data) });
          });
        },
        delete(ref: { id: string; __colName: string }) {
          ops.push(() => {
            fakeDbState.writeCount += 1;
            getCollectionMap(ref.__colName).delete(ref.id);
          });
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const run = async () => {
        const writes: Array<() => void> = [];
        const tx = {
          async get(ref: { id: string; __colName: string }) {
            const data = getCollectionMap(ref.__colName).get(ref.id);
            return {
              id: ref.id,
              exists: data !== undefined,
              data: () => (data ? deepClone(data) : undefined),
            };
          },
          set(
            ref: { id: string; __colName: string },
            data: Record<string, unknown>,
            opts?: { merge?: boolean }
          ) {
            assertNoUndefinedForFirestore(data, `${ref.__colName}/${ref.id}`);
            writes.push(() => {
              fakeDbState.writeCount += 1;
              const colMap = getCollectionMap(ref.__colName);
              const existing = opts?.merge ? colMap.get(ref.id) ?? {} : {};
              colMap.set(ref.id, { ...deepClone(existing), ...deepClone(data) });
            });
          },
          update(ref: { id: string; __colName: string }, patch: Record<string, unknown>) {
            assertNoUndefinedForFirestore(patch, `${ref.__colName}/${ref.id}`);
            writes.push(() => {
              fakeDbState.writeCount += 1;
              const colMap = getCollectionMap(ref.__colName);
              const existing = colMap.get(ref.id) ?? {};
              colMap.set(ref.id, { ...deepClone(existing), ...deepClone(patch) });
            });
          },
          delete(ref: { id: string; __colName: string }) {
            writes.push(() => {
              fakeDbState.writeCount += 1;
              getCollectionMap(ref.__colName).delete(ref.id);
            });
          },
        };
        const result = await fn(tx);
        for (const w of writes) w();
        return result;
      };
      const next = fakeDbState.txChain.then(run, run);
      fakeDbState.txChain = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };
}

vi.mock('firebase-admin/app', () => ({
  getApp: () => ({ name: 'mock-app' }),
  getApps: () => [{ name: 'mock-app' }],
  initializeApp: vi.fn(() => ({ name: 'mock-app' })),
  cert: vi.fn(),
  applicationDefault: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: (_app: unknown, databaseId?: string) => {
    const resolved = databaseId ?? '(default)';
    fakeDbState.requestedDbIds.push(resolved);
    return makeFakeFirestore(resolved);
  },
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
}));

function makePermissionDeniedError(): Error & { code: string } {
  const err = new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.') as Error & {
    code: string;
  };
  err.code = '7';
  return err;
}

function writeJson(dir: string, filename: string, value: unknown): void {
  fs.writeFileSync(path.join(dir, filename), JSON.stringify(value, null, 2), 'utf-8');
}

function buildSampleScenario(overrides: Partial<SavedScenarioRecord> = {}): SavedScenarioRecord {
  return {
    challengeId: 'chal-restart-001',
    incidentId: 'INC-2026-001',
    ownerUid: 'uid-alice',
    version: 1,
    generatedAt: '2026-12-01T10:00:00.000Z',
    source: 'live_generated',
    title: 'Lateral Movement Over SMB Relay',
    domain: 'Network Forensics',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise AD',
    briefing: 'Suspicious SMB authentication spikes were detected on FINANCE-FS02.',
    objective: 'Identify the initial relay host and compromised account.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Security Event Log',
        category: 'syslog',
        content: 'EventID=4624 Account=svc_backup Source=10.10.4.22',
        formatHint: 'syslog',
      },
    ],
    maxScore: 1000,
    hints: ['Check EventID 4624 source IP', 'Review NTLM relay logs', 'Check svc_backup scope'],
    expectedAnswer: 'Relay originated from 10.10.4.22 using svc_backup.',
    evaluationCriteria: ['Identifies source host', 'Identifies abused account'],
    explanation: 'The attacker relayed NTLM auth from 10.10.4.22 to access FINANCE-FS02.',
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    ...overrides,
  };
}

function populateAllLocalDomains(dataDir: string, nowMs: number): void {
  const isoNow = new Date(nowMs - 60_000).toISOString();
  const futureExp = nowMs + 60 * 60 * 1000;
  const pastExp = nowMs - 60 * 60 * 1000;

  writeJson(dataDir, 'users-progress.json', [
    {
      uid: 'uid-alice',
      callsign: 'AliceSec',
      completedRooms: {
        '1': {
          roomId: 1,
          bestScore: 950,
          hintsUsed: 0,
          bestTimeSeconds: 120,
          verified: true,
          outcome: 'solved',
          completedAt: isoNow,
        },
      },
      readIntelIds: ['intel-1'],
      unlockedAchievements: ['first_breach'],
      activeRoomStates: {},
      roomDrafts: {
        '2': {
          roomId: 2,
          officialDraft: {
            roomId: 2,
            puzzleState: { step: 1 },
            notes: 'Investigating DNS',
            savedAt: isoNow,
          },
          replayDraft: null,
        },
      },
      updatedAt: isoNow,
    },
    {
      // Invalid entry without uid — must be skipped and counted
      callsign: 'BrokenUser',
    },
  ]);

  writeJson(dataDir, 'verified-leaderboard.json', [
    {
      uid: 'uid-alice',
      callsign: 'AliceSec',
      verified: true,
      roomsCleared: 1,
      score: 950,
      hintsUsed: 0,
      totalTimeSeconds: 120,
      updatedAt: isoNow,
    },
    {
      // Unverified entry — must be rejected
      uid: 'uid-cheater',
      callsign: 'Fake',
      verified: false,
      roomsCleared: 6,
      score: 99999,
      hintsUsed: 0,
      totalTimeSeconds: 10,
      updatedAt: isoNow,
    },
  ]);

  writeJson(dataDir, 'entitlements.json', [
    {
      uid: 'uid-alice',
      tier: 'pro',
      status: 'active',
      updatedAt: isoNow,
    },
    {
      // Invalid entry missing tier
      uid: 'uid-no-tier',
    },
  ]);

  writeJson(dataDir, 'usage-quotas.json', [
    {
      subjectKey: 'user:uid-alice',
      dailyDate: '2026-12-18',
      dailyCount: 3,
      dailyFailedCount: 1,
      dailyTokens: 1500,
      monthlyDate: '2026-12',
      monthlyCount: 12,
      monthlyTokens: 9000,
      totalTokens: 25000,
      updatedAt: isoNow,
    },
  ]);

  writeJson(dataDir, 'dynamic-stats.json', {
    'user:uid-alice': {
      challengesAttempted: 4,
      challengesSolved: 3,
      totalPoints: 2600,
      evaluatedSessionsCount: 4,
      totalScorePercentSum: 320,
      averageScorePercent: 80,
      updatedAt: isoNow,
    },
  });

  writeJson(dataDir, 'saved-scenarios.json', [buildSampleScenario({ challengeId: 'chal-1' })]);

  writeJson(dataDir, 'user-saved-challenges.json', [
    {
      uid: 'uid-alice',
      challengeId: 'chal-1',
      title: 'Lateral Movement Over SMB Relay',
      domain: 'Network Forensics',
      difficulty: 'Medium',
      status: 'completed',
      solved: true,
      solutionUnlocked: true,
      bestScore: 900,
      bestScorePercent: 90,
      attemptsCount: 2,
      replayCount: 1,
      lastPlayedAt: isoNow,
      updatedAt: isoNow,
    },
  ]);

  writeJson(dataDir, 'dynamic-attempts.json', [
    {
      attemptId: 'att-1',
      uid: 'uid-alice',
      challengeId: 'chal-1',
      score: 900,
      submittedAt: isoNow,
    },
  ]);

  writeJson(dataDir, 'claimed-guest-snapshots.json', [
    {
      snapshotId: 'snap-1',
      claimedByUid: 'uid-alice',
      claimedAt: isoNow,
    },
  ]);

  writeJson(dataDir, 'validated-fallback-pool.json', [
    {
      difficulty: 'Easy',
      title: 'Phishing Macro Dropper',
      domain: 'Email Security',
      briefing: 'Suspicious Office attachment',
    },
  ]);

  writeJson(dataDir, 'completed-scenarios.json', {
    'user:uid-alice': ['medium::lateral movement over smb relay'],
  });

  writeJson(dataDir, 'encountered-scenarios.json', {
    'user:uid-alice': ['medium::lateral movement over smb relay'],
  });

  writeJson(dataDir, 'encounter-signatures.json', {
    'user:uid-alice': [
      {
        difficulty: 'Medium',
        domain: 'Network Forensics',
        titleKey: 'lateral movement over smb relay',
        seenAt: isoNow,
        rootCauseTokens: ['ntlm', 'relay', 'smb'],
        evidenceTokens: ['4624', 'svc_backup'],
        conceptTokens: ['lateral', 'movement'],
      },
    ],
  });

  writeJson(dataDir, 'dynamic-sessions.json', [
    {
      sessionId: 'dyn-active-1',
      ownerType: 'user',
      ownerId: 'uid-alice',
      status: 'active',
      expiresAt: futureExp,
    },
    {
      sessionId: 'dyn-expired-1',
      ownerType: 'user',
      ownerId: 'uid-alice',
      status: 'active',
      expiresAt: pastExp,
    },
  ]);

  writeJson(dataDir, 'campaign-sessions.json', [
    {
      sessionId: 'camp-active-1',
      uid: 'uid-alice',
      roomId: 2,
      status: 'active',
      expiresAt: futureExp,
    },
    {
      sessionId: 'camp-expired-1',
      uid: 'uid-alice',
      roomId: 1,
      status: 'active',
      expiresAt: pastExp,
    },
  ]);
}

describe('Firestore Admin Migration & Persistence Regression Tests', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    fakeDbState.docs.clear();
    fakeDbState.pingGetError = null;
    fakeDbState.pingSetError = null;
    fakeDbState.pingGetByDb = null;
    fakeDbState.requestedDbIds = [];
    fakeDbState.writeCount = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails closed in production on PERMISSION_DENIED for both multiInstance true and false', async () => {
    fakeDbState.pingGetError = makePermissionDeniedError();

    for (const multiInstance of [true, false]) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-prod-gate-'));
      tempDirs.push(tmpDir);
      const config = loadServerConfig({
        dataDir: tmpDir,
        firestoreAdminEnabled: true,
        firebaseProjectId: 'ringed-bus-f6t0w',
        firebaseDatabaseId: 'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
        isProduction: true,
        multiInstance,
        allowLocalPersistenceInProduction: false,
      });

      await expect(createPersistenceStore(config)).rejects.toThrow(
        /PERMISSION_DENIED.*ringed-bus-f6t0w.*roles\/datastore\.user/i
      );
    }
  });

  it('still falls back to local-atomic in non-production on PERMISSION_DENIED with project/database telemetry', async () => {
    fakeDbState.pingSetError = makePermissionDeniedError();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dev-fallback-'));
    tempDirs.push(tmpDir);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = loadServerConfig({
      dataDir: tmpDir,
      firestoreAdminEnabled: true,
      firebaseProjectId: 'ringed-bus-f6t0w',
      firebaseDatabaseId: 'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
      isProduction: false,
      multiInstance: false,
    });

    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('local-atomic');
    const logLine = warnSpy.mock.calls
      .map((args) => String(args[0] ?? ''))
      .find((line) => line.includes('firestore_admin_starter_tier_fallback'));
    expect(logLine).toBeDefined();
    expect(logLine).toContain('ringed-bus-f6t0w');
    expect(logLine).toContain('ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920');
  });

  it('detects read and write PERMISSION_DENIED and aborts migration before any writes', async () => {
    const db = makeFakeFirestore();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-perm-'));
    tempDirs.push(tmpDir);
    populateAllLocalDomains(tmpDir, Date.now());

    fakeDbState.pingGetError = makePermissionDeniedError();
    const readCheck = await verifyFirestoreAdminPermissions(db);
    expect(readCheck).toMatchObject({ ok: false, canRead: false, canWrite: false, errorCode: '7' });
    await expect(
      migrateLocalStoreToFirestore({ dataDir: tmpDir, db, dryRun: false })
    ).rejects.toThrow(/permission verification failed/i);
    expect(fakeDbState.writeCount).toBe(0);

    fakeDbState.pingGetError = null;
    fakeDbState.pingSetError = makePermissionDeniedError();
    const writeCheck = await verifyFirestoreAdminPermissions(db);
    expect(writeCheck).toMatchObject({ ok: false, canRead: true, canWrite: false, errorCode: '7' });
    await expect(
      migrateLocalStoreToFirestore({ dataDir: tmpDir, db, dryRun: false })
    ).rejects.toThrow(/permission verification failed/i);
    expect(fakeDbState.writeCount).toBe(0);
  });

  it('reports malformed JSON files and skips invalid rows while migrating valid records', async () => {
    const db = makeFakeFirestore();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-malformed-'));
    tempDirs.push(tmpDir);

    fs.writeFileSync(path.join(tmpDir, 'users-progress.json'), '{not-valid-json', 'utf-8');
    writeJson(tmpDir, 'verified-leaderboard.json', [
      { uid: 'uid-bad', verified: false, roomsCleared: 2, score: 500 },
      { uid: 'uid-zero', verified: true, roomsCleared: 0, score: 0 },
      {
        uid: 'uid-good',
        callsign: 'GoodPlayer',
        verified: true,
        roomsCleared: 2,
        score: 1800,
        hintsUsed: 1,
        totalTimeSeconds: 240,
      },
    ]);

    const report = await migrateLocalStoreToFirestore({
      dataDir: tmpDir,
      db,
      dryRun: false,
      nowMs: Date.parse('2026-12-18T12:00:00.000Z'),
    });

    expect(report.totals.fileErrors).toBe(1);
    expect(report.warnings.some((w) => w.includes('users-progress.json'))).toBe(true);
    const lbSummary = report.domains.find((d) => d.domain === 'leaderboard');
    expect(lbSummary).toMatchObject({
      totalSource: 3,
      valid: 1,
      invalid: 2,
      created: 1,
    });
    expect(getCollectionMap('leaderboard').has('uid-good')).toBe(true);
    expect(getCollectionMap('leaderboard').has('uid-bad')).toBe(false);
  });

  it('performs zero data writes in dry-run mode and reports expected created counts', async () => {
    const db = makeFakeFirestore();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dryrun-'));
    tempDirs.push(tmpDir);
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    populateAllLocalDomains(tmpDir, nowMs);

    const report = await migrateLocalStoreToFirestore({
      dataDir: tmpDir,
      db,
      dryRun: true,
      nowMs,
      skipPermissionCheck: true,
    });

    expect(report.dryRun).toBe(true);
    expect(fakeDbState.writeCount).toBe(0);
    const totalStoredDocs = Array.from(fakeDbState.docs.values()).reduce(
      (sum, colMap) => sum + colMap.size,
      0
    );
    expect(totalStoredDocs).toBe(0);
    expect(report.totals.created).toBe(14);
    expect(report.totals.invalid).toBe(3);
    expect(report.totals.skippedExpired).toBe(2);
  });

  it('migrates all 13 domains idempotently, preserves higher scores/records, and never deletes source files', async () => {
    const db = makeFakeFirestore();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-apply-'));
    tempDirs.push(tmpDir);
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    populateAllLocalDomains(tmpDir, nowMs);
    const initialFiles = fs.readdirSync(tmpDir).sort();

    // Seed an existing higher leaderboard & progress & quota record to verify monotonic non-regression
    getCollectionMap('leaderboard').set('uid-alice', {
      uid: 'uid-alice',
      callsign: 'AliceSec',
      verified: true,
      roomsCleared: 3,
      score: 2900,
      hintsUsed: 0,
      totalTimeSeconds: 300,
      updatedAt: '2026-12-18T11:55:00.000Z',
    });
    getCollectionMap('usageQuotas').set(sha256Hex('user:uid-alice'), {
      subjectKey: 'user:uid-alice',
      dailyDate: '2026-12-18',
      dailyCount: 5,
      dailyFailedCount: 0,
      dailyTokens: 2000,
      monthlyDate: '2026-12',
      monthlyCount: 15,
      monthlyTokens: 12000,
      totalTokens: 20000,
      updatedAt: '2026-12-18T11:50:00.000Z',
    });
    getCollectionMap('entitlements').set('uid-alice', {
      uid: 'uid-alice',
      tier: 'enterprise',
      status: 'active',
      updatedAt: '2026-12-18T11:59:59.000Z',
    });

    // First apply
    const first = await migrateLocalStoreToFirestore({
      dataDir: tmpDir,
      db,
      dryRun: false,
      nowMs,
    });
    expect(first.permissionsVerified).toBe(true);
    expect(first.totals.fileErrors).toBe(0);
    expect(first.totals.created).toBe(11);
    expect(first.totals.updated).toBe(1); // usageQuotas merged max(dailyFailedCount=1, totalTokens=25000)
    expect(first.totals.skippedUnchanged).toBe(2); // leaderboard & entitlements kept newer/higher remote
    expect(first.totals.skippedExpired).toBe(2);

    // Verify all 13 target collections exist and match expected IDs/values
    expect(getCollectionMap('userCampaignProgress').has('uid-alice')).toBe(true);
    expect(getCollectionMap('leaderboard').get('uid-alice')?.score).toBe(2900);
    expect(getCollectionMap('entitlements').get('uid-alice')?.tier).toBe('enterprise');
    expect(getCollectionMap('usageQuotas').get(sha256Hex('user:uid-alice'))).toMatchObject({
      dailyCount: 5,
      dailyFailedCount: 1,
      dailyTokens: 2000,
      monthlyCount: 15,
      monthlyTokens: 12000,
      totalTokens: 25000,
    });
    expect(getCollectionMap('dynamicStats').get(sha256Hex('user:uid-alice'))?.totalPoints).toBe(2600);
    expect(getCollectionMap('savedScenarios').has('chal-1')).toBe(true);
    expect(
      getCollectionMap('userSavedChallenges').has(buildUserSavedEntryId('uid-alice', 'chal-1'))
    ).toBe(true);
    expect(getCollectionMap('dynamicChallengeAttempts').has('att-1')).toBe(true);
    expect(getCollectionMap('claimedGuestSnapshots').has('snap-1')).toBe(true);
    expect(
      getCollectionMap('validatedFallbackPool').has(
        sha256Hex(normalizeScenarioKey('Easy', 'Phishing Macro Dropper'))
      )
    ).toBe(true);
    expect(getCollectionMap('completedDynamicScenarios').has(sha256Hex('user:uid-alice'))).toBe(
      true
    );
    expect(getCollectionMap('encounteredDynamicScenarios').has(sha256Hex('user:uid-alice'))).toBe(
      true
    );
    expect(getCollectionMap('dynamicSessions').has('dyn-active-1')).toBe(true);
    expect(getCollectionMap('dynamicSessions').has('dyn-expired-1')).toBe(false);
    expect(getCollectionMap('dynamicSessions').get('dyn-active-1')?.expiresAtTimestamp).toBeInstanceOf(
      Date
    );
    expect(getCollectionMap('campaignSessions').has('camp-active-1')).toBe(true);
    expect(getCollectionMap('campaignSessions').has('camp-expired-1')).toBe(false);

    // Second apply — strictly idempotent with zero duplicates/updates
    const second = await migrateLocalStoreToFirestore({
      dataDir: tmpDir,
      db,
      dryRun: false,
      nowMs,
    });
    expect(second.totals.created).toBe(0);
    expect(second.totals.updated).toBe(0);
    expect(second.totals.skippedUnchanged).toBe(14);
    expect(second.totals.skippedExpired).toBe(2);

    // Ensure no source files were deleted
    expect(fs.readdirSync(tmpDir).sort()).toEqual(initialFiles);
  });

  it('persists campaign scores, leaderboard, dynamic library, entitlements, and quotas across server restarts and redeployments', async () => {
    const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-inst-a-'));
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-inst-b-'));
    tempDirs.push(dirA, dirB);

    const makeConfig = (dataDir: string) =>
      loadServerConfig({
        dataDir,
        firestoreAdminEnabled: true,
        firebaseProjectId: 'ringed-bus-f6t0w',
        firebaseDatabaseId: 'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
        isProduction: true,
        multiInstance: true,
        allowLocalPersistenceInProduction: false,
      });

    // Instance A writes records to Firestore Admin store
    const storeA = await createPersistenceStore(makeConfig(dirA));
    expect(storeA.mode).toBe('firestore-admin');

    // Seed entitlement doc (normally written by billing webhook/admin)
    getCollectionMap('entitlements').set('uid-alice', {
      uid: 'uid-alice',
      tier: 'pro',
      status: 'active',
      updatedAt: '2026-12-18T12:00:00.000Z',
    });

    const baseNowMs = Date.now();
    const startRes = await storeA.startCampaignSession({
      uid: 'uid-alice',
      roomId: 1,
      nowMs: baseNowMs,
    });
    expect(startRes.status).toBe('ok');
    if (startRes.status === 'ok' && startRes.session) {
      const completeRes = await storeA.completeVerifiedCampaignSession({
        uid: 'uid-alice',
        roomId: 1,
        sessionId: startRes.session.sessionId,
        callsign: 'AlicePersist',
        solutionValid: true,
        nowMs: baseNowMs + 120_000,
      });
      expect(completeRes.status).toBe('ok');
    }

    const saved = await storeA.saveGeneratedChallengeToLibrary({
      uid: 'uid-alice',
      scenario: buildSampleScenario({ challengeId: 'chal-restart-001' }),
      maxAttempts: 3,
      maxSavedPerUser: 50,
      initialSessionId: 'sess-restart-1',
    });
    expect(saved.saved).toBe(true);

    const quotaRes = await storeA.reserveGenerationQuota('user:uid-alice', 10, 50, {
      nowMs: baseNowMs,
    });
    expect(quotaRes.allowed).toBe(true);
    if (quotaRes.allowed && quotaRes.reservationId) {
      await storeA.commitGenerationQuota('user:uid-alice', quotaRes.reservationId, baseNowMs + 1_000);
    }
    await storeA.recordTokenUsage('user:uid-alice', 1234);
    await storeA.markScenarioCompleted(
      'user:uid-alice',
      'Medium',
      'Lateral Movement Over SMB Relay'
    );

    // Simulate full server restart / redeploy on a brand-new empty filesystem path
    const storeB = await createPersistenceStore(makeConfig(dirB));
    expect(storeB.mode).toBe('firestore-admin');

    const progress = await storeB.getUserProgress('uid-alice');
    expect(progress?.completedRooms['1']?.verified).toBe(true);
    expect(progress?.callsign).toBe('AlicePersist');

    const leaderboard = await storeB.getLeaderboard(10);
    expect(leaderboard.some((entry) => entry.uid === 'uid-alice' && entry.roomsCleared === 1)).toBe(
      true
    );

    const library = await storeB.listUserSavedChallenges('uid-alice', {}, 20);
    expect(library.items.some((item) => item.challengeId === 'chal-restart-001')).toBe(true);

    const entitlement = await storeB.getEntitlement('uid-alice');
    expect(entitlement?.tier).toBe('pro');

    const quota = await storeB.getUsageQuota('user:uid-alice', baseNowMs + 2_000);
    expect(quota.dailyCount).toBe(1);
    expect(quota.monthlyCount).toBe(1);
    expect(quota.totalTokens).toBe(1234);

    const completedKeys = await storeB.getCompletedScenarioKeys('user:uid-alice');
    expect(completedKeys).toContain(
      normalizeScenarioKey('Medium', 'Lateral Movement Over SMB Relay')
    );
  });

  it('recovers from 5 NOT_FOUND on (default) by connecting to the matching named database from firebase-applet-config.json', async () => {
    fakeDbState.pingGetByDb = (dbId) => {
      if (dbId === '(default)') {
        const err = new Error('5 NOT_FOUND: ') as Error & { code?: string };
        err.code = '5';
        return err;
      }
      return null;
    };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-notfound-recover-'));
    tempDirs.push(tmpDir);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const store = await createPersistenceStore(
      loadServerConfig({
        dataDir: tmpDir,
        firestoreAdminEnabled: true,
        firebaseProjectId: 'ringed-bus-f6t0w',
        firebaseDatabaseId: '(default)',
        isProduction: true,
        multiInstance: true,
        allowLocalPersistenceInProduction: false,
      })
    );

    expect(store.mode).toBe('firestore-admin');
    expect(fakeDbState.requestedDbIds).toEqual([
      '(default)',
      'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
    ]);
    expect(
      warnSpy.mock.calls.some((args) =>
        String(args[0] ?? '').includes('firestore_database_id_default_not_found_using_applet_config')
      )
    ).toBe(true);
  });

  it('throws a diagnostic error naming projectId and databaseId on unresolved 5 NOT_FOUND and cleans quoted/wrapped env vars', async () => {
    const prevProj = process.env.FIREBASE_PROJECT_ID;
    const prevDb = process.env.FIREBASE_DATABASE_ID;
    try {
      process.env.FIREBASE_PROJECT_ID = ' "ringed-bus-f6t0w" ';
      process.env.FIREBASE_DATABASE_ID = '"ai-studio-breachroom-\n219be072-a512-48c7-95f2-0d6f9aad3920"';
      const cleaned = loadServerConfig();
      expect(cleaned.firebaseProjectId).toBe('ringed-bus-f6t0w');
      expect(cleaned.firebaseDatabaseId).toBe(
        'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920'
      );
    } finally {
      if (prevProj === undefined) delete process.env.FIREBASE_PROJECT_ID;
      else process.env.FIREBASE_PROJECT_ID = prevProj;
      if (prevDb === undefined) delete process.env.FIREBASE_DATABASE_ID;
      else process.env.FIREBASE_DATABASE_ID = prevDb;
    }

    fakeDbState.pingGetByDb = () => {
      const err = new Error('5 NOT_FOUND: ') as Error & { code?: string };
      err.code = '5';
      return err;
    };
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-notfound-bad-'));
    tempDirs.push(tmpDir);

    await expect(
      createPersistenceStore(
        loadServerConfig({
          dataDir: tmpDir,
          firestoreAdminEnabled: true,
          firebaseProjectId: 'ringed-bus-f6t0w',
          firebaseDatabaseId: 'nonexistent-db-id',
          isProduction: true,
          multiInstance: true,
          allowLocalPersistenceInProduction: false,
        })
      )
    ).rejects.toThrow(/NOT_FOUND.*ringed-bus-f6t0w.*nonexistent-db-id/i);
  });
});
