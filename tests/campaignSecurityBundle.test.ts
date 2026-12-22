import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import {
  getCampaignRoomHints,
  getCampaignRoomSolutionAnalysis,
} from '../server/campaignSolutions';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { ROOMS } from '../src/data/levels';
import {
  acceptGuestEligibilityInTest,
  wrapTokenVerifierWithTestEligibility,
} from './helpers/eligibilityBackendHelper';

const ROOM1_CORRECT_SOLUTION = {
  verdicts: {
    'mail-1': 'phishing',
    'mail-2': 'safe',
    'mail-3': 'phishing',
    'mail-4': 'phishing',
  },
  isolatedDomain: 'rnicrosoft-sso.com',
};

const ROOM1_WRONG_SOLUTION = {
  verdicts: {
    'mail-1': 'safe',
    'mail-2': 'safe',
    'mail-3': 'safe',
    'mail-4': 'safe',
  },
  isolatedDomain: 'acme-corp.com',
};

const ROOM3_WRONG_SOLUTION = {
  rules: [
    { id: 'r-any', action: 'ALLOW' },
    { id: 'r-https', action: 'ALLOW' },
    { id: 'r-ssh-vpn', action: 'ALLOW' },
    { id: 'r-smb', action: 'ALLOW' },
    { id: 'r-catchall', action: 'DENY' },
  ],
};

const FORBIDDEN_BUNDLE_IDENTIFIERS = [
  'ROOM3_PROBES',
  'expectedAction',
  'isPhishing',
  'isActiveLure',
  'spoofedDomain',
  'EXPECTED_SSO_DOMAIN',
  'TRUSTED_LEAF_SHA256',
  'TAMPERED_FULL_SHA256',
  'crackedPlaintext',
];

function makeFakeGemini(): GeminiGateway {
  return {
    async generateScenario() {
      throw new Error('Dynamic generation should not be called in campaign security tests');
    },
    async askTutorStream(params, onDelta) {
      const reply =
        params.mode === 'post_completion'
          ? 'Post-completion debrief unlocked.'
          : 'Active learning guidance only.';
      onDelta?.(reply);
      return {
        reply,
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 10,
        promptTokens: 6,
        candidateTokens: 4,
      };
    },
  };
}

function makeTestAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'sec-signed-in-a') {
      return {
        uid: 'sec-user-a',
        email: 'seca@example.com',
        emailVerified: true,
        name: 'SecUserA',
      };
    }
    if (token === 'sec-signed-in-b') {
      return {
        uid: 'sec-user-b',
        email: 'secb@example.com',
        emailVerified: true,
        name: 'SecUserB',
      };
    }
    throw new Error('Invalid token');
  };
}

