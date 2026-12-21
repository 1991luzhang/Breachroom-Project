import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import { eligibleRequest as request } from '../helpers/eligibilityTestHelper';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { loadServerConfig } from '../../server/config';
import type { GeminiGateway } from '../../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../../server/logger';
import { LocalAtomicStore } from '../../server/store';
import {
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  openManagedStream,
  TimeoutError,
} from '../../src/utils/fetchWithTimeout';
import {
  mergeCampaignSummaryMonotonically,
  mergeSavedChallengeDocMonotonically,
} from '../../src/utils/firestoreSync';
import { mergeAcademyProgressAuthoritatively } from '../../src/utils/academySync';
import { createEmptyAcademyProgress } from '../../shared/academy';
import type { FeedbackMailer } from '../../server/feedback';
import type { DynamicChallengeEvaluation } from '../../src/types/game';
import {
  SAMPLE_CORRECT_DYNAMIC_ANSWERS,
  SAMPLE_DYNAMIC_SELECTION_FIELDS,
  SAMPLE_DYNAMIC_SELECTION_RULES,
} from '../helpers/dynamicSelectionFixture';

const tempDirs: string[] = [];
const openServers: http.Server[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-postqa-'));
  tempDirs.push(dir);
  return dir;
}

async function startFaultServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<string> {
  const server = http.createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => {
      srv.closeAllConnections?.();
      srv.close(() => resolve());
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeValidScenario(titleSuffix = 'Primary') {
  return {
    incidentId: `INC-IDEMP-${titleSuffix}`,
    environment: 'Enterprise Dual-Homed Edge & Core SOC',
    severity: 'High' as const,
    title: `Perimeter ACL & AAA Fallback Audit (${titleSuffix})`,
    domain: 'Firewall ACL and Rule-Order Security',
    briefing:
      'During a scheduled change window, external probes reached VTY management on EDGE-R1 after a shadowed permit rule and insecure AAA fallback were pushed.',
    objective:
      'Identify the shadowed ACL entry, insecure AAA fallback, compromised source IP, and safe remediation steps.',
    evidence: [
      {
        id: 'ev-config',
        label: 'EDGE-R1 Running Config',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config' as const,
        content: [
          'hostname EDGE-R1',
          'aaa new-model',
          'aaa authentication login default group tacacs+ none',
          'ip access-list extended WAN-IN',
          ' 10 permit tcp any any eq 22',
          ' 20 deny ip any any log',
        ].join('\n'),
      },
      {
        id: 'ev-syslog',
        label: 'EDGE-R1 Syslog',
        category: 'Syslog',
        formatHint: 'syslog' as const,
        content:
          '2026-12-13T10:15:30Z EDGE-R1 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ops_temp] [Source: 198.51.100.22] [method: none]',
      },
    ],
    hints: [
      'Inspect line 3 of ev-config for authentication fallback behavior.',
      'Check sequence 10 in WAN-IN for exposed SSH.',
      'Correlate source IP 198.51.100.22 with method: none in ev-syslog.',
    ] as [string, string, string],
    expectedAnswer:
      'WAN-IN seq 10 permits SSH from any source and AAA login falls back to none, letting 198.51.100.22 log in without authentication. Replace none with local and restrict SSH to management jump hosts.',
    evaluationCriteria: [
      'Identify AAA none fallback in ev-config',
      'Identify overly broad TCP/22 permit in WAN-IN',
      'Identify source IP 198.51.100.22',
      'Provide safe remediation replacing none with local and restricting SSH',
    ],
    explanation:
      'External SSH access combined with AAA none fallback enabled unauthenticated VTY login from 198.51.100.22.',
    incidentSummary:
      'Unrestricted SSH permit plus tacacs+ none fallback allowed unauthenticated login.',
    rootCause:
      'WAN-IN seq 10 permits TCP/22 from any source and aaa authentication login default falls back to none.',
    supportingEvidence: [
      {
        artifactId: 'ev-config',
        artifactLabel: 'EDGE-R1 Running Config',
        excerpt: 'aaa authentication login default group tacacs+ none',
        finding: 'Allows passwordless login when TACACS+ is unreachable.',
        supportsConclusion: 'Allows passwordless login when TACACS+ is unreachable.',
      },
      {
        artifactId: 'ev-syslog',
        artifactLabel: 'EDGE-R1 Syslog',
        excerpt: 'Source: 198.51.100.22 method: none',
        finding: 'Confirms exploitation of the none fallback.',
        supportsConclusion: 'Confirms exploitation of the none fallback.',
      },
    ],
    containmentSteps: ['Terminate active VTY sessions from 198.51.100.22'],
    remediationSteps: [
      'Replace none with local in aaa authentication login default group tacacs+ local',
      'Restrict WAN-IN seq 10 to management jump-host CIDR only',
    ],
    verificationSteps: ['Verify SSH from untrusted hosts is denied and logged'],
    recommendedReportSections: ['Root Cause', 'Evidence', 'Remediation'],
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
    gradingRules: SAMPLE_DYNAMIC_SELECTION_RULES,
    tokensUsed: 120,
    modelUsed: 'gemini-2.5-flash',
  };
}

function makeFakeGateway(overrides: Partial<GeminiGateway> = {}): GeminiGateway {
  return {
    generateScenario: vi.fn(async () => makeValidScenario()),
    ...overrides,
  } as unknown as GeminiGateway;
}

describe('BUG-09: Complete Request Timeout Coverage (Headers, Body, Stalled JSON, SSE Inactivity & Overall)', () => {
  it('aborts cleanly with phase="headers" when server never sends response headers', async () => {
    const baseUrl = await startFaultServer((_req, _res) => {
      // Intentionally hang before writeHead
    });

    await expect(
      fetchJsonWithTimeout(`${baseUrl}/hang-headers`, { timeoutMs: 120 })
    ).rejects.toMatchObject({
      name: 'TimeoutError',
      phase: 'headers',
    });
  });

  it('aborts cleanly with phase="body" when server sends 200 headers immediately then stalls body forever', async () => {
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.flushHeaders();
      // Never write or end body
    });

    const started = Date.now();
    await expect(
      fetchJsonWithTimeout(`${baseUrl}/stalled-body`, { timeoutMs: 150 })
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof TimeoutError && err.phase === 'body';
    });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('aborts cleanly with phase="body" when server sends partial JSON then stalls forever', async () => {
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.write('{"partial": tru');
      // Stall without closing
    });

    await expect(
      fetchTextWithTimeout(`${baseUrl}/partial-json`, { timeoutMs: 150 })
    ).rejects.toMatchObject({
      name: 'TimeoutError',
      phase: 'body',
    });
  });

  it('returns parseError cleanly (without hanging or throwing SyntaxError) when malformed JSON closes normally', async () => {
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"broken": [1, 2');
    });

    const result = await fetchJsonWithTimeout(`${baseUrl}/malformed`, { timeoutMs: 1000 });
    expect(result.response.status).toBe(200);
    expect(result.data).toBeNull();
    expect(result.parseError).toBeInstanceOf(Error);
  });

  it('enforces SSE inactivityTimeoutMs when stream sends one event then stalls mid-stream', async () => {
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      });
      res.write('event: progress\ndata: {"stage":"start"}\n\n');
      // Stall mid-stream forever
    });

    const managed = await openManagedStream(
      `${baseUrl}/sse-stall`,
      {},
      {
        headerTimeoutMs: 500,
        inactivityTimeoutMs: 160,
        overallTimeoutMs: 2000,
      }
    );

    try {
      const first = await managed.readNext();
      expect(first.done).toBe(false);
      await expect(managed.readNext()).rejects.toMatchObject({
        name: 'TimeoutError',
        phase: 'stream_inactivity',
      });
    } finally {
      managed.cleanup();
    }
  });

  it('enforces overallTimeoutMs even when SSE stream dribbles continuous keepalive chunks', async () => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      timer = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': keepalive\n\n');
        }
      }, 40);
      res.on('close', () => {
        if (timer) clearInterval(timer);
      });
    });

    const managed = await openManagedStream(
      `${baseUrl}/sse-drip`,
      {},
      {
        headerTimeoutMs: 500,
        inactivityTimeoutMs: 500,
        overallTimeoutMs: 220,
      }
    );

    try {
      await expect(
        (async () => {
          while (true) {
            const chunk = await managed.readNext();
            if (chunk.done) break;
          }
        })()
      ).rejects.toMatchObject({
        name: 'TimeoutError',
        phase: 'stream_total',
      });
    } finally {
      managed.cleanup();
      if (timer) clearInterval(timer);
    }
  });

  it('aborts cleanly with AbortError when caller cancels mid-stream', async () => {
    const baseUrl = await startFaultServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: progress\ndata: {"stage":"init"}\n\n');
    });

    const ac = new AbortController();
    const managed = await openManagedStream(
      `${baseUrl}/sse-cancel`,
      {},
      {
        signal: ac.signal,
        headerTimeoutMs: 1000,
        inactivityTimeoutMs: 2000,
        overallTimeoutMs: 5000,
      }
    );

    try {
      const first = await managed.readNext();
      expect(first.done).toBe(false);
      setTimeout(() => ac.abort(), 40);
      await expect(managed.readNext()).rejects.toSatisfy(
        (err: unknown) => err instanceof Error && err.name === 'AbortError'
      );
    } finally {
      managed.cleanup();
    }
  });
});

