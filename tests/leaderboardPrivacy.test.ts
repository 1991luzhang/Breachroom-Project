import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

const VALID_SOLUTIONS: Record<number, Record<string, unknown>> = {
  1: {
    verdicts: {
      'mail-1': 'phishing',
      'mail-2': 'safe',
      'mail-3': 'phishing',
      'mail-4': 'phishing',
    },
    isolatedDomain: 'rnicrosoft-sso.com',
  },
  2: {
    duplicatePassword: 'password',
    algorithm: 'argon2id',
    perUserSalt: true,
    argon2MemoryMiB: 64,
    argon2Iterations: 3,
    argon2Parallelism: 1,
  },
  3: {
    rules: [
      { id: 'r-https', action: 'ALLOW' },
      { id: 'r-ssh-vpn', action: 'ALLOW' },
      { id: 'r-any', action: 'DENY' },
      { id: 'r-smb', action: 'DENY' },
      { id: 'r-catchall', action: 'DENY' },
    ],
  },
};

function makeFakeGemini(): GeminiGateway {
  return {
    async generateScenario() {
      throw new Error('Not used');
    },
  };
}

function makeVerifier(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-a') {
      return {
        uid: 'uid-a',
        email: 'alpha@breachroom.test',
        emailVerified: true,
        name: 'Alpha',
      };
    }
    if (token === 'token-b') {
      return {
        uid: 'uid-b',
        email: 'bravo@breachroom.test',
        emailVerified: true,
        name: 'Bravo',
      };
    }
    throw new Error('Invalid Firebase ID token');
  };
}

