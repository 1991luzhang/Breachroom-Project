import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { calculateCampaignRoomScore } from '../server/campaignSpecs';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from './helpers/dynamicSelectionFixture';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

const ROOM_1_VALID_SOLUTION = {
  verdicts: {
    'mail-1': 'phishing',
    'mail-2': 'safe',
    'mail-3': 'phishing',
    'mail-4': 'phishing',
  },
  isolatedDomain: 'rnicrosoft-sso.com',
};

function makeMultiUserAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'token-alpha') {
      return {
        uid: 'uid-alpha',
        email: 'alpha@example.com',
        emailVerified: true,
        name: 'Alpha_Ops',
      };
    }
    if (token === 'token-beta') {
      return {
        uid: 'uid-beta',
        email: 'beta@example.com',
        emailVerified: true,
        name: 'Beta_Ops',
      };
    }
    throw new Error('Invalid token');
  };
}

function makeFakeGateway(): GeminiGateway {
  return {
    async generateScenario({ difficulty, domain }) {
      return {
        title: `BGP Route Hijack Investigation (${difficulty})`,
        domain: domain || 'Routing Security and BGP',
        briefing: 'Edge router rtr-edge-01 began advertising unauthorized prefix 198.51.100.0/24.',
        objective: 'Identify the misconfigured prefix-list and provide safe remediation.',
        evidence: [
          {
            id: 'ev-1',
            label: 'Edge BGP Config',
            category: 'Router Configuration',
            formatHint: 'config',
            content:
              'router bgp 65100\n neighbor 203.0.113.1 remote-as 64512\n network 198.51.100.0 mask 255.255.255.0\n!',
          },
        ],
        hints: ['Review the outbound prefix-list on rtr-edge-01.', 'Check RPKI ROA validity.', 'Confirm BGP neighbor policy.'],
        expectedAnswer: 'Remove unauthorized network 198.51.100.0/24 and apply strict outbound prefix-list filtering.',
        evaluationCriteria: [
          'Identify unauthorized prefix 198.51.100.0/24 advertised by AS 65100',
          'Apply outbound prefix-list filtering and verify BGP advertised routes',
        ],
        explanation: 'An unvalidated BGP network statement advertised an unowned prefix.',
        stepByStepExplanation: ['Inspect router bgp 65100.', 'Verify outbound prefix-list.'],
        defensiveRecommendations: ['Enforce RPKI origin validation and strict outbound prefix-lists.'],
        investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
        gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
        tokensUsed: 110,
      };
    },
  };
}