describe('BUG-10 & BUG-11: Server-Side Idempotency, In-Flight Deduplication & Campaign Hint Idempotency', () => {
  async function buildTestApp(options: {
    gateway?: GeminiGateway;
    feedbackMailer?: FeedbackMailer;
  } = {}) {
    const dir = createTempDir();
    const config = loadServerConfig({
      nodeEnv: 'test',
      geminiApiKey: 'test-key',
      dataDir: dir,
      firestoreAdminEnabled: false,
      allowLocalPersistenceInProduction: true,
      poolAutoReplenishEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    const gateway = options.gateway ?? makeFakeGateway();
    const tokenVerifier = vi.fn(async (token: string) => ({
      uid: `uid-${token}`,
      email: `${token}@example.com`,
      emailVerified: true,
      name: `User ${token}`,
    }));
    const { app } = await createApp({
      config,
      store,
      tokenVerifier,
      gemini: gateway,
      feedbackMailer: options.feedbackMailer ?? {
        providerName: 'custom',
        isConfigured: () => true,
        send: vi.fn(async () => ({
          accepted: true as const,
          delivered: true,
          provider: 'custom' as const,
          messageId: '<msg-idemp-1@breachroom.test>',
        })),
      },
      logger: new StructuredLogger(false),
      metrics: new MetricsRegistry(),
    });
    return { app, store, gateway };
  }

  it('replays committed dynamic challenge generation on retry with same X-Idempotency-Key without double-charging quota or calling Gemini twice', async () => {
    const gateway = makeFakeGateway();
    const { app } = await buildTestApp({ gateway });
    const idempKey = 'dgen_retry_key_12345678';

    const first = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer alice')
      .set('X-Idempotency-Key', idempKey)
      .send({ difficulty: 'Easy', forceFresh: true });

    expect(first.status).toBe(200);
    expect(first.body.sessionId).toBeTruthy();

    const second = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer alice')
      .set('X-Idempotency-Key', idempKey)
      .send({ difficulty: 'Easy', forceFresh: true });

    expect(second.status).toBe(200);
    expect(second.headers['x-idempotent-replay']).toBe('true');
    expect(second.body.sessionId).toBe(first.body.sessionId);
    expect(second.body.challengeId).toBe(first.body.challengeId);
    expect(gateway.generateScenario).toHaveBeenCalledTimes(1);

    const ent = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer alice');
    expect(ent.status).toBe(200);
    expect(ent.body.dailyUsed).toBe(1);
  });

  it('replays committed dynamic submit, hints, and give-up on retry with same X-Idempotency-Key without double-deducting attempts or hints', async () => {
    const gateway = makeFakeGateway();
    const { app } = await buildTestApp({ gateway });

    const gen = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer bob')
      .send({ difficulty: 'Easy', forceFresh: true });
    expect(gen.status).toBe(200);
    const sessionId = gen.body.sessionId as string;

    // 1) Hint idempotency: retry with same key keeps hintsRevealed = 1 (not 2!)
    const hintKey = 'dhint_retry_key_12345678';
    const h1 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer bob')
      .set('X-Idempotency-Key', hintKey)
      .send({});
    const h2 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer bob')
      .set('X-Idempotency-Key', hintKey)
      .send({});
    expect(h1.status).toBe(200);
    expect(h2.status).toBe(200);
    expect(h2.headers['x-idempotent-replay']).toBe('true');
    expect(h1.body.hintsRevealed).toBe(1);
    expect(h2.body.hintsRevealed).toBe(1);

    // 2) Submit idempotency: retry with same key replays evaluation & completes deterministic grading ONLY ONCE
    const subKey = 'dsub_retry_key_12345678';
    const s1 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer bob')
      .set('X-Idempotency-Key', subKey)
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    const s2 = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer bob')
      .set('X-Idempotency-Key', subKey)
      .send({ answers: SAMPLE_CORRECT_DYNAMIC_ANSWERS });
    expect(s1.status).toBe(200);
    expect(s2.status).toBe(200);
    expect(s2.headers['x-idempotent-replay']).toBe('true');
    expect(s1.body.attemptsUsed).toBe(0);
    expect(s2.body.attemptsUsed).toBe(0);
    expect(s2.body.score).toBe(s1.body.score);
    expect('evaluateSubmission' in gateway).toBe(false);
  });

  it('keeps Campaign hints idempotent on duplicate X-Idempotency-Key and targetHintsRevealed, and prevents double attempt deduction on Campaign complete retry', async () => {
    const { app } = await buildTestApp();

    const start = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer carol')
      .send({});
    expect([200, 201]).toContain(start.status);
    const sessionId = start.body.sessionId as string;

    // Reveal hint 1 twice using targetHintsRevealed=1 (simulating accidental double-click / retry)
    const ch1 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/hints`)
      .set('Authorization', 'Bearer carol')
      .set('X-Idempotency-Key', 'chint_key_1_12345678')
      .send({ targetHintsRevealed: 1 });
    const ch2 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/hints`)
      .set('Authorization', 'Bearer carol')
      .set('X-Idempotency-Key', 'chint_key_2_12345678')
      .send({ targetHintsRevealed: 1 });
    expect(ch1.status).toBe(200);
    expect(ch2.status).toBe(200);
    expect(ch1.body.hintsRevealed).toBe(1);
    expect(ch2.body.hintsRevealed).toBe(1);

    // Intentional hint 2 still works smoothly
    const ch3 = await request(app)
      .post(`/api/campaign/sessions/${sessionId}/hints`)
      .set('Authorization', 'Bearer carol')
      .set('X-Idempotency-Key', 'chint_key_3_12345678')
      .send({ targetHintsRevealed: 2 });
    expect(ch3.status).toBe(200);
    expect(ch3.body.hintsRevealed).toBe(2);

    // Campaign invalid submission (422) retried with SAME X-Idempotency-Key MUST NOT deduct a 2nd attempt!
    const badSubmitKey = 'ccomp_bad_retry_12345678';
    const fail1 = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer carol')
      .set('X-Idempotency-Key', badSubmitKey)
      .send({
        sessionId,
        solution: { phishingIds: ['wrong-id'], lookalikeDomain: 'wrong.example' },
      });
    const fail2 = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer carol')
      .set('X-Idempotency-Key', badSubmitKey)
      .send({
        sessionId,
        solution: { phishingIds: ['wrong-id'], lookalikeDomain: 'wrong.example' },
      });
    expect(fail1.status).toBe(422);
    expect(fail2.status).toBe(422);
    expect(fail2.headers['x-idempotent-replay']).toBe('true');
    expect(fail1.body.attemptsUsed).toBe(1);
    expect(fail2.body.attemptsUsed).toBe(1);
  });

  it('deduplicates feedback email delivery when retried with same X-Idempotency-Key after client timeout', async () => {
    const sendSpy = vi.fn(async () => ({
      accepted: true as const,
      delivered: true,
      provider: 'custom' as const,
      messageId: '<msg-once@breachroom.test>',
    }));
    const { app } = await buildTestApp({
      feedbackMailer: { providerName: 'custom', isConfigured: () => true, send: sendSpy },
    });
    const fbKey = 'fb_retry_key_12345678';
    const payload = {
      kind: 'feature',
      title: 'Offline packet export option',
      description: 'Testing feedback idempotency retry without duplicate mail delivery.',
      usefulness: 'Helps SOC analysts archive scrubbed pcaps for later study.',
      formElapsedMs: 3500,
    };

    const r1 = await request(app)
      .post('/api/feedback')
      .set('X-Idempotency-Key', fbKey)
      .send(payload);
    const r2 = await request(app)
      .post('/api/feedback')
      .set('X-Idempotency-Key', fbKey)
      .send(payload);

    expect([200, 201]).toContain(r1.status);
    expect(r2.status).toBe(r1.status);
    expect(r2.headers['x-idempotent-replay']).toBe('true');
    expect(r1.body.messageId).toBe(r2.body.messageId);
    expect(sendSpy).toHaveBeenCalledTimes(1);
  });

  it('releases in-flight server generation lock immediately when stream A is cancelled so Generate B succeeds without spurious 409', async () => {
    let callCount = 0;
    const releaseHolder: { fn?: () => void } = {};
    const gateway = makeFakeGateway({
      generateScenario: vi.fn(async () => {
        callCount += 1;
        if (callCount === 1) {
          await new Promise<void>((resolve) => {
            releaseHolder.fn = resolve;
          });
          return makeValidScenario('Late-A');
        }
        return makeValidScenario('Active-B');
      }),
    });
    const { app } = await buildTestApp({ gateway });
    const server = http.createServer(app);
    openServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;

    const confirmRes = await fetch(`http://127.0.0.1:${port}/api/eligibility/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer dave',
        'X-Eligibility-Transport': 'memory-fallback',
      },
      body: JSON.stringify({ confirmed: true, policyVersion: '2026-12-20-v1' }),
    });
    expect(confirmRes.status).toBe(200);
    const confirmBody = (await confirmRes.json()) as { token: string };

    // Start Stream A and abort it mid-flight
    const acA = new AbortController();
    const reqAPromise = fetch(`http://127.0.0.1:${port}/api/dynamic-challenges/generate-stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer dave',
        'X-Eligibility-Token': confirmBody.token,
      },
      body: JSON.stringify({ difficulty: 'Easy', forceFresh: true }),
      signal: acA.signal,
    }).catch(() => null);

    // Wait briefly so A enters generateScenario, then cancel A
    await new Promise((r) => setTimeout(r, 60));
    acA.abort();
    await reqAPromise;
    await new Promise((r) => setTimeout(r, 60));

    // Immediately start Generate B — MUST succeed (not 409!) even while A's backend promise is still pending
    const resB = await fetch(`http://127.0.0.1:${port}/api/dynamic-challenges/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer dave',
        'X-Eligibility-Token': confirmBody.token,
      },
      body: JSON.stringify({ difficulty: 'Easy', forceFresh: true }),
    });
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as { title: string };
    expect(bodyB.title).toContain('Active-B');

    // Let delayed A finish and verify it doesn't crash or throw
    releaseHolder.fn?.();
    await new Promise((r) => setTimeout(r, 40));
  });
});

describe('Concurrent Firestore Progress Monotonic Merge Guarantees', () => {
  it('never clobbers higher scores, completion flags, hints, or achievements under out-of-order concurrent writes', () => {
    const mergedCampaign = mergeCampaignSummaryMonotonically(
      {
        readIntelIds: ['intel-1', 'intel-2'],
        unlockedAchievements: ['first_blood', 'clean_sweep'],
        muted: false,
      },
      {
        readIntelIds: ['intel-2', 'intel-3'],
        unlockedAchievements: ['first_blood'],
        muted: true,
      }
    );
    expect(mergedCampaign.readIntelIds).toEqual(['intel-1', 'intel-2', 'intel-3']);
    expect(mergedCampaign.unlockedAchievements).toEqual(['first_blood', 'clean_sweep']);
    expect(mergedCampaign.muted).toBe(true);

    // Simulate stale unfinished tab writing after another tab already completed with score 940
    const mergedChallenge = mergeSavedChallengeDocMonotonically(
      {
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 940,
        bestScorePercent: 94,
        attemptsCount: 2,
        replayCount: 1,
        hintsRevealed: 2,
        revealedHints: ['Hint 1', 'Hint 2'],
        favorite: true,
        lastPlayedAt: '2026-12-13T12:05:00.000Z',
        completedAt: '2026-12-13T12:04:00.000Z',
      },
      {
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 400,
        bestScorePercent: 40,
        attemptsCount: 1,
        replayCount: 0,
        hintsRevealed: 1,
        revealedHints: ['Hint 1'],
        lastPlayedAt: '2026-12-13T12:01:00.000Z',
        completedAt: null,
      }
    );
    expect(mergedChallenge.status).toBe('completed');
    expect(mergedChallenge.solved).toBe(true);
    expect(mergedChallenge.solutionUnlocked).toBe(true);
    expect(mergedChallenge.bestScore).toBe(940);
    expect(mergedChallenge.attemptsCount).toBe(2);
    expect(mergedChallenge.hintsRevealed).toBe(2);
    expect(mergedChallenge.favorite).toBe(true);
    expect(mergedChallenge.lastPlayedAt).toBe('2026-12-13T12:05:00.000Z');

    // Academy authoritative monotonic merge across concurrent tabs
    const baseA = createEmptyAcademyProgress('aaa-01', 'aaa-tacacs-radius');
    const tabA = {
      ...baseA,
      status: 'completed' as const,
      completed: true,
      attemptsCount: 2,
      bestScorePercent: 95,
      revealedHintIndexes: [0],
      revealedHints: ['Hint 0'],
      updatedAt: '2026-12-13T12:00:00.000Z',
    };
    const tabB = {
      ...baseA,
      status: 'in_progress' as const,
      completed: false,
      attemptsCount: 1,
      bestScorePercent: 50,
      revealedHintIndexes: [0, 1],
      revealedHints: ['Hint 0', 'Hint 1'],
      updatedAt: '2026-12-13T12:02:00.000Z',
    };
    const mergedAcademy = mergeAcademyProgressAuthoritatively(tabA, tabB, 'uid-academy-merge');
    expect(mergedAcademy.completed).toBe(true);
    expect(mergedAcademy.status).toBe('completed');
    expect(mergedAcademy.bestScorePercent).toBe(95);
    expect(mergedAcademy.attemptsCount).toBe(2);
    expect(mergedAcademy.revealedHintIndexes).toEqual([0, 1]);
  });
});
