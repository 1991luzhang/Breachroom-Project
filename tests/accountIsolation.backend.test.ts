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
import { withSelectionTasks } from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

function createTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-iso-test-'));
}

function makeMultiUserVerifier(): TokenVerifier {
  return async (token: string) => {
    switch (token) {
      case 'token-a':
        return { uid: 'uid-account-a', email: 'alice@example.com', emailVerified: true, name: 'Alice' };
      case 'token-b':
        return { uid: 'uid-account-b', email: 'bob@example.com', emailVerified: true, name: 'Bob' };
      case 'token-c':
        return { uid: 'uid-account-c', email: 'carol@example.com', emailVerified: true, name: 'Carol' };
      case 'token-admin':
        return {
          uid: 'uid-operator-admin',
          email: 'secops-admin@example.com',
          emailVerified: true,
          name: 'Operator Admin',
        };
      default:
        throw new Error('Invalid Firebase ID token');
    }
  };
}

function makeFakeGemini(): GeminiGateway {
  let seq = 0;
  return {
    async generateScenario({ domain, difficulty }) {
      seq += 1;
      const suffix = `${seq}`.padStart(2, '0');
      return withSelectionTasks(
        {
          title: `Isolation Scenario ${suffix}`,
          domain: domain || 'Network Forensics',
          difficulty,
          severity: 'Medium',
          environment: 'Hybrid Corporate SOC',
          briefing: `Telemetry detected suspicious lateral authentication on host 10.42.0.${seq}.`,
          objective: 'Identify the compromised host, root cause, and containment steps.',
          evidence: [
            {
              id: 'ev-1',
              label: 'Firewall Egress Log',
              category: 'Log',
              formatHint: 'syslog',
              content: `2026-12-12T10:${suffix}:00Z src=10.42.0.${seq} dst=198.51.100.${seq} dpt=443 action=ALLOW`,
            },
            {
              id: 'ev-2',
              label: 'Auth Audit JSON',
              category: 'JSON',
              formatHint: 'json',
              content: JSON.stringify({ host: `10.42.0.${seq}`, status: 'anomalous_token' }),
            },
          ],
          hints: [
            'Check the Firewall Egress Log source IP.',
            'Correlate Auth Audit JSON host field.',
            'Isolate the host and revoke active sessions.',
          ],
          expectedAnswer: `Isolate host 10.42.0.${seq} and revoke the compromised token.`,
          evaluationCriteria: ['Identify compromised host', 'Specify containment'],
          explanation: 'Lateral movement originated from compromised token reuse.',
          incidentSummary: `Host 10.42.0.${seq} initiated suspicious egress after token theft.`,
          rootCause: `Stolen session token enabled unauthorized egress from 10.42.0.${seq}.`,
          supportingEvidence: [
            {
              evidenceId: 'ev-1',
              artifactLabel: 'Firewall Egress Log',
              finding: `Shows outbound TCP/443 from 10.42.0.${seq} to 198.51.100.${seq}.`,
              supportsConclusion: 'Confirms unauthorized egress source.',
            },
          ],
          stepByStepExplanation: ['Review egress log', 'Correlate auth JSON', 'Contain host'],
          containmentSteps: [`Isolate host 10.42.0.${seq}`],
          remediationSteps: ['Enforce MFA token binding'],
          recoverySteps: ['Re-issue clean credentials'],
          verificationSteps: ['Confirm zero further egress'],
          keyTakeaways: ['Monitor anomalous outbound connections'],
          keyEvidenceSupportingSolution: ['Firewall Egress Log shows anomalous egress'],
          cybersecurityConcepts: ['Lateral Movement'],
          defensiveRecommendations: ['Bind session tokens to device posture'],
          tokensUsed: 250,
        },
        difficulty
      );
    },
  };
}

