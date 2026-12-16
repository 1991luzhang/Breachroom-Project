import crypto from 'crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { createGeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';

type DocMap = Map<string, Record<string, unknown>>;

function assertFirestoreNoUndefined(value: unknown, fieldPath = ''): void {
  if (value === undefined) {
    throw new Error(
      `Value for argument "data" is not a valid Firestore document. Cannot use "undefined" as a Firestore value (found in field "${fieldPath}").`
    );
  }
  if (value === null || typeof value !== 'object' || value instanceof Date) return;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null && !Array.isArray(value)) {
    // Allow FieldValue-like sentinel objects
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertFirestoreNoUndefined(value[i], `${fieldPath}[${i}]`);
    }
    return;
  }
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = fieldPath ? `${fieldPath}.${key}` : key;
    assertFirestoreNoUndefined(val, nextPath);
  }
}

function deepCloneDoc<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (val instanceof Date) return new Date(val.getTime()) as unknown as T;
  if (Array.isArray(val)) return val.map((v) => deepCloneDoc(v)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = deepCloneDoc(v);
  }
  return out as T;
}

const fakeDbState = {
  docs: new Map<string, DocMap>(),
  txChain: Promise.resolve(),
};

function getCollectionMap(name: string): DocMap {
  let map = fakeDbState.docs.get(name);
  if (!map) {
    map = new Map<string, Record<string, unknown>>();
    fakeDbState.docs.set(name, map);
  }
  return map;
}

