import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import { hashGuestEligibilityToken } from '../server/eligibility';
import type { GeminiGateway } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
import {
  createPersistenceStore,
  LocalAtomicStore,
  type PersistenceStore,
} from '../server/store';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
  GUEST_ELIGIBILITY_TTL_MS,
  MINIMUM_AGE_REQUIREMENT,
} from '../shared/eligibility';

// ---------------------------------------------------------------------------
// Minimal strict fake Admin Firestore supporting nested subcollections,
// transactions, batches, and `.where('expiresAtMs', '<=', now)` queries to
// verify FirestoreStore parity alongside LocalAtomicStore.
// ---------------------------------------------------------------------------
const fakeFirestoreHolder = vi.hoisted(() => ({
  current: null as unknown,
}));

vi.mock('firebase-admin/app', () => ({
  getApps: () => [{ name: 'mock-app-eligibility' }],
  getApp: () => ({ name: 'mock-app-eligibility' }),
  initializeApp: () => ({ name: 'mock-app-eligibility' }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
    arrayUnion: (...items: unknown[]) => ({ __arrayUnion: items }),
  },
  getFirestore: () => fakeFirestoreHolder.current,
}));

function makeFakeAdminFirestore() {
  const docs = new Map<string, Record<string, unknown>>();

  const assertNoUndefined = (obj: unknown, trail = ''): void => {
    if (obj === undefined) throw new Error(`Firestore undefined at ${trail}`);
    if (obj === null || typeof obj !== 'object' || obj instanceof Date) return;
    if (Array.isArray(obj)) {
      obj.forEach((v, i) => assertNoUndefined(v, `${trail}[${i}]`));
      return;
    }
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      assertNoUndefined(v, trail ? `${trail}.${k}` : k);
    }
  };

  const makeDocRef = (fullPath: string) => ({
    path: fullPath,
    id: fullPath.split('/').pop() ?? '',
    collection(subCol: string) {
      return makeCollection(`${fullPath}/${subCol}`);
    },
    async get() {
      const data = docs.get(fullPath);
      return {
        exists: data !== undefined,
        id: fullPath.split('/').pop() ?? '',
        data: () => (data ? { ...data } : undefined),
      };
    },
    async set(data: Record<string, unknown>, opts?: { merge?: boolean }) {
      assertNoUndefined(data, fullPath);
      if (opts?.merge && docs.has(fullPath)) {
        docs.set(fullPath, { ...docs.get(fullPath)!, ...data });
      } else {
        docs.set(fullPath, { ...data });
      }
    },
    async delete() {
      docs.delete(fullPath);
    },
  });

  const makeCollection = (colPath: string) => ({
    doc(id: string) {
      return makeDocRef(`${colPath}/${id}`);
    },
    async get() {
      const prefix = `${colPath}/`;
      const matched: Array<{
        id: string;
        ref: ReturnType<typeof makeDocRef>;
        data: () => Record<string, unknown>;
      }> = [];
      for (const [k, v] of docs.entries()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (rest.includes('/')) continue;
        matched.push({ id: rest, ref: makeDocRef(k), data: () => ({ ...v }) });
      }
      return {
        empty: matched.length === 0,
        size: matched.length,
        docs: matched,
      };
    },
    where(field: string, op: string, value: unknown) {
      const filters: Array<{ field: string; op: string; value: unknown }> = [{ field, op, value }];
      let maxLimit = Infinity;
      const queryObj = {
        where(f: string, o: string, v: unknown) {
          filters.push({ field: f, op: o, value: v });
          return queryObj;
        },
        limit(n: number) {
          maxLimit = n;
          return queryObj;
        },
        async get() {
          const prefix = `${colPath}/`;
          const matched: Array<{
            id: string;
            ref: ReturnType<typeof makeDocRef>;
            data: () => Record<string, unknown>;
          }> = [];
          for (const [k, v] of docs.entries()) {
            if (!k.startsWith(prefix)) continue;
            const rest = k.slice(prefix.length);
            if (rest.includes('/')) continue;
            const ok = filters.every((f) => {
              const actual = v[f.field];
              if (f.op === '<=') return typeof actual === 'number' && typeof f.value === 'number' && actual <= f.value;
              if (f.op === '==') return actual === f.value;
              return false;
            });
            if (ok) {
              matched.push({ id: rest, ref: makeDocRef(k), data: () => ({ ...v }) });
            }
          }
          const sliced = matched.slice(0, maxLimit);
          return {
            empty: sliced.length === 0,
            size: sliced.length,
            docs: sliced,
          };
        },
      };
      return queryObj;
    },
  });

  const db = {
    settings() {
      // no-op for fake Firestore
    },
    collection(name: string) {
      return makeCollection(name);
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        delete(ref: { path: string }) {
          ops.push(() => docs.delete(ref.path));
        },
        set(ref: { path: string }, data: Record<string, unknown>) {
          assertNoUndefined(data, ref.path);
          ops.push(() => docs.set(ref.path, { ...data }));
        },
        async commit() {
          for (const op of ops) op();
        },
      };
    },
    async runTransaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        async get(ref: ReturnType<typeof makeDocRef>) {
          return ref.get();
        },
        set(ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) {
          assertNoUndefined(data, ref.path);
          if (opts?.merge && docs.has(ref.path)) {
            docs.set(ref.path, { ...docs.get(ref.path)!, ...data });
          } else {
            docs.set(ref.path, { ...data });
          }
        },
        delete(ref: ReturnType<typeof makeDocRef>) {
          docs.delete(ref.path);
        },
      };
      return fn(tx);
    },
  };

  return { db, docs };
}