describe('Unified Untimed Gameplay — Scoring, Leaderboard Integrity, Backward Compatibility & Session Recovery', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('computes campaign scores purely from accuracy, hints, and mistakes with zero speed bonus', () => {
    const fast = calculateCampaignRoomScore({ roomId: 1, elapsedSeconds: 5, hintsUsed: 0, mistakes: 0 });
    const slow = calculateCampaignRoomScore({ roomId: 1, elapsedSeconds: 3600, hintsUsed: 0, mistakes: 0 });
    const untimed = calculateCampaignRoomScore({ roomId: 1, hintsUsed: 0, mistakes: 0 });

    expect(fast).toBe(1000);
    expect(slow).toBe(1000);
    expect(untimed).toBe(1000);

    // Hint (-75) and mistake (-40) penalties still apply, floored at 250
    expect(calculateCampaignRoomScore({ roomId: 1, hintsUsed: 2, mistakes: 1 })).toBe(1000 - 150 - 40);
    expect(calculateCampaignRoomScore({ roomId: 1, hintsUsed: 10, mistakes: 20 })).toBe(250);
  });

  it('prevents campaign replays from inflating leaderboard points and ranks ties by fewest hints instead of elapsed time', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-untimed-lb-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeMultiUserAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    // Alpha completes Room 1 using 1 hint -> 925 pts (no speed bonus)
    const start1 = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alpha')
      .send({});
    expect(start1.status).toBe(200);
    const hintRes = await request(app)
      .post(`/api/campaign/sessions/${start1.body.sessionId}/hints`)
      .set('Authorization', 'Bearer token-alpha')
      .send({});
    expect(hintRes.status).toBe(200);

    const complete1 = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer token-alpha')
      .send({
        sessionId: start1.body.sessionId,
        solution: ROOM_1_VALID_SOLUTION,
        callsign: 'Alpha_Ops',
      });
    expect(complete1.status).toBe(200);
    expect(complete1.body.roomScore).toBe(925);
    expect(complete1.body.pointsAwarded).toBe(925);
    expect(complete1.body.isReplay).toBe(false);

    // Alpha replays Room 1 with 0 hints and 0 mistakes -> leaderboard score MUST remain locked at 925 (+0 pts)
    const replayStart = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alpha')
      .send({});
    expect(replayStart.status).toBe(200);

    const replayComplete = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer token-alpha')
      .send({
        sessionId: replayStart.body.sessionId,
        solution: ROOM_1_VALID_SOLUTION,
        callsign: 'Alpha_Ops',
      });
    expect(replayComplete.status).toBe(200);
    expect(replayComplete.body.isReplay).toBe(true);
    expect(replayComplete.body.pointsAwarded).toBe(0);
    expect(replayComplete.body.roomScore).toBe(925);
    expect(replayComplete.body.progress.completedRooms[1].bestScore).toBe(925);
    expect(replayComplete.body.progress.completedRooms[1].attempts).toBe(1);

    // Beta completes Room 1 with 0 hints and 0 mistakes -> 1000 pts, ranks ahead of Alpha on leaderboard
    const betaStart = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-beta')
      .send({});
    const betaComplete = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer token-beta')
      .send({
        sessionId: betaStart.body.sessionId,
        solution: ROOM_1_VALID_SOLUTION,
        callsign: 'Beta_Ops',
      });
    expect(betaComplete.status).toBe(200);
    expect(betaComplete.body.roomScore).toBe(1000);

    const lbRes = await request(app).get('/api/leaderboard');
    expect(lbRes.status).toBe(200);
    expect(lbRes.body.entries).toHaveLength(2);
    expect(lbRes.body.entries[0].callsign).toBe('Beta_Ops');
    expect(lbRes.body.entries[0].score).toBe(1000);
    expect(lbRes.body.entries[1].callsign).toBe('Alpha_Ops');
    expect(lbRes.body.entries[1].score).toBe(925);
  });

  it('preserves security session expiration (410) without losing progress or consuming attempts, and resumes seamlessly', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-untimed-ttl-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 30,
      campaignSessionTtlMs: 30,
      quotaFreeDaily: 5,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeMultiUserAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    // 1. Generate dynamic challenge (auto-saved to library)
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alpha')
      .send({ difficulty: 'Easy', domain: 'Routing Security and BGP' });
    expect(genRes.status).toBe(200);
    const expiredSessionId = genRes.body.sessionId as string;
    const challengeId = genRes.body.challengeId as string;
    expect(challengeId).toBeTruthy();

    // Save investigation draft (including legacy playMode & elapsedSeconds for backward compatibility check)
    const draftRes = await request(app)
      .put(`/api/dynamic-challenges/library/${challengeId}/draft`)
      .set('Authorization', 'Bearer token-alpha')
      .send({
        answer: 'Remove unauthorized BGP prefix 198.51.100.0/24 and apply outbound prefix-list.',
        selectedAnswers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
        notes: 'Verified router bgp 65100',
        playMode: 'timed',
        elapsedSeconds: 420,
      });
    expect(draftRes.status).toBe(200);

    // Wait for security session TTL to expire
    await new Promise((r) => setTimeout(r, 60));

    // Submitting against expired session returns 410 session_expired without consuming an attempt
    const expiredSubmit = await request(app)
      .post(`/api/dynamic-challenges/${expiredSessionId}/submit`)
      .set('Authorization', 'Bearer token-alpha')
      .send({
        answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS,
      });
    expect(expiredSubmit.status).toBe(410);
    expect(expiredSubmit.body.errorCode).toBe('session_expired');
    expect(expiredSubmit.body.attemptConsumed).toBe(false);
    expect(expiredSubmit.body.answerPreserved).toBe(true);

    // Resuming saved challenge creates a fresh active session while preserving saved draft and 0 attempts used
    const resumeRes = await request(app)
      .post(`/api/dynamic-challenges/library/${challengeId}/resume`)
      .set('Authorization', 'Bearer token-alpha')
      .send({});
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.body.challenge.sessionId).not.toBe(expiredSessionId);
    expect(resumeRes.body.challenge.attemptsUsed).toBe(0);
    expect(resumeRes.body.draftState.answer).toContain('198.51.100.0/24');
    expect(resumeRes.body.draftState.selectedAnswers).toEqual(SAMPLE_CORRECT_DYNAMIC_ANSWERS);
    expect(resumeRes.body.draftState.notes).toBe('Verified router bgp 65100');

    // Submitting on the fresh resumed session succeeds cleanly
    const freshSubmit = await request(app)
      .post(`/api/dynamic-challenges/${resumeRes.body.challenge.sessionId}/submit`)
      .set('Authorization', 'Bearer token-alpha')
      .send({
        answers: resumeRes.body.draftState.selectedAnswers,
      });
    expect(freshSubmit.status).toBe(200);
    expect(freshSubmit.body.correct).toBe(true);
    expect(freshSubmit.body.attemptsUsed).toBe(0);

    // 2. Campaign security session TTL still returns 410 session_expired
    const campStart = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-beta')
      .send({});
    expect(campStart.status).toBe(200);

    await new Promise((r) => setTimeout(r, 60));

    const campExpired = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer token-beta')
      .send({
        sessionId: campStart.body.sessionId,
        solution: ROOM_1_VALID_SOLUTION,
      });
    expect(campExpired.status).toBe(410);
    expect(campExpired.body.errorCode).toBe('session_expired');
  });

  it('migrates both historical timed and new untimed local progress cleanly without speed bonuses', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-untimed-mig-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGateway(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeMultiUserAuth(), store),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const migrateRes = await request(app)
      .post('/api/account/migrate-progress')
      .set('Authorization', 'Bearer token-alpha')
      .send({
        callsign: 'Legacy_Responder',
        completedRooms: {
          1: {
            roomId: 1,
            bestScore: 1250, // Historical inflated/timed local score should be normalized server-side
            bestTimeSeconds: 45,
            hintsUsed: 1,
            attempts: 1,
            completedAt: '2026-10-01T12:00:00Z',
          },
          2: {
            roomId: 2,
            bestScore: 1100,
            hintsUsed: 0, // No bestTimeSeconds provided (new untimed record)
            attempts: 1,
            completedAt: '2026-12-12T12:00:00Z',
          },
        },
        readIntelIds: ['intel-1'],
      });
    expect(migrateRes.status).toBe(200);
    expect(migrateRes.body.importedRoomsCount).toBe(2);
    // Room 1: basePoints 1000 - 1 hint (75) = 925 (no speed bonus)
    expect(migrateRes.body.progress.completedRooms[1].bestScore).toBe(925);
    // Room 2: basePoints 1100 - 0 hints = 1100
    expect(migrateRes.body.progress.completedRooms[2].bestScore).toBe(1100);
  });
});
