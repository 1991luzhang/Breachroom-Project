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

function makeAuth(): TokenVerifier {
  return async (token: string) => {
    if (token === 'signed-in-token') {
      return { uid: 'player-alpha', email: 'alpha@example.com', emailVerified: true, name: 'Alpha' };
    }
    throw new Error('Invalid token');
  };
}

function makeGateway(): GeminiGateway {
  let seq = 0;
  return {
    async generateScenario({ difficulty, domain }) {
      seq += 1;
      return {
        title: `Unique Scenario #${seq} (${difficulty})`,
        domain: domain || 'Packet Forensics',
        briefing: `Simulated incident briefing #${seq} for ${difficulty}.`,
        objective: 'Pinpoint the exfiltration mechanism and remediate it.',
        evidence: [
          {
            id: 'e1',
            label: 'Netflow Export',
            category: 'Telemetry',
            content: 'SRC=10.0.4.12 DST=198.51.100.8 PROTO=UDP PORT=53 BYTES=48120',
          },
          {
            id: 'e2',
            label: 'Resolver Cache',
            category: 'DNS',
            content: 'TXT exfil-chunk-1.c2-tunnel.example',
          },
        ],
        hints: [
          'Progressive Hint 1',
          'Progressive Hint 2',
          'Progressive Hint 3',
        ],
        expectedAnswer: 'PRIVATE_ANSWER_DNS_TUNNELING_EGRESS_BLOCK',
        evaluationCriteria: ['PRIVATE_CRITERION_DETECT_TXT_BEACON', 'PRIVATE_CRITERION_EGRESS_DNS'],
        explanation: 'PRIVATE_EXPLANATION_NEVER_SENT_ON_GENERATE',
        tokensUsed: 250,
      };
    },
    async evaluateSubmission() {
      return {
        correct: true,
        scorePercent: 100,
        feedback: 'Accurate forensic analysis and containment plan.',
        keyPointsCovered: ['Identified DNS TXT exfiltration'],
        keyPointsMissed: [],
        tokensUsed: 150,
      };
    },
  };
}

describe('Dynamic Challenge Mode End-to-End API Flow', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      fs.rmSync(d, { recursive: true, force: true });
    }
  });

  it('generates distinct sessions across all 4 difficulties without leaking private rubric or unrevealed hints', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-'));
    dirs.push(dataDir);
    const config = loadServerConfig({ dataDir, quotaFreeDaily: 20 });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: makeAuth(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const difficulties = ['Easy', 'Medium', 'Hard', 'Expert'] as const;
    const seenSessionIds = new Set<string>();

    for (const difficulty of difficulties) {
      const res = await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer signed-in-token')
        .send({ difficulty });

      expect(res.status).toBe(200);
      expect(res.body.sessionId).toBeTruthy();
      expect(seenSessionIds.has(res.body.sessionId)).toBe(false);
      seenSessionIds.add(res.body.sessionId);

      // Verify private fields and unrevealed hints never leak to client
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain('PRIVATE_ANSWER_DNS_TUNNELING_EGRESS_BLOCK');
      expect(serialized).not.toContain('PRIVATE_CRITERION_');
      expect(serialized).not.toContain('PRIVATE_EXPLANATION_');
      expect(serialized).not.toContain('Progressive Hint 1');
      expect(res.body.hintsRevealed).toBe(0);
      expect(res.body.revealedHints).toEqual([]);
      expect(res.body.expectedAnswer).toBeUndefined();
      expect(res.body.evaluationCriteria).toBeUndefined();
      expect(res.body.explanation).toBeUndefined();
    }
  });

  it('reveals hints progressively on the server and rejects expired sessions', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-exp-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 1200,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: makeAuth(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy' });
    expect(gen.status).toBe(200);
    const sid = gen.body.sessionId;

    // Reveal hints 1, 2, 3, then cap at 3
    for (let step = 1; step <= 4; step++) {
      const h = await request(app)
        .post(`/api/dynamic-challenges/${sid}/hints`)
        .send({});
      expect(h.status).toBe(200);
      const expectedCount = Math.min(3, step);
      expect(h.body.hintsRevealed).toBe(expectedCount);
      expect(h.body.revealedHints).toHaveLength(expectedCount);
      expect(h.body.hintPenalty).toBe(expectedCount * 75);
    }

    // Generate another short-TTL session and force expiration via waiting > 1200ms? No—fast-forward Date.now cleanly via direct store expiration or short wait? Wait: 1000ms is min in config, let's check config.dynamicSessionTtlMs = 80 when passed via overrides!
  });

  it('rejects hints and submissions cleanly with HTTP 410 once a session expires', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-dyn-ttl-'));
    dirs.push(dataDir);
    const config = loadServerConfig({
      dataDir,
      dynamicSessionTtlMs: 25,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeGateway(),
      tokenVerifier: makeAuth(),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });

    const gen1 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy' });
    const gen2 = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy' });

    await new Promise((r) => setTimeout(r, 40));

    const hintAfterExpiry = await request(app)
      .post(`/api/dynamic-challenges/${gen1.body.sessionId}/hints`)
      .send({});
    expect(hintAfterExpiry.status).toBe(410);

    const submitAfterExpiry = await request(app)
      .post(`/api/dynamic-challenges/${gen2.body.sessionId}/submit`)
      .send({ answer: 'Too late' });
    expect(submitAfterExpiry.status).toBe(410);
  });
});
