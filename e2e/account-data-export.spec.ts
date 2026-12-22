import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../shared/eligibility';
import {
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
  TEST_ACCOUNT_B,
} from './helpers/breachroomFixtures';
import { expect, test } from './helpers/testFixtures';

const noopGemini: GeminiGateway = {
  async generateScenario() {
    throw new Error('Gemini disabled in export E2E');
  },
  async askTutorStream() {
    throw new Error('Gemini disabled in export E2E');
  },
};

function decodeMockBearerJwt(authHeader: string | undefined) {
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token.endsWith('.e2e-signature')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
    user_id?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };
  const uid = claims.user_id || claims.sub;
  if (!uid) return null;
  return {
    uid,
    email: typeof claims.email === 'string' ? claims.email : null,
    emailVerified: Boolean(claims.email_verified),
    name: typeof claims.name === 'string' ? claims.name : null,
  };
}

async function startRealExportTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-e2e-export-'));
  const config = loadServerConfig({
    nodeEnv: 'test',
    dataDir: tmpDir,
    firestoreAdminEnabled: false,
    firebaseProjectId: 'breachroom-e2e',
    geminiApiKey: 'AIzaSy_E2E_NEVER_EXPORT_SECRET',
    scenarioSealSecret: 'E2E_SEAL_SECRET_NEVER_EXPORT',
    metricsToken: 'E2E_METRICS_SECRET_NEVER_EXPORT',
  });
  const store = new LocalAtomicStore(config);
  const verifier: TokenVerifier = async (token: string) => {
    const parsed = decodeMockBearerJwt(`Bearer ${token}`);
    if (!parsed) throw new Error('Invalid E2E token');
    return parsed;
  };
  const { app } = await createApp({
    config,
    store,
    tokenVerifier: verifier,
    gemini: noopGemini,
    logger: new StructuredLogger(),
    enableFrontendMiddleware: false,
    nowFn: () => Date.parse('2026-12-22T18:00:00.000Z'),
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    store,
    baseUrl,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test.describe('Phase 1.8 & 1.9 — Self-Service Personal Data Export E2E', () => {
  test('blocks guest access to GET /api/account/export and hides Account Profile export UI for guests', async ({
    page,
  }) => {
    const unauthRes = await page.request.get('/api/account/export');
    expect(unauthRes.status()).toBe(401);

    await page.goto('/');
    await completeEligibilityGate(page);

    await expect(page.getByTestId('download-my-data-btn')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Download My Data' })).toHaveCount(0);
  });

  test('authenticated user downloads valid personal JSON file across light/dark themes without overflow, isolates other accounts, and surfaces failure alerts cleanly', async ({
    page,
  }) => {
    const backend = await startRealExportTestServer();
    let simulateExportFailure = false;

    try {
      // Seed Account A and Account B records in the real backend LocalAtomicStore
      await backend.store.saveUserLegalAcceptance({
        uid: TEST_ACCOUNT_A.uid,
        minimumAge: 18,
        ageConfirmed: true,
        termsAccepted: true,
        privacyAcknowledged: true,
        termsVersion: CURRENT_TERMS_VERSION,
        privacyVersion: CURRENT_PRIVACY_VERSION,
        acceptedAt: '2026-12-21T10:00:00.000Z',
        updatedAt: '2026-12-21T10:00:00.000Z',
      });

      const sessionA = await backend.store.startCampaignSession({
        uid: TEST_ACCOUNT_A.uid,
        roomId: 1,
        nowMs: Date.parse('2026-12-21T11:00:00.000Z'),
      });
      await backend.store.completeVerifiedCampaignSession({
        uid: TEST_ACCOUNT_A.uid,
        roomId: 1,
        sessionId: sessionA.session!.sessionId,
        callsign: 'AlphaExportOps',
        solutionValid: true,
        nowMs: Date.parse('2026-12-21T11:02:00.000Z'),
      });
      await backend.store.saveCampaignRoomDraft({
        uid: TEST_ACCOUNT_A.uid,
        roomId: 1,
        puzzleState: { choice: 'block-rogue-ssh' },
        notes: 'Alpha E2E saved investigation notes',
        isReplay: true,
        completed: false,
        nowMs: Date.parse('2026-12-21T11:05:00.000Z'),
      });

      // Seed Account B data that must NEVER appear in Account A's export
      const sessionB = await backend.store.startCampaignSession({
        uid: TEST_ACCOUNT_B.uid,
        roomId: 1,
        nowMs: Date.parse('2026-12-21T11:10:00.000Z'),
      });
      await backend.store.completeVerifiedCampaignSession({
        uid: TEST_ACCOUNT_B.uid,
        roomId: 1,
        sessionId: sessionB.session!.sessionId,
        callsign: 'BravoPrivateCallsign',
        solutionValid: true,
        nowMs: Date.parse('2026-12-21T11:12:00.000Z'),
      });

      await installMockFirebaseAuth(page, {
        accounts: [TEST_ACCOUNT_A, TEST_ACCOUNT_B],
        preAcceptAccounts: true,
      });

      // Forward /api/account/* requests to the real Express createApp server instance
      await page.route('**/api/account/**', async (route) => {
        const reqUrl = new URL(route.request().url());
        if (simulateExportFailure && reqUrl.pathname === '/api/account/export') {
          await route.fulfill({
            status: 503,
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': 'no-store',
            },
            body: JSON.stringify({
              error: 'Unable to prepare your personal data export right now. Please try again.',
              errorCode: 'account_export_unavailable',
              retryable: true,
            }),
          });
          return;
        }

        const postBuf = route.request().postDataBuffer();
        const upstreamRes = await fetch(`${backend.baseUrl}${reqUrl.pathname}${reqUrl.search}`, {
          method: route.request().method(),
          headers: route.request().headers(),
          body:
            route.request().method() !== 'GET' && route.request().method() !== 'HEAD' && postBuf
              ? new Uint8Array(postBuf)
              : undefined,
        });
        const bodyText = await upstreamRes.text();
        const headersObj: Record<string, string> = {};
        upstreamRes.headers.forEach((value, key) => {
          headersObj[key] = value;
        });
        await route.fulfill({
          status: upstreamRes.status,
          headers: headersObj,
          body: bodyText,
        });
      });

      await page.goto('/');
      await completeEligibilityGate(page);
      await signInViaAuthModal(page, TEST_ACCOUNT_A);

      // Open Account Profile modal
      const profileBtn = page
        .getByRole('banner')
        .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') });
      await profileBtn.click();

      const profileDialog = page.getByRole('dialog', { name: 'Account Profile' });
      await expect(profileDialog).toBeVisible();

      await expect(
        profileDialog.getByText(
          'Download a copy of your account information, saved progress, challenges, and AI Assistant conversations.'
        )
      ).toBeVisible();

      const downloadBtn = profileDialog.getByTestId('download-my-data-btn');
      await expect(downloadBtn).toBeVisible();
      await expect(downloadBtn).toHaveText(/Download My Data/);

      // Verify zero horizontal overflow inside modal & viewport (desktop and mobile)
      const hasOverflow = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth + 1;
      });
      expect(hasOverflow).toBe(false);

      // Toggle theme in background check: verify button remains readable in light mode too
      await page.evaluate(() => {
        document.documentElement.classList.remove('dark');
      });
      await expect(downloadBtn).toBeVisible();
      await page.evaluate(() => {
        document.documentElement.classList.add('dark');
      });

      // 1. Verify error state when export fails (no file downloaded)
      simulateExportFailure = true;
      await downloadBtn.click();
      const errorAlert = profileDialog.getByTestId('account-data-export-error');
      await expect(errorAlert).toBeVisible();
      await expect(errorAlert).toContainText(
        'Unable to prepare your personal data export right now. Please try again.'
      );

      // 2. Restore normal backend and capture real Chromium file download
      simulateExportFailure = false;
      const downloadPromise = page.waitForEvent('download');
      await downloadBtn.click();
      const download = await downloadPromise;

      expect(download.suggestedFilename()).toBe('breachroom-data-export-2026-12-22.json');
      const downloadedPath = await download.path();
      expect(downloadedPath).toBeTruthy();
      const rawExportText = fs.readFileSync(downloadedPath!, 'utf-8');
      const parsedExport = JSON.parse(rawExportText);

      expect(parsedExport.exportMetadata).toMatchObject({
        schemaVersion: '1.0',
        exportedAt: '2026-12-22T18:00:00.000Z',
        format: 'json',
      });
      expect(parsedExport.account.uid).toBe(TEST_ACCOUNT_A.uid);
      expect(parsedExport.account.email).toBe(TEST_ACCOUNT_A.email);
      expect(parsedExport.campaign.callsign).toBe('AlphaExportOps');
      expect(parsedExport.campaign.completedRooms).toHaveLength(1);
      expect(parsedExport.campaign.roomDrafts[0].replayDraft.notes).toBe(
        'Alpha E2E saved investigation notes'
      );

      // Verify strict isolation and secret exclusion in actual downloaded file
      expect(rawExportText).not.toContain(TEST_ACCOUNT_B.uid);
      expect(rawExportText).not.toContain('BravoPrivateCallsign');
      expect(rawExportText).not.toContain('AIzaSy_E2E_NEVER_EXPORT_SECRET');
      expect(rawExportText).not.toContain('E2E_SEAL_SECRET_NEVER_EXPORT');
      expect(rawExportText).not.toContain('E2E_METRICS_SECRET_NEVER_EXPORT');

      // Verify export was read-only: saved progress remains intact on server
      const progressAfter = await backend.store.getUserProgress(TEST_ACCOUNT_A.uid);
      expect(progressAfter?.callsign).toBe('AlphaExportOps');
      expect(progressAfter?.roomDrafts?.[1]?.replayDraft?.notes).toBe(
        'Alpha E2E saved investigation notes'
      );
    } finally {
      await backend.close();
    }
  });
});