describe('Backend Multi-Account Data Isolation, Guest Claims & Operator Remediation', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function buildTestEnv(dataDirOverride?: string) {
    const dataDir = dataDirOverride ?? createTempDir();
    if (!dataDirOverride) tempDirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      metricsToken: 'operator-secret-token-123',
      adminEmails: ['secops-admin@example.com'],
      quotaGuestDaily: 10,
      quotaFreeDaily: 15,
      quotaFreeMonthly: 60,
      rateLimitGenPerMin: 30,
      rateLimitEvalPerMin: 30,
      rateLimitLibraryPerMin: 40,
      rateLimitLeaderboardPerMin: 20,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGemini(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeMultiUserVerifier(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
    });
    return { app, store, config, dataDir };
  }

  it('strictly isolates Campaign progress, active attempts, callsigns, leaderboard, saved library, and drafts across 3 distinct Firebase UIDs', async () => {
    const { app } = await buildTestEnv();

    // Account A solves Room 1 authoritatively and publishes callsign "AlphaOne"
    const startA = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-a');
    expect(startA.status).toBe(200);

    const completeA = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer token-a')
      .send({
        sessionId: startA.body.sessionId,
        callsign: 'AlphaOne',
        solution: {
          verdicts: {
            'mail-1': 'phishing',
            'mail-2': 'safe',
            'mail-3': 'phishing',
            'mail-4': 'phishing',
          },
          isolatedDomain: 'rnicrosoft-sso.com',
        },
      });
    expect(completeA.status).toBe(200);
    expect(completeA.body.progress.uid).toBe('uid-account-a');
    expect(completeA.body.progress.completedRooms['1'].verified).toBe(true);

    // Account B and Account C remain completely untouched (0 rooms, empty callsign, Room 2 still locked)
    const [progA, progB, progC] = await Promise.all([
      request(app).get('/api/account/progress').set('Authorization', 'Bearer token-a'),
      request(app).get('/api/account/progress').set('Authorization', 'Bearer token-b'),
      request(app).get('/api/account/progress').set('Authorization', 'Bearer token-c'),
    ]);

    expect(progA.body.progress.callsign).toBe('AlphaOne');
    expect(Object.keys(progA.body.progress.completedRooms)).toEqual(['1']);

    expect(progB.body.progress.uid).toBe('uid-account-b');
    expect(progB.body.progress.callsign).toBe('');
    expect(progB.body.progress.completedRooms).toEqual({});

    expect(progC.body.progress.uid).toBe('uid-account-c');
    expect(progC.body.progress.callsign).toBe('');
    expect(progC.body.progress.completedRooms).toEqual({});

    const startB2 = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer token-b');
    expect(startB2.status).toBe(403);

    // Account A generates a Dynamic Challenge and saves an investigation draft
    const genA = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-a')
      .send({ difficulty: 'Easy' });
    expect(genA.status).toBe(200);
    const challengeAId = genA.body.challengeId;
    expect(challengeAId).toBeTruthy();

    const draftA = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeAId}/draft`)
      .set('Authorization', 'Bearer token-a')
      .send({
        answer: 'Account A private hypothesis',
        answerFormat: 'selection',
        notes: 'Account A private notes',
        bookmarkedEvidenceIds: ['ev-1'],
        markedLines: {},
      });
    expect(draftA.status).toBe(200);

    // Account B and C cannot list, resume, or overwrite Account A's challenge/draft
    const libB = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer token-b');
    expect(libB.status).toBe(200);
    expect(libB.body.items).toHaveLength(0);

    const crossDraftB = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeAId}/draft`)
      .set('Authorization', 'Bearer token-b')
      .send({
        answer: 'Cross account overwrite',
        answerFormat: 'selection',
        notes: '',
        bookmarkedEvidenceIds: [],
        markedLines: {},
      });
    expect(crossDraftB.status).toBe(403);

    const crossResumeC = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeAId}/resume`)
      .set('Authorization', 'Bearer token-c');
    expect(crossResumeC.status).toBe(403);

    // Leaderboard only ranks Account A
    const lbRes = await request(app).get('/api/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.entries).toHaveLength(1);
    expect(lbRes.body.entries[0].uid).toBe('uid-account-a');
  });

  it('enforces one-time guestSnapshotId claiming across accounts and marks imported rooms unverified', async () => {
    const { app } = await buildTestEnv();

    const guestPayload = {
      guestSnapshotId: 'gs_browser_snapshot_01',
      callsign: 'GuestRunner',
      completedRooms: {
        '1': { elapsedSeconds: 45, hintsUsed: 0, mistakes: 0, bestScore: 1000, outcome: 'solved' },
        '2': { elapsedSeconds: 80, hintsUsed: 1, mistakes: 0, bestScore: 1025, outcome: 'solved' },
      },
      readIntelIds: ['intel-01'],
    };

    // Account A claims the guest snapshot once
    const claimA = await request(app)
      .post('/api/account/migrate-progress')
      .set('Authorization', 'Bearer token-a')
      .send(guestPayload);
    expect(claimA.status).toBe(200);
    expect(claimA.body.importedRoomsCount).toBe(2);
    expect(claimA.body.progress.completedRooms['1'].verified).toBe(false);
    expect(claimA.body.progress.completedRooms['2'].verified).toBe(false);

    // Unverified imported rooms MUST NOT enter the competitive verified leaderboard
    const lbAfterA = await request(app).get('/api/leaderboard');
    expect(lbAfterA.body.entries).toHaveLength(0);

    // Account B & C cannot claim the same guest snapshot ID (409 conflict)
    const claimB = await request(app)
      .post('/api/account/migrate-progress')
      .set('Authorization', 'Bearer token-b')
      .send(guestPayload);
    expect(claimB.status).toBe(409);
    expect(claimB.body.errorCode).toBe('guest_snapshot_already_claimed');

    const progB = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-b');
    expect(progB.body.progress.completedRooms).toEqual({});
    expect(progB.body.progress.migratedLocalAt).toBeNull();
  });

  it('audits and remediates contaminated unverified accounts while preserving 100% of verified rooms and verified leaderboard entries', async () => {
    const dataDir = createTempDir();
    tempDirs.push(dataDir);

    // Seed realistic pre-fix contaminated disk data matching observed incident
    fs.writeFileSync(
      path.join(dataDir, 'users-progress.json'),
      JSON.stringify(
        [
          {
            uid: 'uid-account-a',
            callsign: 'ContaminatedAlice',
            completedRooms: {
              '1': {
                roomId: 1,
                bestScore: 1000,
                bestTimeSeconds: 60,
                hintsUsed: 0,
                attempts: 1,
                evaluatedAttempts: 1,
                outcome: 'solved',
                firstAttemptSuccess: true,
                forfeited: false,
                completedAt: '2026-12-12T17:20:45.401Z',
                verified: false,
              },
              '2': {
                roomId: 2,
                bestScore: 1100,
                bestTimeSeconds: 90,
                hintsUsed: 0,
                attempts: 1,
                evaluatedAttempts: 1,
                outcome: 'solved',
                firstAttemptSuccess: true,
                forfeited: false,
                completedAt: '2026-12-12T17:20:46.000Z',
                verified: false,
              },
            },
            unlockedAchievements: ['first_breach', 'hash_whisperer'],
            readIntelIds: ['intel-01'],
            migratedLocalAt: '2026-12-12T21:12:05.430Z',
            updatedAt: '2026-12-12T21:12:05.430Z',
          },
          {
            uid: 'uid-account-b',
            callsign: 'VerifiedBob',
            completedRooms: {
              '1': {
                roomId: 1,
                bestScore: 960,
                bestTimeSeconds: 32,
                hintsUsed: 0,
                attempts: 1,
                evaluatedAttempts: 2,
                outcome: 'solved',
                firstAttemptSuccess: false,
                forfeited: false,
                completedAt: '2026-12-13T00:28:38.851Z',
                verified: true,
              },
            },
            unlockedAchievements: ['first_breach'],
            readIntelIds: ['intel-01'],
            migratedLocalAt: null,
            updatedAt: '2026-12-13T00:28:38.912Z',
          },
        ],
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(dataDir, 'verified-leaderboard.json'),
      JSON.stringify(
        [
          {
            uid: 'uid-account-b',
            callsign: 'VerifiedBob',
            score: 960,
            roomsCleared: 1,
            roomsCompleted: 1,
            unsuccessfulRooms: 0,
            firstAttemptSolves: 0,
            totalTimeSeconds: 32,
            hintsUsed: 0,
            achievementsUnlocked: 1,
            updatedAt: '2026-12-13T00:28:38.853Z',
            verified: true,
          },
        ],
        null,
        2
      )
    );

    const { app } = await buildTestEnv(dataDir);

    // Operator auth gate
    expect((await request(app).get('/api/admin/isolation/audit')).status).toBe(401);
    expect(
      (await request(app).get('/api/admin/isolation/audit').set('Authorization', 'Bearer token-a')).status
    ).toBe(403);

    // Audit via verified admin email Bearer token
    const auditRes = await request(app)
      .get('/api/admin/isolation/audit')
      .set('Authorization', 'Bearer token-admin');
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.contaminatedAccountsCount).toBe(1);
    expect(auditRes.body.verifiedProtectedAccountsCount).toBe(1);

    const aliceAudit = auditRes.body.accounts.find((a: { uid: string }) => a.uid === 'uid-account-a');
    expect(aliceAudit.anomalyFlags).toContain('unverified_migrated_rooms');
    expect(aliceAudit.unverifiedRoomIds).toEqual([1, 2]);

    // Dry-run does not mutate storage
    const dryRunRes = await request(app)
      .post('/api/admin/isolation/remediate')
      .set('x-metrics-token', 'operator-secret-token-123')
      .send({ dryRun: true });
    expect(dryRunRes.status).toBe(200);
    expect(dryRunRes.body.dryRun).toBe(true);
    expect(dryRunRes.body.accountsModified).toBe(1);
    expect(dryRunRes.body.totalUnverifiedRoomsStripped).toBe(2);
    expect(dryRunRes.body.totalVerifiedRoomsPreserved).toBe(1);

    const aliceBefore = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-a');
    expect(Object.keys(aliceBefore.body.progress.completedRooms)).toEqual(['1', '2']);

    // Execute remediation
    const liveRes = await request(app)
      .post('/api/admin/isolation/remediate')
      .set('x-metrics-token', 'operator-secret-token-123')
      .send({ dryRun: false });
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.dryRun).toBe(false);
    expect(liveRes.body.accountsModified).toBe(1);
    expect(liveRes.body.totalUnverifiedRoomsStripped).toBe(2);
    expect(liveRes.body.totalVerifiedRoomsPreserved).toBe(1);

    // Contaminated unverified rooms & stale achievements stripped from Account A
    const aliceAfter = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-a');
    expect(aliceAfter.body.progress.completedRooms).toEqual({});
    expect(aliceAfter.body.progress.unlockedAchievements).toEqual([]);
    expect(aliceAfter.body.progress.migratedLocalAt).toBeNull();

    // Verified Account B & its verified leaderboard record remain 100% intact
    const bobAfter = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer token-b');
    expect(bobAfter.body.progress.completedRooms['1'].verified).toBe(true);
    expect(bobAfter.body.progress.completedRooms['1'].bestScore).toBe(960);
    expect(bobAfter.body.progress.unlockedAchievements).toEqual(['first_breach']);

    const lbAfter = await request(app).get('/api/leaderboard');
    expect(lbAfter.body.entries).toHaveLength(1);
    expect(lbAfter.body.entries[0].uid).toBe('uid-account-b');
    expect(lbAfter.body.entries[0].score).toBe(960);
  });
});