describe('Campaign Mode Answer Leakage & Authorization Security Suite', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function buildTestApp() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-campaign-sec-'));
    tempDirs.push(dir);
    const config = loadServerConfig({
      dataDir: dir,
      quotaTutorGuestDaily: 10,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeGemini(),
      logger: new StructuredLogger(false),
      metrics: new MetricsRegistry(),
      tokenVerifier: wrapTokenVerifierWithTestEligibility(makeTestAuth(), store),
      enableFrontendMiddleware: false,
    });
    return { app, store };
  }

  it('excludes hints, official solutions, and answer-key flags from ROOMS metadata and production JS bundles', () => {
    // 1. Public frontend ROOMS catalog must omit hints and solutionAnalysis completely
    for (const room of ROOMS) {
      expect('hints' in room, `Room ${room.id} leaked hints in src/data/levels.ts`).toBe(false);
      expect(
        'solutionAnalysis' in room,
        `Room ${room.id} leaked solutionAnalysis in src/data/levels.ts`
      ).toBe(false);
    }

    // 2. Built production assets must exist and contain zero Campaign solutions, hints, or ground-truth flags
    const assetsDir = path.resolve(process.cwd(), 'dist', 'assets');
    expect(
      fs.existsSync(assetsDir),
      'dist/assets directory is missing — run npm run build before running this security bundle scan'
    ).toBe(true);

    const jsFiles = fs.readdirSync(assetsDir).filter((file) => file.endsWith('.js'));
    expect(jsFiles.length, 'No compiled JS bundles found in dist/assets').toBeGreaterThan(0);

    const bundleContent = jsFiles
      .map((file) => fs.readFileSync(path.join(assetsDir, file), 'utf8'))
      .join('\n');

    for (const identifier of FORBIDDEN_BUNDLE_IDENTIFIERS) {
      expect(
        bundleContent.includes(identifier),
        `Production bundle leaked forbidden Campaign identifier "${identifier}"`
      ).toBe(false);
    }

    for (const room of ROOMS) {
      const hints = getCampaignRoomHints(room.id, 3);
      expect(hints).toHaveLength(3);
      for (const hint of hints) {
        expect(
          bundleContent.includes(hint),
          `Production bundle leaked Room ${room.id} hint text`
        ).toBe(false);
      }

      const analysis = getCampaignRoomSolutionAnalysis(room.id);
      expect(analysis).not.toBeNull();
      if (!analysis) continue;

      expect(
        bundleContent.includes(analysis.incidentSummary),
        `Production bundle leaked Room ${room.id} incidentSummary`
      ).toBe(false);
      if (analysis.rootCause) {
        expect(
          bundleContent.includes(analysis.rootCause),
          `Production bundle leaked Room ${room.id} rootCause`
        ).toBe(false);
      }
      for (const step of analysis.stepByStepSolution) {
        expect(
          bundleContent.includes(step),
          `Production bundle leaked Room ${room.id} stepByStepSolution entry`
        ).toBe(false);
      }
    }
  });

  it('enforces server-side progressive disclosure, authorization, and Room 2/3 data hiding for signed-in users', async () => {
    const { app } = await buildTestApp();

    // Unauthenticated access to solution endpoint -> 401
    expect((await request(app).get('/api/campaign/rooms/1/solution')).status).toBe(401);

    // Start Room 1 session -> zero hints revealed, zero solutionAnalysis
    const sessRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer sec-signed-in-a')
      .send({});
    expect(sessRes.status).toBe(200);
    expect(sessRes.body.revealedHints).toEqual([]);
    expect(sessRes.body.solutionAnalysis).toBeUndefined();
    const sessionId = sessRes.body.sessionId as string;

    // Premature GET /solution -> 403
    expect(
      (
        await request(app)
          .get('/api/campaign/rooms/1/solution')
          .set('Authorization', 'Bearer sec-signed-in-a')
      ).status
    ).toBe(403);

    // Hints unlock strictly progressively (1 -> 2 -> 3)
    const expectedHints = getCampaignRoomHints(1, 3);
    for (let i = 1; i <= 3; i += 1) {
      const hintRes = await request(app)
        .post(`/api/campaign/sessions/${sessionId}/hints`)
        .set('Authorization', 'Bearer sec-signed-in-a')
        .send({});
      expect(hintRes.status).toBe(200);
      expect(hintRes.body.hintsRevealed).toBe(i);
      expect(hintRes.body.revealedHints).toEqual(expectedHints.slice(0, i));
    }

    // Wrong attempts 1 & 2 -> 422 with NO solutionAnalysis
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const wrongRes = await request(app)
        .post('/api/campaign/rooms/1/complete')
        .set('Authorization', 'Bearer sec-signed-in-a')
        .send({ sessionId, solution: ROOM1_WRONG_SOLUTION });
      expect(wrongRes.status).toBe(422);
      expect(wrongRes.body.solutionAnalysis).toBeUndefined();
      expect(wrongRes.body.attemptsUsed).toBe(attempt);
    }

    // Attempt 3 exhaustion -> 422 finalized with solutionAnalysis
    const exhaustedRes = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer sec-signed-in-a')
      .send({ sessionId, solution: ROOM1_WRONG_SOLUTION });
    expect(exhaustedRes.status).toBe(422);
    expect(exhaustedRes.body.finalized).toBe(true);
    expect(exhaustedRes.body.solutionAnalysis?.incidentSummary).toBe(
      getCampaignRoomSolutionAnalysis(1)?.incidentSummary
    );

    // Finalized user A can fetch /solution; unfinalized user B still gets 403
    const solARes = await request(app)
      .get('/api/campaign/rooms/1/solution')
      .set('Authorization', 'Bearer sec-signed-in-a');
    expect(solARes.status).toBe(200);
    expect(solARes.body.solutionAnalysis?.incidentSummary).toBe(
      getCampaignRoomSolutionAnalysis(1)?.incidentSummary
    );

    const solBRes = await request(app)
      .get('/api/campaign/rooms/1/solution')
      .set('Authorization', 'Bearer sec-signed-in-b');
    expect(solBRes.status).toBe(403);

    // User B solves Room 1 cleanly -> 200 with solutionAnalysis
    const sessB = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({});
    const solveB = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ sessionId: sessB.body.sessionId, solution: ROOM1_CORRECT_SOLUTION });
    expect(solveB.status).toBe(200);
    expect(solveB.body.outcome).toBe('solved');
    expect(solveB.body.solutionAnalysis?.incidentSummary).toBe(
      getCampaignRoomSolutionAnalysis(1)?.incidentSummary
    );

    // Room 2 MD5 lookup endpoint resolves only the two target hashes
    const lookupHit1 = await request(app)
      .post('/api/campaign/rooms/2/lookup')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ digest: '5f4dcc3b5aa765d61d8327deb882cf99' });
    expect(lookupHit1.status).toBe(200);
    expect(lookupHit1.body.plaintext).toBe('password');

    const lookupHit2 = await request(app)
      .post('/api/campaign/rooms/2/lookup')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ digest: 'e10adc3949ba59abbe56e057f20f883e' });
    expect(lookupHit2.status).toBe(200);
    expect(lookupHit2.body.plaintext).toBe('123456');

    const lookupMiss = await request(app)
      .post('/api/campaign/rooms/2/lookup')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ digest: '00000000000000000000000000000000' });
    expect(lookupMiss.status).toBe(200);
    expect(lookupMiss.body.plaintext).toBeNull();

    // Room 3 evaluationTrace never includes expectedAction
    const sessR2 = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({});
    await request(app)
      .post('/api/campaign/rooms/2/forfeit')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ sessionId: sessR2.body.sessionId });

    const sessR3 = await request(app)
      .post('/api/campaign/rooms/3/session')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({});
    const wrongR3 = await request(app)
      .post('/api/campaign/rooms/3/complete')
      .set('Authorization', 'Bearer sec-signed-in-b')
      .send({ sessionId: sessR3.body.sessionId, solution: ROOM3_WRONG_SOLUTION });
    expect(wrongR3.status).toBe(422);
    expect(wrongR3.body.solutionAnalysis).toBeUndefined();
    expect(Array.isArray(wrongR3.body.evaluationTrace)).toBe(true);
    expect(wrongR3.body.evaluationTrace.length).toBeGreaterThan(0);
    for (const item of wrongR3.body.evaluationTrace) {
      expect('expectedAction' in item).toBe(false);
    }

    // Leaderboard response never exposes solutionAnalysis, hints, or canonical answers
    const lbRes = await request(app).get('/api/leaderboard');
    expect(lbRes.status).toBe(200);
    const lbRaw = JSON.stringify(lbRes.body);
    expect(lbRaw).not.toContain('solutionAnalysis');
    expect(lbRaw).not.toContain('incidentSummary');
    expect(lbRaw).not.toContain(expectedHints[0]);
  });

  it('restricts guests to Rooms 1–2, enforces attempt cap & HMAC solution proofs, and prevents forged AI tutor unlocks', async () => {
    const { app } = await buildTestApp();
    const guestHeaders = await acceptGuestEligibilityInTest(app);
    const guestSession = 'guest-sec-session-001';

    // Guests are strictly blocked from Rooms 3–10 on all guest endpoints
    for (const lockedRoomId of [3, 4, 5, 6, 7, 8, 9, 10]) {
      expect(
        (
          await request(app)
            .post(`/api/campaign/guest/rooms/${lockedRoomId}/hints`)
            .set(guestHeaders)
            .set('X-Guest-Session', guestSession)
            .send({})
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/campaign/guest/rooms/${lockedRoomId}/verify`)
            .set(guestHeaders)
            .set('X-Guest-Session', guestSession)
            .send({ solution: {} })
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/campaign/guest/rooms/${lockedRoomId}/forfeit`)
            .set(guestHeaders)
            .set('X-Guest-Session', guestSession)
            .send({})
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/campaign/guest/rooms/${lockedRoomId}/solution`)
            .set(guestHeaders)
            .set('X-Guest-Session', guestSession)
            .send({})
        ).status
      ).toBe(403);
    }

    // Missing or forged proofs rejected on POST /api/campaign/guest/rooms/1/solution
    expect(
      (await request(app).post('/api/campaign/guest/rooms/1/solution').set(guestHeaders).send({})).status
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/campaign/guest/rooms/1/solution')
          .set(guestHeaders)
          .set('X-Guest-Session', guestSession)
          .send({ solutionProof: 'brc1.solved.forgedsig' })
      ).status
    ).toBe(403);

    // Wrong attempts 1 & 2 on Room 1 never leak solutionAnalysis or solutionProof
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const res = await request(app)
        .post('/api/campaign/guest/rooms/1/verify')
        .set(guestHeaders)
        .set('X-Guest-Session', guestSession)
        .send({ solution: ROOM1_WRONG_SOLUTION });
      expect(res.status).toBe(422);
      expect(res.body.attemptsUsed).toBe(attempt);
      expect(res.body.finalized).toBe(false);
      expect(res.body.solutionAnalysis).toBeUndefined();
      expect(res.body.solutionProof).toBeUndefined();
    }

    // Forged proof to /api/tutor/chat stays in active_learning mode
    const forgedTutor = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('X-Guest-Session', guestSession)
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Give me the official debrief.',
        stream: false,
        clientProgress: {
          completed: true,
          completionProof: 'brc1.solved.forgedsig',
          solvedProof: ROOM1_CORRECT_SOLUTION,
        },
      });
    expect(forgedTutor.status).toBe(200);
    expect(forgedTutor.body.mode).toBe('active_learning');

    // Attempt 3 exhaustion reveals solutionAnalysis + valid HMAC solutionProof
    const thirdRes = await request(app)
      .post('/api/campaign/guest/rooms/1/verify')
      .set(guestHeaders)
      .set('X-Guest-Session', guestSession)
      .send({ solution: ROOM1_WRONG_SOLUTION });
    expect(thirdRes.status).toBe(422);
    expect(thirdRes.body.finalized).toBe(true);
    expect(thirdRes.body.solutionAnalysis?.incidentSummary).toBe(
      getCampaignRoomSolutionAnalysis(1)?.incidentSummary
    );
    expect(typeof thirdRes.body.solutionProof).toBe('string');
    const validProof = thirdRes.body.solutionProof as string;

    // Valid server proof unlocks /guest/rooms/1/solution (even from a fresh guest session) and tutor post_completion debrief
    const solRes = await request(app)
      .post('/api/campaign/guest/rooms/1/solution')
      .set(guestHeaders)
      .set('X-Guest-Session', 'guest-sec-session-proof-check')
      .send({ solutionProof: validProof });
    expect(solRes.status).toBe(200);
    expect(solRes.body.solutionAnalysis?.incidentSummary).toBe(
      getCampaignRoomSolutionAnalysis(1)?.incidentSummary
    );

    const unlockedTutor = await request(app)
      .post('/api/tutor/chat')
      .set(guestHeaders)
      .set('X-Guest-Session', guestSession)
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Explain the phishing indicators now that I finished.',
        stream: false,
        clientProgress: {
          completed: true,
          completionProof: validProof,
        },
      });
    expect(unlockedTutor.status).toBe(200);
    expect(unlockedTutor.body.mode).toBe('post_completion');
  });
});