const testTokenVerifier: TokenVerifier = async (token: string) => {
  if (token === 'token-alice') {
    return {
      uid: 'uid-alice',
      email: 'alice@breachroom.test',
      emailVerified: true,
      name: 'Alice',
    };
  }
  if (token === 'token-bob') {
    return {
      uid: 'uid-bob',
      email: 'bob@breachroom.test',
      emailVerified: true,
      name: 'Bob',
    };
  }
  throw new Error('Invalid token');
};

const stubGemini: GeminiGateway = {
  async generateScenario() {
    throw new Error('Gemini should not be called in eligibility tests');
  },
  async askTutorStream() {
    return {
      reply: 'Helpful defensive guidance.',
      tokensUsed: 20,
      promptTokens: 10,
      candidateTokens: 10,
      model: 'stub-gemini',
    };
  },
};

describe('Phase 1.6 — Persistent Eligibility & Server-Side Enforcement', () => {
  let tmpDir: string;
  let nowMs: number;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-phase16-'));
    nowMs = Date.parse('2026-12-21T12:00:00.000Z');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const buildTestEnv = async (opts?: { store?: PersistenceStore }) => {
    const config = loadServerConfig({ dataDir: tmpDir, nodeEnv: 'test' });
    const store = opts?.store ?? new LocalAtomicStore(config);
    const logger = new StructuredLogger();
    const { app } = await createApp({
      config,
      store,
      gemini: stubGemini,
      tokenVerifier: testTokenVerifier,
      logger,
      enableFrontendMiddleware: false,
      nowFn: () => nowMs,
    });
    return { app, store, config };
  };

  it('requires explicit termsVersion & privacyVersion (400 if omitted, 409 if outdated) and never silently defaults', async () => {
    const { app } = await buildTestEnv();

    const missingCheckboxes = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: false,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(missingCheckboxes.status).toBe(400);
    expect(missingCheckboxes.body.errorCode).toBe('eligibility_confirmation_required');

    const missingVersions = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
    });
    expect(missingVersions.status).toBe(400);
    expect(missingVersions.body.errorCode).toBe('eligibility_version_required');
    expect(missingVersions.body.requiredTermsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(missingVersions.body.requiredPrivacyVersion).toBe(CURRENT_PRIVACY_VERSION);

    const missingPrivacyVersion = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
    });
    expect(missingPrivacyVersion.status).toBe(400);
    expect(missingPrivacyVersion.body.errorCode).toBe('eligibility_version_required');

    const outdatedVersion = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: '2025-01-01-v0',
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(outdatedVersion.status).toBe(409);
    expect(outdatedVersion.body.errorCode).toBe('eligibility_version_mismatch');
    expect(outdatedVersion.body.requiredTermsVersion).toBe(CURRENT_TERMS_VERSION);
  });

  it('issues opaque guest bearer tokens with SHA-256 hash storage, <= 24h TTL, zero PII, and blocks unaccepted/expired/invalid guest tokens', async () => {
    const { app, store } = await buildTestEnv();

    // Unaccepted guest status
    const initialStatus = await request(app).get('/api/eligibility/status');
    expect(initialStatus.status).toBe(200);
    expect(initialStatus.body.eligible).toBe(false);
    expect(initialStatus.body.scope).toBe('guest');
    expect(initialStatus.body.reason).toBe('missing');

    // Protected guest endpoints reject unaccepted guest with 403 eligibility_required
    const blockedAcademy = await request(app).get('/api/academy/challenges/aaa-01');
    expect(blockedAcademy.status).toBe(403);
    expect(blockedAcademy.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedSample = await request(app).post('/api/dynamic-challenges/guest-sample/session').send({});
    expect(blockedSample.status).toBe(403);
    expect(blockedSample.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedTutor = await request(app)
      .post('/api/tutor/chat')
      .send({ message: 'Explain SPF', challengeType: 'general' });
    expect(blockedTutor.status).toBe(403);
    expect(blockedTutor.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedGuestHint = await request(app)
      .post('/api/campaign/guest/rooms/1/hints')
      .send({ hintIndex: 0 });
    expect(blockedGuestHint.status).toBe(403);
    expect(blockedGuestHint.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Forged / invalid guest token rejected
    const forgedRes = await request(app)
      .get('/api/academy/challenges/aaa-01')
      .set(ELIGIBILITY_TOKEN_HEADER, 'forged-token-that-does-not-exist-in-store-123456');
    expect(forgedRes.status).toBe(403);
    expect(forgedRes.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    expect(forgedRes.body.reason).toBe('invalid_guest_token');

    // Accept explicitly as guest
    const acceptRes = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.eligible).toBe(true);
    expect(acceptRes.body.scope).toBe('guest');
    expect(typeof acceptRes.body.guestToken).toBe('string');
    const rawToken = acceptRes.body.guestToken as string;
    const tokenHash = hashGuestEligibilityToken(rawToken);

    // Server stores ONLY SHA-256 hash + versions + TTL, zero raw token, zero PII
    const storedRecord = await store.getGuestEligibilityByHash(tokenHash);
    expect(storedRecord).toBeTruthy();
    expect(storedRecord!.tokenHash).toBe(tokenHash);
    expect(storedRecord!.minimumAge).toBe(MINIMUM_AGE_REQUIREMENT);
    expect(storedRecord!.expiresAtMs - nowMs).toBeLessThanOrEqual(GUEST_ELIGIBILITY_TTL_MS);
    const rawDiskText = fs.readFileSync(path.join(tmpDir, 'guest-eligibility-tokens.json'), 'utf8');
    expect(rawDiskText).not.toContain(rawToken);
    expect(rawDiskText).toContain(tokenHash);

    // Valid guest token passes status and unlocks guest-allowed endpoints
    const okStatus = await request(app)
      .get('/api/eligibility/status')
      .set(ELIGIBILITY_TOKEN_HEADER, rawToken);
    expect(okStatus.status).toBe(200);
    expect(okStatus.body.eligible).toBe(true);

    const okSample = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(ELIGIBILITY_TOKEN_HEADER, rawToken)
      .send({});
    expect(okSample.status).toBe(200);

    // Advance past 24h TTL -> token expires and is rejected + cleaned up
    nowMs += GUEST_ELIGIBILITY_TTL_MS + 1_000;
    const expiredStatus = await request(app)
      .get('/api/eligibility/status')
      .set(ELIGIBILITY_TOKEN_HEADER, rawToken);
    expect(expiredStatus.status).toBe(200);
    expect(expiredStatus.body.eligible).toBe(false);
    expect(expiredStatus.body.reason).toBe('expired_guest_token');

    const expiredProtected = await request(app)
      .post('/api/dynamic-challenges/guest-sample/session')
      .set(ELIGIBILITY_TOKEN_HEADER, rawToken)
      .send({});
    expect(expiredProtected.status).toBe(403);
    expect(expiredProtected.body.reason).toBe('expired_guest_token');

    const cleanup = await store.cleanupExpiredRecords({ nowMs });
    expect(cleanup.deletedGuestEligibility).toBe(1);
    expect(await store.getGuestEligibilityByHash(tokenHash)).toBeNull();
  });

  it('persists authenticated acceptance server-side, isolates accounts, prevents guest-token substitution, and enforces 401 before 403', async () => {
    const { app, store } = await buildTestEnv();

    // Unauthenticated /api/dynamic-challenges/generate MUST return 401 before 403
    const unauthGenerate = await request(app)
      .post('/api/dynamic-challenges/generate')
      .send({ difficulty: 'Easy' });
    expect(unauthGenerate.status).toBe(401);

    // Obtain a valid guest token first
    const guestAccept = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    const guestToken = guestAccept.body.guestToken as string;

    // Guest token MUST NEVER satisfy an authenticated user's eligibility check
    const aliceWithGuestToken = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-alice')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken);
    expect(aliceWithGuestToken.status).toBe(200);
    expect(aliceWithGuestToken.body.eligible).toBe(false);
    expect(aliceWithGuestToken.body.scope).toBe('user');

    const aliceProtectedWithGuestToken = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice')
      .set(ELIGIBILITY_TOKEN_HEADER, guestToken)
      .send({});
    expect(aliceProtectedWithGuestToken.status).toBe(403);
    expect(aliceProtectedWithGuestToken.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    expect(aliceProtectedWithGuestToken.body.scope).toBe('user');

    // Authenticated Alice without acceptance gets 403 eligibility_required on /generate
    const aliceGenerateBlocked = await request(app)
      .post('/api/dynamic-challenges/generate')
      .set('Authorization', 'Bearer token-alice')
      .send({ difficulty: 'Easy' });
    expect(aliceGenerateBlocked.status).toBe(403);
    expect(aliceGenerateBlocked.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Alice accepts explicitly
    const aliceAccept = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-alice')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    expect(aliceAccept.status).toBe(200);
    expect(aliceAccept.body.eligible).toBe(true);
    expect(aliceAccept.body.scope).toBe('user');
    expect(aliceAccept.body.guestToken).toBeUndefined();

    // Verify stored record has ONLY allowed minimal fields (zero extra PII)
    const savedAlice = await store.getUserLegalAcceptance('uid-alice');
    expect(savedAlice).toBeTruthy();
    expect(Object.keys(savedAlice!).sort()).toEqual([
      'acceptedAt',
      'ageConfirmed',
      'minimumAge',
      'privacyAcknowledged',
      'privacyVersion',
      'termsAccepted',
      'termsVersion',
      'uid',
      'updatedAt',
    ]);

    // Alice is now eligible and can start Campaign Room 1
    const aliceSession = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(aliceSession.status).toBe(200);

    // Bob remains isolated and unaccepted!
    const bobStatus = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-bob');
    expect(bobStatus.status).toBe(200);
    expect(bobStatus.body.eligible).toBe(false);

    const bobBlocked = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-bob')
      .send({});
    expect(bobBlocked.status).toBe(403);
    expect(bobBlocked.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
  });

  it('requires re-acceptance when a stored user record has an outdated policy version', async () => {
    const { app, store } = await buildTestEnv();

    await store.saveUserLegalAcceptance({
      uid: 'uid-alice',
      minimumAge: MINIMUM_AGE_REQUIREMENT,
      ageConfirmed: true,
      termsAccepted: true,
      privacyAcknowledged: true,
      termsVersion: '2025-11-01-v0',
      privacyVersion: CURRENT_PRIVACY_VERSION,
      acceptedAt: '2025-11-01T00:00:00.000Z',
      updatedAt: '2025-11-01T00:00:00.000Z',
    });

    const status = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-alice');
    expect(status.status).toBe(200);
    expect(status.body.eligible).toBe(false);
    expect(status.body.requiresReacceptance).toBe(true);
    expect(status.body.reason).toBe('outdated_policy');

    const blocked = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(blocked.status).toBe(403);
    expect(blocked.body.requiresReacceptance).toBe(true);
    expect(blocked.body.reason).toBe('outdated_policy');
  });

  it('preserves public, support, read-only personal data, and personal deletion routes without forcing terms acceptance', async () => {
    const { app } = await buildTestEnv();

    // Public / support / health / static catalog
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/feedback/status')).status).toBe(200);
    expect((await request(app).get('/api/academy/catalog')).status).toBe(200);
    expect((await request(app).get('/api/leaderboard')).status).toBe(200);

    // Authenticated personal data read & deletion routes remain accessible WITHOUT current acceptance
    expect(
      (await request(app).get('/api/account/progress').set('Authorization', 'Bearer token-alice'))
        .status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/account/entitlements')
          .set('Authorization', 'Bearer token-alice')
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/dynamic-challenges/stats')
          .set('Authorization', 'Bearer token-alice')
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get('/api/dynamic-challenges/library')
          .set('Authorization', 'Bearer token-alice')
      ).status
    ).toBe(200);
    expect(
      (await request(app).delete('/api/leaderboard').set('Authorization', 'Bearer token-alice'))
        .status
    ).toBe(200);
    // DELETE saved challenge reaches route handler (200 idempotent delete, NOT 403 eligibility_required)
    const delChallenge = await request(app)
      .delete('/api/dynamic-challenges/library/11111111-1111-4111-8111-111111111111')
      .set('Authorization', 'Bearer token-alice');
    expect(delChallenge.status).toBe(200);

    // Protected publish/gameplay/AI endpoints MUST still be blocked with 403 eligibility_required
    const authChecks = [
      await request(app)
        .post('/api/leaderboard')
        .set('Authorization', 'Bearer token-alice')
        .send({ callsign: 'Alice' }),
      await request(app)
        .post('/api/dynamic-challenges/generate')
        .set('Authorization', 'Bearer token-alice')
        .send({ difficulty: 'Easy' }),
      await request(app)
        .post('/api/tutor/chat')
        .set('Authorization', 'Bearer token-alice')
        .send({ message: 'Explain BGP', challengeType: 'general' }),
    ];
    for (const res of authChecks) {
      expect(res.status).toBe(403);
      expect(res.body.errorCode).toBe(ELIGIBILITY_ERROR_CODE);
    }
  });

  it('persists authenticated legalAcceptance under users/{uid}/private/legalAcceptance and hashed guest tokens in FirestoreStore with TTL field', async () => {
    const fake = makeFakeAdminFirestore();
    fakeFirestoreHolder.current = fake.db;
    const config = loadServerConfig({
      dataDir: tmpDir,
      nodeEnv: 'test',
      firestoreAdminEnabled: true,
      firebaseProjectId: 'breachroom-test',
    });
    const firestoreStore = await createPersistenceStore(config);
    expect(firestoreStore.mode).toBe('firestore-admin');

    const { app } = await buildTestEnv({ store: firestoreStore });

    // Authenticated accept -> stored at users/uid-alice/private/legalAcceptance
    const userAccept = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-alice')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    expect(userAccept.status).toBe(200);

    const userDoc = fake.docs.get('users/uid-alice/private/legalAcceptance');
    expect(userDoc).toBeTruthy();
    expect(userDoc!.uid).toBe('uid-alice');
    expect(userDoc!.minimumAge).toBe(18);
    expect(userDoc!.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(userDoc!.privacyVersion).toBe(CURRENT_PRIVACY_VERSION);
    expect(userDoc!.ageConfirmed).toBe(true);
    expect(userDoc!.termsAccepted).toBe(true);
    expect(userDoc!.privacyAcknowledged).toBe(true);

    // Guest accept -> stored at guestEligibilityTokens/{tokenHash} with expiresAtTimestamp Date
    const guestAccept = await request(app).post('/api/eligibility/accept').send({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(guestAccept.status).toBe(200);
    const rawGuestToken = guestAccept.body.guestToken as string;
    const tokenHash = hashGuestEligibilityToken(rawGuestToken);
    const guestDoc = fake.docs.get(`guestEligibilityTokens/${tokenHash}`);
    expect(guestDoc).toBeTruthy();
    expect(guestDoc!.tokenHash).toBe(tokenHash);
    expect(guestDoc!.expiresAtTimestamp).toBeInstanceOf(Date);
    expect(JSON.stringify(guestDoc)).not.toContain(rawGuestToken);

    // Expired cleanup removes expired guestEligibilityTokens from Firestore
    nowMs += GUEST_ELIGIBILITY_TTL_MS + 1_000;
    const cleaned = await firestoreStore.cleanupExpiredRecords({ nowMs });
    expect(cleaned.deletedGuestEligibility).toBe(1);
    expect(fake.docs.has(`guestEligibilityTokens/${tokenHash}`)).toBe(false);
  });

  it('returns 503 (never silently accepts) when eligibility persistence is unavailable', async () => {
    const baseCfg = loadServerConfig({ dataDir: tmpDir, nodeEnv: 'test' });
    const failingStore = new LocalAtomicStore(baseCfg);
    vi.spyOn(failingStore, 'getUserLegalAcceptance').mockRejectedValue(
      new Error('Simulated persistence outage')
    );
    vi.spyOn(failingStore, 'saveUserLegalAcceptance').mockRejectedValue(
      new Error('Simulated persistence outage')
    );

    const { app } = await buildTestEnv({ store: failingStore });

    const statusRes = await request(app)
      .get('/api/eligibility/status')
      .set('Authorization', 'Bearer token-alice');
    expect(statusRes.status).toBe(503);
    expect(statusRes.body.errorCode).toBe('eligibility_verification_unavailable');

    const acceptRes = await request(app)
      .post('/api/eligibility/accept')
      .set('Authorization', 'Bearer token-alice')
      .send({
        ageConfirmed: true,
        termsAccepted: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
      });
    expect(acceptRes.status).toBe(503);
    expect(acceptRes.body.errorCode).toBe('eligibility_persistence_unavailable');

    const gameplayRes = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer token-alice')
      .send({});
    expect(gameplayRes.status).toBe(503);
    expect(gameplayRes.body.errorCode).toBe('eligibility_verification_unavailable');
  });
});
