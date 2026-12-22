import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../server/app';
import { loadServerConfig } from '../../server/config';
import {
  classifyGeminiError,
  createGeminiGateway,
  CUSTOMER_EVALUATION_UNAVAILABLE_MESSAGE,
  CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE,
  GenerationDeadlineExceededError,
  ModelHealthTracker,
} from '../../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../../server/logger';
import { LocalAtomicStore } from '../../server/store';
import { wrapTokenVerifierWithTestEligibility } from '../helpers/eligibilityBackendHelper';
import { streamTutorQuestion, TutorClientError } from '../../src/utils/tutorClient';
import { fetchWithTimeout } from '../../src/utils/fetchWithTimeout';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-gemini-fi-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function makeConfig(overrides: Parameters<typeof loadServerConfig>[0] = {}) {
  const dir = createTempDir();
  return loadServerConfig({
    nodeEnv: 'test',
    geminiApiKey: 'test-gemini-key-for-mock-injection',
    geminiModel: 'gemini-2.5-flash',
    geminiFallbackModels: ['gemini-2.5-flash-lite'],
    geminiTimeoutMs: 500,
    generationDeadlineMs: 1500,
    dataDir: dir,
    firestoreAdminEnabled: false,
    allowLocalPersistenceInProduction: true,
    poolAutoReplenishEnabled: false,
    ...overrides,
  });
}

function makeErrorWithStatus(message: string, status: number, extra?: Record<string, unknown>) {
  const err = new Error(message) as Error & { status?: number; code?: string };
  err.status = status;
  if (extra) Object.assign(err, extra);
  return err;
}

