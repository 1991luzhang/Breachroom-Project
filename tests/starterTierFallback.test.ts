import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadServerConfig } from '../server/config';
import type { TokenVerifier } from '../server/auth';
import { createApp } from '../server/app';
import { createPersistenceStore } from '../server/store';
import { wrapTokenVerifierWithTestEligibility } from './helpers/eligibilityBackendHelper';

vi.mock('firebase-admin/app', () => ({
  getApp: () => ({ name: 'mock-app' }),
  getApps: () => [{ name: 'mock-app' }],
  initializeApp: vi.fn(() => ({ name: 'mock-app' })),
  cert: vi.fn(),
  applicationDefault: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => ({
    collection: () => ({
      doc: () => ({
        get: async () => {
          const err = new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.') as Error & {
            code?: string;
          };
          err.code = '7';
          throw err;
        },
      }),
    }),
  }),
  FieldValue: {
    serverTimestamp: () => 'SERVER_TIMESTAMP',
  },
}));

describe('Starter Tier PERMISSION_DENIED Automatic Fallback', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to local-atomic store on Starter Tier PERMISSION_DENIED and serves Challenge Library & health without 500s', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-starter-'));
    tempDirs.push(tmpDir);

    const config = {
      ...loadServerConfig(),
      dataDir: tmpDir,
      firestoreAdminEnabled: true,
      firebaseProjectId: 'ringed-bus-f6t0w',
      firestoreDatabaseId: 'ai-studio-breachroom-219be072-a512-48c7-95f2-0d6f9aad3920',
      isProduction: false,
      multiInstance: false,
    };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = await createPersistenceStore(config);
    expect(store.mode).toBe('local-atomic');
    expect(
      warnSpy.mock.calls.some((args) =>
        String(args[0] ?? '').includes('firestore_admin_starter_tier_fallback')
      )
    ).toBe(true);

    const tokenVerifier: TokenVerifier = async (token: string) => {
      if (token === 'valid-starter-user') {
        return {
          uid: 'uid-starter-1',
          email: 'starter@example.com',
          emailVerified: true,
          name: 'StarterUser',
        };
      }
      throw new Error('Invalid token');
    };

    const { app } = await createApp({
      config,
      store,
      tokenVerifier: wrapTokenVerifierWithTestEligibility(tokenVerifier, store),
      enableFrontendMiddleware: false,
    });

    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.ok).toBe(true);
    expect(healthRes.body.status).toBe('ready');

    const unauthLibRes = await request(app).get('/api/dynamic-challenges/library');
    expect(unauthLibRes.status).toBe(401);

    const authLibRes = await request(app)
      .get('/api/dynamic-challenges/library')
      .set('Authorization', 'Bearer valid-starter-user');
    expect(authLibRes.status).toBe(200);
    expect(Array.isArray(authLibRes.body.items)).toBe(true);

    const statsRes = await request(app)
      .get('/api/dynamic-challenges/stats')
      .set('Authorization', 'Bearer valid-starter-user');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.challengesAttempted).toBe(0);
  });
});