function makeStrictFakeFirestore() {
  const applyMerge = (
    colName: string,
    docId: string,
    data: Record<string, unknown>,
    merge?: boolean
  ) => {
    assertFirestoreNoUndefined(data);
    const colMap = getCollectionMap(colName);
    const existing = merge ? colMap.get(docId) ?? {} : {};
    const merged: Record<string, unknown> = { ...existing };
    for (const [k, v] of Object.entries(data)) {
      if (v && typeof v === 'object' && '__arrayUnion' in (v as Record<string, unknown>)) {
        const prevArr = Array.isArray(merged[k]) ? [...(merged[k] as unknown[])] : [];
        const addItems = (v as { __arrayUnion: unknown[] }).__arrayUnion;
        for (const item of addItems) {
          if (!prevArr.includes(item)) prevArr.push(item);
        }
        merged[k] = prevArr;
      } else {
        merged[k] = deepCloneDoc(v);
      }
    }
    colMap.set(docId, merged);
  };

  return {
    settings: vi.fn(),
    collection(colName: string) {
      const colMap = getCollectionMap(colName);
      const makeQuery = (filters: Array<(doc: Record<string, unknown>) => boolean>) => ({
        where(field: string, op: string, target: unknown) {
          return makeQuery([
            ...filters,
            (doc) => {
              const val = doc[field];
              if (op === '==') return val === target;
              if (op === '<=') return typeof val === 'number' && typeof target === 'number' && val <= target;
              return true;
            },
          ]);
        },
        limit(n: number) {
          return {
            async get() {
              const docs = Array.from(colMap.entries())
                .filter(([, d]) => filters.every((fn) => fn(d)))
                .slice(0, n)
                .map(([id, docData]) => ({
                  id,
                  data: () => deepCloneDoc(docData),
                }));
              return { empty: docs.length === 0, size: docs.length, docs };
            },
          };
        },
        async get() {
          const docs = Array.from(colMap.entries())
            .filter(([, d]) => filters.every((fn) => fn(d)))
            .map(([id, docData]) => ({
              id,
              data: () => deepCloneDoc(docData),
            }));
          return { empty: docs.length === 0, size: docs.length, docs };
        },
      });

      return {
        doc(docId: string) {
          return {
            id: docId,
            __colName: colName,
            async get() {
              const data = colMap.get(docId);
              return {
                id: docId,
                exists: data !== undefined,
                data: () => (data ? deepCloneDoc(data) : undefined),
              };
            },
            async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
              applyMerge(colName, docId, data, opts?.merge);
            },
            async update(patch: Record<string, unknown>) {
              assertFirestoreNoUndefined(patch);
              const existing = colMap.get(docId);
              if (!existing) throw new Error(`Document ${colName}/${docId} does not exist`);
              applyMerge(colName, docId, patch, true);
            },
            async delete() {
              colMap.delete(docId);
            },
          };
        },
        where(field: string, op: string, target: unknown) {
          return makeQuery([
            (doc) => {
              const val = doc[field];
              if (op === '==') return val === target;
              if (op === '<=') return typeof val === 'number' && typeof target === 'number' && val <= target;
              return true;
            },
          ]);
        },
        orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
          return {
            limit(n: number) {
              return {
                async get() {
                  const sorted = Array.from(colMap.entries()).sort((a, b) => {
                    const av = Number(a[1][field] ?? 0);
                    const bv = Number(b[1][field] ?? 0);
                    return dir === 'desc' ? bv - av : av - bv;
                  });
                  const docs = sorted.slice(0, n).map(([id, docData]) => ({
                    id,
                    data: () => deepCloneDoc(docData),
                  }));
                  return { empty: docs.length === 0, size: docs.length, docs };
                },
              };
            },
          };
        },
        limit(n: number) {
          return makeQuery([]).limit(n);
        },
      };
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: { id: string; __colName: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertFirestoreNoUndefined(data);
          ops.push(() => applyMerge(ref.__colName, ref.id, data, opts?.merge));
        },
        delete(ref: { id: string; __colName: string }) {
          ops.push(() => {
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
              data: () => (data ? deepCloneDoc(data) : undefined),
            };
          },
          set(
            ref: { id: string; __colName: string },
            data: Record<string, unknown>,
            opts?: { merge?: boolean }
          ) {
            assertFirestoreNoUndefined(data);
            writes.push(() => applyMerge(ref.__colName, ref.id, data, opts?.merge));
          },
          update(ref: { id: string; __colName: string }, patch: Record<string, unknown>) {
            assertFirestoreNoUndefined(patch);
            writes.push(() => applyMerge(ref.__colName, ref.id, patch, true));
          },
          delete(ref: { id: string; __colName: string }) {
            writes.push(() => {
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
  getApps: () => [{ name: 'mock-app' }],
  getApp: () => ({ name: 'mock-app' }),
  initializeApp: () => ({ name: 'mock-app' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => new Date().toISOString(),
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  },
  getFirestore: () => makeStrictFakeFirestore(),
}));

import { createApp } from '../server/app';
import { createPersistenceStore } from '../server/store';

const mockTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === 'token-alice-fs') {
    return {
      uid: 'uid-alice-fs',
      email: 'alice-fs@example.com',
      emailVerified: true,
      name: 'Alice FS',
    };
  }
  throw new Error('Invalid token');
};

function parseSseCompletePayload(sseText: string): Record<string, unknown> {
  const frames = sseText.split('\n\n').map((f) => f.trim()).filter(Boolean);
  for (const frame of frames) {
    const lines = frame.split('\n');
    const eventLine = lines.find((l) => l.startsWith('event:'));
    const dataLine = lines.find((l) => l.startsWith('data:'));
    if (eventLine?.slice(6).trim() === 'complete' && dataLine) {
      return JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
    }
  }
  throw new Error(`No SSE complete event found in response:\n${sseText}`);
}

describe('FirestoreStore Unauthenticated Guest Dynamic Generation & Strict Undefined Safety', () => {
  beforeEach(() => {
    fakeDbState.docs.clear();
    fakeDbState.txChain = Promise.resolve();
  });

  it('persists guest sessions, hints, submissions, and rollbacks cleanly in strict FirestoreStore without undefined property failures', async () => {
    const config = loadServerConfig({
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-firestore-test',
      geminiApiKey: 'test-key-fs',
      generationPipelineMode: 'single_pass',
      aiReviewMode: 'off',
      fallbackChallengePoolEnabled: true,
      validatedPoolInstantServe: true,
      quotaGuestDaily: 2,
      quotaGuestMonthly: 5,
      rateLimitGenPerMin: 20,
    });
    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('firestore-admin');

    const sdkMock = vi.fn(async (params: { contents: unknown }) => {
      const prompt = JSON.stringify(params.contents ?? '');
      if (prompt.includes('UNTRUSTED_PLAYER_ANSWER')) {
        return {
          text: JSON.stringify({
            resultStatus: 'correct',
            correct: true,
            scorePercent: 100,
            feedback: 'Accurate identification of the exposed admin rule and exact remediation.',
            whatYouGotRight: ['Identified rule 10 permit any-source exposure'],
            whatYouMissed: [],
            unsupportedAssumptions: [],
            dangerousRecommendations: [],
            rubricBreakdown: [
              {
                category: 'Root Cause Identification',
                scorePercent: 100,
                maxWeight: 40,
                assessment: 'strong',
                rationale: 'Pinned rule 10 shadowing rule 20.',
              },
              {
                category: 'Evidence Correlation',
                scorePercent: 100,
                maxWeight: 30,
                assessment: 'strong',
                rationale: 'Correlated rulebase and syslog traffic.',
              },
              {
                category: 'Containment & Remediation',
                scorePercent: 100,
                maxWeight: 30,
                assessment: 'strong',
                rationale: 'Restricted source subnet to management CIDR.',
              },
            ],
            recommendedNextSteps: ['Audit perimeter ACL change logs.'],
          }),
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 150, candidatesTokenCount: 160 },
        };
      }
      return {
        text: JSON.stringify({
          title: 'Perimeter Firewall Rule Ordering Bypass Exposes Port 8443',
          domain: 'Firewall and ACL Security',
          severity: 'Medium',
          environment: 'Edge NGFW Pair',
          briefing: 'Unexpected external HTTPS admin probes reached internal host 10.20.0.15:8443.',
          objective: 'Identify the permissive firewall rule shadowing the explicit deny and specify the remediation.',
          evidence: [
            {
              id: 'ev-1',
              label: 'NGFW Rulebase',
              category: 'firewall',
              content: [
                'policy-version 2026.12.15',
                'rule 10 permit tcp any 10.20.0.15 8443',
                'rule 20 deny tcp any 10.20.0.15 8443',
              ].join('\n'),
              formatHint: 'firewall',
            },
            {
              id: 'ev-2',
              label: 'Firewall Syslog',
              category: 'syslog',
              content: [
                '2026-12-15T12:00:01Z ALLOW src=198.51.100.77 dst=10.20.0.15 dpt=8443 rule=10',
                '2026-12-15T12:00:03Z ALLOW src=198.51.100.77 dst=10.20.0.15 dpt=8443 rule=10',
                '2026-12-15T12:00:08Z HEALTHCHECK src=10.20.0.5 dst=10.20.0.15 dpt=443 rule=5',
              ].join('\n'),
              formatHint: 'syslog',
            },
            {
              id: 'ev-3',
              label: 'Bastion Flow Audit',
              category: 'logs',
              content: [
                '2026-12-15T12:00:05Z FLOW src=198.51.100.77 dst=10.20.0.15:8443 bytes=4120 action=ALLOW',
                '2026-12-15T12:00:07Z FLOW src=198.51.100.77 dst=10.20.0.15:8443 bytes=6840 action=ALLOW',
                '2026-12-15T12:00:10Z FLOW src=10.20.1.10 dst=10.20.0.15:8443 bytes=920 action=ALLOW',
              ].join('\n'),
              formatHint: 'syslog',
            },
          ],
          recommendedReportSections: ['Root Cause', 'Remediation'],
          hints: [
            'Check top-down rule evaluation order in the firewall rulebase.',
            'Compare rule 10 against rule 20.',
            'Replace the any-source permit in rule 10 with the bastion CIDR.',
          ],
          expectedAnswer: 'Rule 10 permits any source to 10.20.0.15:8443 before rule 20 deny can match.',
          evaluationCriteria: [
            'Identify rule 10 permissive any-source match',
            'Identify rule 20 deny is shadowed',
            'Remove or scope rule 10 to trusted management CIDR',
          ],
          rubric: [
            {
              category: 'Root Cause Identification',
              weight: 40,
              criteria: 'Identify rule 10 shadowing rule 20',
              evidenceRefs: ['ev-1'],
            },
            {
              category: 'Evidence Correlation',
              weight: 30,
              criteria: 'Cite rule=10 syslog entry',
              evidenceRefs: ['ev-2', 'ev-3'],
            },
            {
              category: 'Containment & Remediation',
              weight: 30,
              criteria: 'Restrict rule 10 to bastion subnet',
              evidenceRefs: ['ev-1'],
            },
          ],
          explanation: 'First-match rule processing evaluated rule 10 ahead of rule 20.',
          stepByStepExplanation: ['Check rulebase', 'Correlate rule=10 allow log', 'Restrict source CIDR'],
          keyEvidenceSupportingSolution: ['ev-1 rule 10', 'ev-2 ALLOW rule=10'],
          cybersecurityConcepts: ['Firewall Rule Ordering', 'Least Privilege'],
          defensiveRecommendations: ['Scope administrative ACLs to bastion CIDR only'],
        }),
        candidates: [{ finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: 200, candidatesTokenCount: 280 },
      };
    });

    const gemini = createGeminiGateway(
      config,
      new StructuredLogger(true),
      new MetricsRegistry(),
      sdkMock as unknown as Parameters<typeof createGeminiGateway>[3]
    );
    const { app } = await createApp({
      config,
      store,
      gemini,
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      tokenVerifier: mockTokenVerifier,
      enableFrontendMiddleware: false,
    });

    // 1. Unauthenticated guest generation via Validated Pool (SSE) succeeds cleanly
    const poolSseRes = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
      .set('X-Forwarded-For', '203.0.113.45')
      .set('X-Idempotency-Key', 'fs-guest-pool-1')
      .send({
        difficulty: 'Easy',
        domain: 'Any Domain',
        preferValidatedPool: true,
      });
    expect(poolSseRes.status).toBe(200);
    const poolPayload = parseSseCompletePayload(poolSseRes.text);
    expect(poolPayload.servedFromValidatedPool).toBe(true);
    expect(poolPayload.challengeId).toBeNull();
    expect(poolPayload.savedToLibrary).toBe(false);
    expect(poolPayload.sealedScenario).toBeUndefined();
    expect(typeof poolPayload.sessionId).toBe('string');
    expect(sdkMock).not.toHaveBeenCalled();

    const guestIpHash = crypto
      .createHash('sha256')
      .update('203.0.113.45')
      .digest('hex')
      .slice(0, 24);
    const storedPoolSession = getCollectionMap('dynamicSessions').get(String(poolPayload.sessionId));
    expect(storedPoolSession).toBeTruthy();
    expect(storedPoolSession?.ownerType).toBe('guest');
    expect(storedPoolSession?.ownerId).toBe(guestIpHash);
    expect('challengeId' in storedPoolSession!).toBe(false);
    expect(getCollectionMap('savedScenarios').size).toBe(0);
    expect(getCollectionMap('userSavedChallenges').size).toBe(0);

    // 2. Unauthenticated guest live generation (forceFresh) succeeds and supports hints + submit
    const liveSseRes = await request(app)
      .post('/api/dynamic-challenges/generate-stream')
      .set('X-Forwarded-For', '203.0.113.45')
      .set('X-Idempotency-Key', 'fs-guest-live-2')
      .send({
        difficulty: 'Medium',
        domain: 'Firewall and ACL Security',
        forceFresh: true,
      });
    expect(liveSseRes.status).toBe(200);
    const livePayload = parseSseCompletePayload(liveSseRes.text);
    expect(livePayload.servedFromValidatedPool).toBe(false);
    expect(livePayload.challengeId).toBeNull();
    expect(livePayload.savedToLibrary).toBe(false);
    expect(livePayload.quotaRemainingDaily).toBe(0);
    expect(livePayload.quotaRemainingMonthly).toBe(3);

    const liveSessionId = String(livePayload.sessionId);
    const hintRes = await request(app)
      .post(`/api/dynamic-challenges/${liveSessionId}/hints`)
      .set('X-Forwarded-For', '203.0.113.45')
      .set('X-Idempotency-Key', 'fs-guest-hint-1');
    expect(hintRes.status).toBe(200);
    expect(hintRes.body.hintsRevealed).toBe(1);

    const submitRes = await request(app)
      .post(`/api/dynamic-challenges/${liveSessionId}/submit`)
      .set('X-Forwarded-For', '203.0.113.45')
      .set('X-Idempotency-Key', 'fs-guest-submit-1')
      .send({ answer: 'Rule 10 permits any source to 10.20.0.15:8443 before rule 20 deny.' });
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.correct).toBe(true);
    expect(submitRes.body.pointsAwarded).toBeGreaterThan(0);

    // 3. Commit quota failure rolls back Firestore dynamicSessions + encounter signatures + refunds quota
    const guest2Ip = '203.0.113.99';
    const guest2Hash = crypto.createHash('sha256').update(guest2Ip).digest('hex').slice(0, 24);
    const guest2Subject = `guest:${guest2Hash}`;
    vi.spyOn(store, 'commitGenerationQuota').mockRejectedValueOnce(new Error('Simulated Firestore tx conflict'));

    const sessionsBeforeFail = getCollectionMap('dynamicSessions').size;
    const failedCommitRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('X-Forwarded-For', guest2Ip)
      .set('X-Idempotency-Key', 'fs-guest-commit-fail')
      .send({
        difficulty: 'Easy',
        domain: 'Any Domain',
        preferValidatedPool: true,
      });
    expect(failedCommitRes.status).toBe(500);
    expect(failedCommitRes.body.errorCode).toBe('storage_error');
    expect(getCollectionMap('dynamicSessions').size).toBe(sessionsBeforeFail);
    expect((await store.getEncounterScenarioSignatures(guest2Subject)).length).toBe(0);
    expect((await store.getUsageQuota(guest2Subject)).dailyCount).toBe(0);

    // Retry immediately after storage_error succeeds cleanly
    const retryRes = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('X-Forwarded-For', guest2Ip)
      .set('X-Idempotency-Key', 'fs-guest-commit-retry')
      .send({
        difficulty: 'Easy',
        domain: 'Any Domain',
        preferValidatedPool: true,
      });
    expect(retryRes.status).toBe(200);
    expect((await store.getUsageQuota(guest2Subject)).dailyCount).toBe(1);
  });
});