async function solveRoom(
  app: Awaited<ReturnType<typeof createApp>>['app'],
  token: string,
  roomId: number,
  callsign?: string
) {
  const startRes = await request(app)
    .post(`/api/campaign/rooms/${roomId}/session`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  expect(startRes.status).toBe(200);
  const compRes = await request(app)
    .post(`/api/campaign/rooms/${roomId}/complete`)
    .set('Authorization', `Bearer ${token}`)
    .send({
      sessionId: startRes.body.sessionId,
      solution: VALID_SOLUTIONS[roomId],
      ...(callsign ? { callsign } : {}),
    });
  expect(compRes.status).toBe(200);
  return compRes.body;
}

describe('Leaderboard Privacy Controls & Persistence', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function createPersistentHarness(dataDir: string) {
    const config = loadServerConfig({
      rateLimitLeaderboardPerMin: 30,
      campaignSessionTtlMs: 60_000,
      dataDir,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeVerifier(), store),
      gemini: makeFakeGemini(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
    });
    return { app, store };
  }

  it('removes score atomically, recalculates rankings, preserves private progress, persists across server restarts, and prevents auto-republishing until voluntarily republished', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-lb-privacy-'));
    tempDirs.push(dataDir);

    const harness1 = await createPersistentHarness(dataDir);

    // User A clears Room 1 + Room 2 (Rank #1), User B clears Room 1 (Rank #2)
    await solveRoom(harness1.app, 'token-a', 1, 'AlphaWolf');
    await solveRoom(harness1.app, 'token-a', 2, 'AlphaWolf');
    await solveRoom(harness1.app, 'token-b', 1, 'BravoFox');

    const beforeLb = await request(harness1.app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer token-b');
    expect(beforeLb.status).toBe(200);
    expect(beforeLb.body.entries.map((e: { uid: string }) => e.uid)).toEqual(['uid-a', 'uid-b']);
    expect(beforeLb.body.userRank).toBe(2);
    expect(beforeLb.body.totalRankedPlayers).toBe(2);

    // Unauthenticated & cross-user withdrawal/publish attempts must fail
    expect((await request(harness1.app).delete('/api/leaderboard')).status).toBe(401);
    expect(
      (
        await request(harness1.app)
          .delete('/api/leaderboard/uid-a')
          .set('Authorization', 'Bearer token-b')
      ).status
    ).toBe(403);
    expect(
      (
        await request(harness1.app)
          .delete('/api/leaderboard?uid=uid-a')
          .set('Authorization', 'Bearer token-b')
      ).status
    ).toBe(403);
    expect(
      (
        await request(harness1.app)
          .delete('/api/leaderboard')
          .set('Authorization', 'Bearer token-b')
          .send({ uid: 'uid-a' })
      ).status
    ).toBe(403);
    expect(
      (
        await request(harness1.app)
          .post('/api/leaderboard')
          .set('Authorization', 'Bearer token-b')
          .send({ uid: 'uid-a', callsign: 'Hijacked' })
      ).status
    ).toBe(403);

    // User A voluntarily withdraws from leaderboard
    const withdrawRes = await request(harness1.app)
      .delete('/api/leaderboard')
      .set('Authorization', 'Bearer token-a');
    expect(withdrawRes.status).toBe(200);
    expect(withdrawRes.body.withdrawn).toBe(true);
    expect(withdrawRes.body.rank).toBeNull();
    expect(withdrawRes.body.totalRankedPlayers).toBe(1);
    expect(withdrawRes.body.entries.map((e: { uid: string }) => e.uid)).toEqual(['uid-b']);
    expect(withdrawRes.body.progress.leaderboardHidden).toBe(true);
    expect(withdrawRes.body.progress.callsign).toBe('AlphaWolf');
    expect(Object.keys(withdrawRes.body.progress.completedRooms)).toEqual(['1', '2']);
    expect(withdrawRes.body.progress.completedRooms[1].bestScore).toBeGreaterThan(0);
    expect(withdrawRes.body.progress.completedRooms[2].bestScore).toBeGreaterThan(0);

    // User B immediately moves from #2 -> #1
    const afterLbB = await request(harness1.app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer token-b');
    expect(afterLbB.status).toBe(200);
    expect(afterLbB.body.userRank).toBe(1);
    expect(afterLbB.body.totalRankedPlayers).toBe(1);
    expect(afterLbB.body.userWithdrawn).toBe(false);

    // User A sees withdrawn status and null rank while private progress remains preserved
    const afterLbA = await request(harness1.app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer token-a');
    expect(afterLbA.body.userRank).toBeNull();
    expect(afterLbA.body.userWithdrawn).toBe(true);
    expect(afterLbA.body.entries.map((e: { uid: string }) => e.uid)).toEqual(['uid-b']);

    // Simulate server restart using fresh store instance reading same dataDir
    await harness1.store.flush();
    const harness2 = await createPersistentHarness(dataDir);

    const restartAccountA = await request(harness2.app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-a');
    expect(restartAccountA.status).toBe(200);
    expect(restartAccountA.body.leaderboardRank).toBeNull();
    expect(restartAccountA.body.totalRankedPlayers).toBe(1);
    expect(restartAccountA.body.progress.leaderboardHidden).toBe(true);
    expect(Object.keys(restartAccountA.body.progress.completedRooms)).toEqual(['1', '2']);

    // Completing Room 3 while withdrawn records verified progress privately but MUST NOT auto-republish
    const room3Res = await solveRoom(harness2.app, 'token-a', 3, 'AlphaWolf');
    expect(room3Res.leaderboardRank).toBeNull();
    expect(room3Res.progress.leaderboardHidden).toBe(true);
    expect(room3Res.progress.completedRooms[3].verified).toBe(true);

    // Guest migration while withdrawn MUST NOT auto-republish
    const migRes = await request(harness2.app)
      .post('/api/account/migrate-progress')
      .set('Authorization', 'Bearer token-a')
      .send({
        callsign: 'AlphaWolf',
        completedRooms: {},
        readIntelIds: ['intel-01'],
      });
    expect(migRes.status).toBe(200);
    expect(migRes.body.progress.leaderboardHidden).toBe(true);

    // Forfeiting Room 4 while withdrawn records Room 4 privately and MUST NOT auto-republish
    const forfeitRes = await request(harness2.app)
      .post('/api/campaign/rooms/4/forfeit')
      .set('Authorization', 'Bearer token-a')
      .send({ callsign: 'AlphaWolf' });
    expect(forfeitRes.status).toBe(200);
    expect(forfeitRes.body.leaderboardRank).toBeNull();
    expect(forfeitRes.body.progress.leaderboardHidden).toBe(true);

    const stillHiddenLb = await request(harness2.app).get('/api/leaderboard');
    expect(stillHiddenLb.body.entries.map((e: { uid: string }) => e.uid)).toEqual(['uid-b']);

    // Isolation audit sees zero anomalies for a legitimately withdrawn user
    const audit = await harness2.store.auditCampaignIsolation();
    const auditA = audit.accounts.find((a) => a.uid === 'uid-a');
    expect(auditA?.anomalyFlags).toEqual([]);
    expect(auditA?.hasLeaderboardEntry).toBe(false);
    expect(auditA?.verifiedRoomsCount).toBe(4);

    // User A voluntarily clicks "Publish My Score" (POST /api/leaderboard without needing to retype callsign)
    const republishRes = await request(harness2.app)
      .post('/api/leaderboard')
      .set('Authorization', 'Bearer token-a')
      .send({});
    expect(republishRes.status).toBe(200);
    expect(republishRes.body.rank).toBe(1);
    expect(republishRes.body.totalRankedPlayers).toBe(2);
    expect(republishRes.body.progress.leaderboardHidden).toBe(false);
    // Server-authoritative score now reflects all 3 solved rooms (Rooms 1–3, plus Room 4 forfeited = 0 pts)
    expect(republishRes.body.entries[0]).toMatchObject({
      uid: 'uid-a',
      callsign: 'AlphaWolf',
      roomsCleared: 3,
      verified: true,
    });
    expect(republishRes.body.entries[1]).toMatchObject({
      uid: 'uid-b',
      roomsCleared: 1,
    });

    // Restart again and confirm republished state stays persisted
    await harness2.store.flush();
    const harness3 = await createPersistentHarness(dataDir);
    const restartLb = await request(harness3.app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer token-a');
    expect(restartLb.body.userRank).toBe(1);
    expect(restartLb.body.userWithdrawn).toBe(false);
    expect(restartLb.body.entries.map((e: { uid: string }) => e.uid)).toEqual(['uid-a', 'uid-b']);
  });

  it('handles concurrent score withdrawal and room completion safely without leaving stale leaderboard entries', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-lb-race-'));
    tempDirs.push(dataDir);
    const { app } = await createPersistentHarness(dataDir);

    await solveRoom(app, 'token-a', 1, 'RaceTester');
    const r2Start = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer token-a')
      .send({});

    const [completeRes, withdrawRes] = await Promise.all([
      request(app)
        .post('/api/campaign/rooms/2/complete')
        .set('Authorization', 'Bearer token-a')
        .send({
          sessionId: r2Start.body.sessionId,
          solution: VALID_SOLUTIONS[2],
          callsign: 'RaceTester',
        }),
      request(app)
        .delete('/api/leaderboard')
        .set('Authorization', 'Bearer token-a'),
    ]);

    expect(completeRes.status).toBe(200);
    expect(withdrawRes.status).toBe(200);

    // Final serialized state guarantees Room 2 is saved privately and leaderboard state matches leaderboardHidden flag
    const account = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-a');
    const lb = await request(app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer token-a');
    expect(account.body.progress.completedRooms[2].verified).toBe(true);
    if (account.body.progress.leaderboardHidden) {
      expect(lb.body.userRank).toBeNull();
      expect(lb.body.entries.some((e: { uid: string }) => e.uid === 'uid-a')).toBe(false);
    } else {
      expect(lb.body.userRank).toBe(1);
      expect(lb.body.entries.some((e: { uid: string }) => e.uid === 'uid-a')).toBe(true);
    }
  });
});