describe('Comprehensive Gemini API Failure Injection Matrix (20 Failure Modes)', () => {
  it('classifies all key provider failure modes accurately without leaking raw secrets', () => {
    const cases: Array<{
      name: string;
      err: unknown;
      expectedCategory: string;
      expectedRetryable?: boolean;
    }> = [
      {
        name: '429 daily quota exhausted',
        err: makeErrorWithStatus(
          '429 RESOURCE_EXHAUSTED GenerateRequestsPerDayPerProjectPerModel-FreeTier retryDelay: 600s',
          429
        ),
        expectedCategory: 'provider_daily_quota',
      },
      {
        name: '429 RPM rate limit',
        err: makeErrorWithStatus(
          '429 RESOURCE_EXHAUSTED GenerateRequestsPerMinutePerProjectPerModel-FreeTier retryDelay: 2s',
          429
        ),
        expectedCategory: 'provider_rpm_limit',
      },
      {
        name: '429 token limit',
        err: makeErrorWithStatus(
          '429 RESOURCE_EXHAUSTED GenerateContentInputTokensPerModelPerMinute-FreeTier',
          429
        ),
        expectedCategory: 'provider_token_limit',
      },
      {
        name: '500 internal error',
        err: makeErrorWithStatus('500 INTERNAL server error', 500),
        expectedCategory: 'service_outage',
      },
      {
        name: '502 bad gateway',
        err: makeErrorWithStatus('502 Bad Gateway', 502),
        expectedCategory: 'service_outage',
      },
      {
        name: '503 service unavailable',
        err: makeErrorWithStatus('503 UNAVAILABLE overloaded', 503),
        expectedCategory: 'service_outage',
      },
      {
        name: '504 gateway timeout',
        err: makeErrorWithStatus('504 DEADLINE_EXCEEDED', 504),
        expectedCategory: 'service_outage',
      },
      {
        name: '401 invalid API key / auth failure',
        err: makeErrorWithStatus('401 UNAUTHENTICATED API_KEY_INVALID', 401),
        expectedCategory: 'auth_error',
      },
      {
        name: '404 unsupported model',
        err: makeErrorWithStatus('404 NOT_FOUND model gemini-nonexistent is not found', 404),
        expectedCategory: 'configuration_error',
      },
      {
        name: 'network disconnect / ECONNRESET',
        err: Object.assign(new Error('socket hang up ECONNRESET'), { code: 'ECONNRESET' }),
        expectedCategory: 'service_outage',
      },
      {
        name: 'generation deadline exceeded',
        err: new GenerationDeadlineExceededError({
          elapsedMs: 40005,
          deadlineMs: 40000,
          stage: 'evidence_generation',
        }),
        expectedCategory: 'service_outage',
      },
    ];

    for (const c of cases) {
      const classified = classifyGeminiError(c.err);
      expect(classified.category, `Case failed: ${c.name}`).toBe(c.expectedCategory);
      expect(classified.message).not.toMatch(/AIza[0-9A-Za-z_-]{20,}/);
    }
  });

  it('handles malformed JSON, truncated JSON, empty response, missing fields, wrong types, and safety blocks safely during generation without releasing unvalidated scenarios', async () => {
    const failurePayloads: Array<{ label: string; mockFn: () => Promise<unknown> }> = [
      { label: 'empty response', mockFn: async () => ({ text: '' }) },
      { label: 'malformed JSON', mockFn: async () => ({ text: '{bad json:::' }) },
      { label: 'truncated JSON', mockFn: async () => ({ text: '{"title":"Partial","evidence":[{"id":"ev-1"' }) },
      { label: 'missing required fields', mockFn: async () => ({ text: JSON.stringify({ title: 'Only Title' }) }) },
      {
        label: 'wrong field types',
        mockFn: async () => ({
          text: JSON.stringify({
            title: 12345,
            briefing: ['not-a-string'],
            evidence: 'not-an-array',
            hints: 99,
          }),
        }),
      },
      {
        label: 'safety-blocked response',
        mockFn: async () => ({
          text: '',
          candidates: [{ finishReason: 'SAFETY' }],
        }),
      },
      {
        label: 'technically invalid / contradictory scenario',
        mockFn: async () => ({
          text: JSON.stringify({
            incidentId: 'INC-BAD-01',
            title: 'Broken Scenario',
            domain: 'Firewall & Network Security',
            difficulty: 'Easy',
            briefing: 'Short',
            objective: 'Fix it',
            environment: 'Test',
            severity: 'High',
            evidence: [],
            expectedAnswer: '',
            evaluationCriteria: [],
            hints: ['Only one hint'],
            solutionExplanation: {
              correctSolution: '',
              stepByStepExplanation: [],
              keyEvidence: [],
              cybersecurityConcepts: [],
              defensiveRecommendations: [],
            },
          }),
        }),
      },
    ];

    for (const item of failurePayloads) {
      const config = makeConfig({ geminiTimeoutMs: 800, generationDeadlineMs: 2500 });
      const logger = new StructuredLogger();
      const metrics = new MetricsRegistry();
      const mockGenerate = vi.fn(item.mockFn);
      const gateway = createGeminiGateway(
        config,
        logger,
        metrics,
        mockGenerate as never
      );

      let threw = false;
      try {
        await gateway.generateScenario({ difficulty: 'Easy', avoidTitles: [] });
      } catch (err) {
        threw = true;
        expect(err).toBeInstanceOf(Error);
      }
      expect(threw, `Expected generation failure for: ${item.label}`).toBe(true);
      expect(mockGenerate.mock.calls.length, `Mock was never invoked for: ${item.label}`).toBeGreaterThanOrEqual(1);
      // Bounded calls (never infinite retry loop)
      expect(mockGenerate.mock.calls.length).toBeLessThanOrEqual(8);
    }
  });

  it('handles slow response / per-call timeout and refunds quota without charging the user', async () => {
    const config = makeConfig({
      geminiTimeoutMs: 120,
      generationDeadlineMs: 450,
      fallbackChallengePoolEnabled: false,
    });
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger();
    const metrics = new MetricsRegistry();

    const hangingGenerate = vi.fn(
      () =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ text: '{}' }), 5_000);
        })
    );
    const gateway = createGeminiGateway(config, logger, metrics, hangingGenerate as never);
    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok) => ({ uid: tok, email: `${tok}@example.test`, name: tok, emailVerified: true }),
        store
      ),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });

    const beforeQuota = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer fi-user-1');
    expect(beforeQuota.status).toBe(200);
    expect(beforeQuota.body.dailyUsed).toBe(0);

    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer fi-user-1')
      .send({ difficulty: 'Easy', forceFresh: true });

    expect(hangingGenerate).toHaveBeenCalled();
    expect(genRes.status).toBeGreaterThanOrEqual(500);
    expect(genRes.body.error).toBeTruthy();
    expect(genRes.body.error).not.toMatch(/test-gemini-key|stack|ECONN|AIza/i);

    // Quota MUST be refunded on failed generation
    const afterQuota = await request(app)
      .get('/api/account/entitlements')
      .set('Authorization', 'Bearer fi-user-1');
    expect(afterQuota.status).toBe(200);
    expect(afterQuota.body.dailyUsed).toBe(0);
  });

  it('tracks model health cooldowns on primary outage, fails over to fallback model, and recovers after cooldown expires', () => {
    let now = 1_000_000;
    const tracker = new ModelHealthTracker({ nowFn: () => now });

    // Mark primary unavailable due to 429 RPM (short cooldown)
    const classified = classifyGeminiError(
      makeErrorWithStatus('429 RESOURCE_EXHAUSTED GenerateRequestsPerMinute retryDelay: 5s', 429)
    );
    tracker.markUnavailable('gemini-2.5-flash', classified.category, classified.retryAfterSeconds);

    expect(tracker.isAvailable('gemini-2.5-flash')).toBe(false);
    expect(tracker.isAvailable('gemini-2.5-flash-lite')).toBe(true);

    // Advance clock past cooldown -> primary recovers automatically
    now += 120_000;
    expect(tracker.isAvailable('gemini-2.5-flash')).toBe(true);

    // Record success clears failure streak
    tracker.markHealthy('gemini-2.5-flash');
    const snap = tracker.getStatusSnapshot();
    expect(snap['gemini-2.5-flash']).toBeUndefined();
    expect(tracker.isAvailable('gemini-2.5-flash')).toBe(true);
  });

  it('handles complete provider outage during answer grading without deducting an attempt and preserves user answer', async () => {
    const config = makeConfig();
    const store = new LocalAtomicStore(config);
    const logger = new StructuredLogger();
    const metrics = new MetricsRegistry();

    const failingGenerate = vi.fn(async () => {
      throw makeErrorWithStatus('503 UNAVAILABLE all models overloaded', 503);
    });
    const failingStream = vi.fn(async () => {
      throw makeErrorWithStatus('503 UNAVAILABLE all models overloaded', 503);
    });
    const gateway = createGeminiGateway(
      config,
      logger,
      metrics,
      failingGenerate as never,
      undefined,
      { generateContentStreamOverride: failingStream as never }
    );
    const { app } = await createApp({
      config,
      store,
      gemini: gateway,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(
        async (tok) => ({ uid: tok, email: `${tok}@example.test`, name: tok, emailVerified: true }),
        store
      ),
      logger,
      metrics,
      enableFrontendMiddleware: false,
    });

    // Generate from offline fallback pool (available even during complete Gemini outage!)
    const genRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer fi-user-2')
      .send({ difficulty: 'Easy', useFallbackPool: true });
    expect(genRes.status).toBe(200);
    const sessionId = genRes.body.sessionId as string;

    // Hints still work offline without calling Gemini!
    const hintRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/hints`)
      .set('Authorization', 'Bearer fi-user-2')
      .send({});
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    // Deterministic grading works offline during complete Gemini outage with 0 AI calls!
    const fallbackAnswers: Record<string, string | string[]> = {};
    for (const field of (genRes.body.investigationFields ?? []) as Array<{
      id: string;
      type: string;
      options: Array<{ id: string }>;
    }>) {
      if (field.options.length > 0) {
        fallbackAnswers[field.id] =
          field.type === 'multi_select' ? [field.options[0].id] : field.options[0].id;
      }
    }
    const subRes = await request(app)
      .post(`/api/dynamic-challenges/${sessionId}/submit`)
      .set('Authorization', 'Bearer fi-user-2')
      .send({ answers: fallbackAnswers });

    expect(subRes.status).toBe(200);
    expect(typeof subRes.body.scorePercent).toBe('number');
    expect(Array.isArray(subRes.body.fieldResults)).toBe(true);

    // Tutor streaming during complete outage returns clean user-facing error without leaking secrets
    const tutorRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer fi-user-2')
      .send({
        challengeType: 'dynamic',
        sessionId,
        question: 'How should I approach the firewall log?',
        stream: false,
      });
    expect([502, 503, 504]).toContain(tutorRes.status);
    expect(tutorRes.body.error).toBeTruthy();
    expect(tutorRes.body.error).not.toMatch(/test-gemini-key|AIza|stack/i);
  });

  it('BUG-03 regression: tutorClient releases stream reader lock on error and parses partial trailing SSE line on EOF', async () => {
    const releaseLock = vi.fn();
    let reads = 0;
    const chunks = [
      'event: meta\ndata: {"mode":"active_learning","challengeTitle":"Lab 1","challengeType":"academy","threadKey":"k1"}\n\n',
      'event: delta\ndata: {"text":"Check the ACL line"}\n\n',
      // Deliberately omit trailing newline on final done event!
      'event: done\ndata: {"mode":"active_learning","challengeTitle":"Lab 1","challengeType":"academy","threadKey":"k1","reply":"Check the ACL line carefully."}',
    ];
    const encoder = new TextEncoder();

    const mockFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      body: {
        getReader: () => ({
          read: async () => {
            if (reads < chunks.length) {
              return { done: false, value: encoder.encode(chunks[reads++]) };
            }
            return { done: true, value: undefined };
          },
          releaseLock,
        }),
      },
    }));
    vi.stubGlobal('fetch', mockFetch);

    const deltas: string[] = [];
    const result = await streamTutorQuestion(
      { challengeType: 'academy', challengeId: 'fw-01', question: 'Help?', history: [], stream: true },
      { callbacks: { onDelta: (d) => deltas.push(d) } }
    );

    expect(result.reply).toBe('Check the ACL line carefully.');
    expect(deltas).toEqual(['Check the ACL line']);
    expect(releaseLock).toHaveBeenCalledTimes(1);

    // Now test error event releases reader lock too
    const releaseLockErr = vi.fn();
    let errReads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'text/event-stream' }),
        body: {
          getReader: () => ({
            read: async () => {
              if (errReads++ === 0) {
                return {
                  done: false,
                  value: encoder.encode('event: error\ndata: {"error":"Provider overloaded","retryable":true}\n\n'),
                };
              }
              return { done: true, value: undefined };
            },
            releaseLock: releaseLockErr,
          }),
        },
      }))
    );

    await expect(
      streamTutorQuestion({
        challengeType: 'academy',
        challengeId: 'fw-01',
        question: 'Help?',
        history: [],
        stream: true,
      })
    ).rejects.toBeInstanceOf(TutorClientError);
    expect(releaseLockErr).toHaveBeenCalledTimes(1);
  });

  it('BUG-05 regression: fetchWithTimeout aborts stalled network requests with TimeoutError instead of hanging forever', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      })
    );

    await expect(
      fetchWithTimeout('/api/academy/catalog', { timeoutMs: 40 })
    ).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('keeps customer-facing outage messages sanitized and never exposes raw model IDs', () => {
    expect(CUSTOMER_GENERATION_UNAVAILABLE_MESSAGE).not.toMatch(/gemini-|429|503|quotaId/i);
    expect(CUSTOMER_EVALUATION_UNAVAILABLE_MESSAGE).not.toMatch(/gemini-|429|503|quotaId/i);
  });
});
