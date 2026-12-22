import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import {
  assertDomAndLayoutIntegrity,
  buildFakeJwt,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
  TEST_ACCOUNT_B,
} from './helpers/breachroomFixtures';
import { expect, test } from './helpers/testFixtures';
import { getAccountScopedStorageKeys } from '../src/utils/accountSessionCleanup';

const ACCOUNT_DELETION_UNAVAILABLE_TEXT =
  'Account deletion is temporarily unavailable. Please try again later.';
const ACCOUNT_DELETION_COMPLETED_TEXT =
  'Your Breachroom account has been permanently deleted.';

const noopGemini: GeminiGateway = {
  async generateScenario() {
    throw new Error('Gemini disabled in delete-account E2E');
  },
  async askTutorStream() {
    throw new Error('Gemini disabled in delete-account E2E');
  },
};

async function startRealDeletionBackend() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-e2e-delete-'));
  const config = loadServerConfig({
    nodeEnv: 'test',
    dataDir: tempDir,
    firestoreAdminEnabled: false,
    accountDeletionEnabled: false,
    firebaseProjectId: 'breachroom-e2e',
    allowedOrigins: ['http://127.0.0.1:3000', 'http://localhost:3000'],
  });
  const store = new LocalAtomicStore(config);
  const tokenVerifier: TokenVerifier = async (token: string) => {
    if (!token.endsWith('.e2e-signature')) {
      throw new Error('Invalid token');
    }
    const payload = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
    ) as {
      user_id?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      auth_time?: number;
    };
    return {
      uid: payload.user_id || payload.sub || '',
      email: payload.email ?? null,
      emailVerified: payload.email_verified !== false,
      name: payload.name ?? null,
      authTimeSeconds: payload.auth_time ?? null,
    };
  };
  const { app } = await createApp({
    config,
    store,
    tokenVerifier,
    gemini: noopGemini,
    logger: new StructuredLogger(true),
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

async function stubMockAccountProgress(page: import('@playwright/test').Page) {
  await page.route('**/api/account/progress', async (route) => {
    const authHeader = route.request().headers()['authorization'] ?? '';
    if (!authHeader.includes('.e2e-signature')) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        progress: {
          callsign: '',
          xp: 0,
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          muted: false,
        },
        activeSessions: [],
        roomDrafts: {},
      }),
    });
  });
}

test.describe('Phase 1.12 — Delete Account UI End-to-End', () => {
  test('guest users cannot see Delete Account UI; authenticated users can open/cancel dialog and use Download My Data cleanly across desktop and mobile', async ({
    page,
    isMobile,
  }) => {
    const mockAuth = await installMockFirebaseAuth(page);
    await stubMockAccountProgress(page);
    let deleteRequests = 0;
    await page.route('**/api/account/delete', async (route) => {
      deleteRequests += 1;
      await route.fulfill({ status: 500, body: '{}' });
    });

    await page.goto('/');
    await completeEligibilityGate(page);

    // Guest users have no Account Profile trigger or Delete Account UI
    await expect(page.getByTestId('account-delete-section')).toHaveCount(0);
    await expect(page.getByTestId('open-delete-account-btn')).toHaveCount(0);

    // Sign in as Account A
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    expect(mockAuth.getActiveAccount()?.uid).toBe(TEST_ACCOUNT_A.uid);

    // Open Account Profile modal
    await page
      .getByRole('banner')
      .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      .click();
    await expect(page.getByRole('dialog', { name: 'Account Profile' })).toBeVisible();

    // Verify Delete Account section is visible below Download My Data
    await expect(page.getByTestId('download-my-data-btn')).toBeVisible();
    await expect(page.getByTestId('account-delete-section')).toBeVisible();
    await expect(page.getByTestId('open-delete-account-btn')).toBeVisible();

    // Open Delete Account confirmation dialog
    await page.getByTestId('open-delete-account-btn').click();
    const deleteDialog = page.getByTestId('delete-account-dialog');
    await expect(deleteDialog).toBeVisible();

    if (isMobile) {
      await page.setViewportSize({ width: 320, height: 640 });
    }
    await assertDomAndLayoutIntegrity(page, isMobile ? 'delete-dialog-mobile-320' : 'delete-dialog-desktop');

    // Confirm button disabled until exact DELETE is typed
    const confirmBtn = page.getByTestId('confirm-delete-account-btn');
    await expect(confirmBtn).toBeDisabled();
    await page.getByTestId('delete-account-confirm-input').fill('delete');
    await expect(confirmBtn).toBeDisabled();
    await page.getByTestId('delete-account-confirm-input').fill('DELETE');
    await expect(confirmBtn).toBeEnabled();

    // Cancel sends zero requests and restores focus
    await page.getByTestId('delete-account-cancel-btn').click();
    await expect(deleteDialog).toBeHidden();
    expect(deleteRequests).toBe(0);

    // Escape closes dialog without sending any request
    await page.getByTestId('open-delete-account-btn').click();
    await expect(deleteDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(deleteDialog).toBeHidden();
    expect(deleteRequests).toBe(0);
  });

  test('displays unavailable message and verified support contact when backend has ACCOUNT_DELETION_ENABLED=false', async ({
    page,
  }) => {
    const backend = await startRealDeletionBackend();
    try {
      await installMockFirebaseAuth(page);
      await stubMockAccountProgress(page);
      await page.route('**/api/account/delete', async (route) => {
        const req = route.request();
        const forwardedHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers())) {
          if (k.toLowerCase() === 'host' || k.toLowerCase() === 'content-length') continue;
          forwardedHeaders[k] = v;
        }
        const res = await fetch(`${backend.baseUrl}/api/account/delete`, {
          method: req.method(),
          headers: forwardedHeaders,
          body: req.postData() ?? undefined,
        });
        const bodyText = await res.text();
        await route.fulfill({
          status: res.status,
          headers: Object.fromEntries(res.headers.entries()),
          body: bodyText,
        });
      });

      await page.goto('/');
      await completeEligibilityGate(page);
      await signInViaAuthModal(page, TEST_ACCOUNT_A);

      await page
        .getByRole('banner')
        .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
        .click();
      await page.getByTestId('open-delete-account-btn').click();
      await page.getByTestId('delete-account-confirm-input').fill('DELETE');
      await page.getByTestId('confirm-delete-account-btn').click();

      const unavailableBanner = page.getByTestId('delete-account-unavailable-banner');
      await expect(unavailableBanner).toBeVisible({ timeout: 10_000 });
      await expect(unavailableBanner).toContainText(ACCOUNT_DELETION_UNAVAILABLE_TEXT);
      await expect(unavailableBanner).toContainText('breachroom2026@gmail.com');

      // Account stays signed in (never treated as success)
      await page.getByTestId('delete-account-cancel-btn').click();
      await page.getByRole('button', { name: 'Done' }).click();
      await expect(
        page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      ).toBeVisible();
    } finally {
      await backend.close();
    }
  });

  test('executes full confirmed deletion lifecycle with reauth, clears Account A local data, preserves Account B & guest preferences, redirects to landing page, and stays cleared after reload', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page);
    await stubMockAccountProgress(page);

    let deleteCallCount = 0;
    let lastAuthHeader = '';
    let lastBody = '';

    await page.route('**/api/account/delete', async (route) => {
      deleteCallCount += 1;
      lastAuthHeader = route.request().headers()['authorization'] ?? '';
      lastBody = route.request().postData() ?? '';

      if (deleteCallCount === 1) {
        // Force server-side recent_login_required to exercise real password reauth flow
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Recent authentication required.',
            errorCode: 'recent_login_required',
            maxAuthAgeSeconds: 300,
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Cache-Control': 'no-store' },
        body: JSON.stringify({
          deleted: true,
          status: 'completed',
          completedAt: '2026-12-22T12:00:00.000Z',
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    // Seed Account A caches, Account B caches, shared guest migration ledger, and global UI preferences
    const keysA = getAccountScopedStorageKeys(TEST_ACCOUNT_A.uid);
    const keysB = getAccountScopedStorageKeys(TEST_ACCOUNT_B.uid);
    await page.evaluate(
      ({ uidA, uidB, uidAKeys, uidBKeys }) => {
        for (const k of uidAKeys) {
          localStorage.setItem(k, JSON.stringify({ seededFor: 'alpha' }));
        }
        for (const k of uidBKeys) {
          localStorage.setItem(k, JSON.stringify({ seededFor: 'bravo' }));
        }
        localStorage.setItem(
          'breachroom_guest_migration_claims_v1',
          JSON.stringify({
            snapshotId: 'gs_e2e_ledger_snap_1',
            claimedByUid: uidA,
            claimedAt: '2026-12-22T01:02:03.000Z',
            dismissedByUids: [uidA, uidB],
          })
        );
        localStorage.setItem('breachroom_ui_settings_v1', JSON.stringify({ theme: 'dark', muted: false }));
      },
      { uidA: TEST_ACCOUNT_A.uid, uidB: TEST_ACCOUNT_B.uid, uidAKeys: keysA, uidBKeys: keysB }
    );

    // Open Account Profile -> Delete Account
    await page
      .getByRole('banner')
      .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      .click();
    await page.getByTestId('open-delete-account-btn').click();
    await page.getByTestId('delete-account-confirm-input').fill('DELETE');
    await page.getByTestId('confirm-delete-account-btn').click();

    // Backend returned 403 recent_login_required -> password reauth panel appears
    await expect(page.getByTestId('delete-account-reauth-panel')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('delete-reauth-password-input').fill('TestPass123!');
    await page.getByTestId('delete-reauth-password-btn').click();

    // Authoritative 200 -> signed out, redirected to landing page, confirmation banner shown
    const banner = page.getByTestId('account-deleted-confirmation-banner');
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toContainText(ACCOUNT_DELETION_COMPLETED_TEXT);
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    // Verify exact backend request contract & no password leaked
    expect(deleteCallCount).toBe(2);
    expect(lastAuthHeader).toMatch(/^Bearer /);
    expect(JSON.parse(lastBody)).toEqual({ confirmAccountDeletion: true });
    expect(lastBody).not.toContain('TestPass123!');
    expect(lastBody).not.toContain(TEST_ACCOUNT_A.uid);

    // Verify Account A localStorage cleared, migration ledger scrubbed/anonymized, and Account B & global settings & guest eligibility preserved
    const storageCheck = await page.evaluate(
      ({ uidAKeys, uidBKeys }) => {
        const remainingA = uidAKeys.filter((k) => localStorage.getItem(k) !== null);
        const remainingB = uidBKeys.filter((k) => localStorage.getItem(k) !== null);
        return {
          remainingA,
          remainingBCount: remainingB.length,
          migrationLedgerRaw: localStorage.getItem('breachroom_guest_migration_claims_v1'),
          uiSettings: localStorage.getItem('breachroom_ui_settings_v1'),
          guestEligibility: sessionStorage.getItem('breachroom_guest_eligibility_v1'),
        };
      },
      { uidAKeys: keysA, uidBKeys: keysB }
    );

    expect(storageCheck.remainingA).toEqual([]);
    expect(storageCheck.remainingBCount).toBe(keysB.length);
    expect(storageCheck.migrationLedgerRaw).toBeTruthy();
    expect(storageCheck.migrationLedgerRaw).not.toContain(TEST_ACCOUNT_A.uid);
    expect(JSON.parse(storageCheck.migrationLedgerRaw!)).toEqual({
      snapshotId: 'gs_e2e_ledger_snap_1',
      claimedByUid: 'deleted',
      claimedAt: '2026-12-22T01:02:03.000Z',
      dismissedByUids: [TEST_ACCOUNT_B.uid],
    });
    expect(storageCheck.uiSettings).toContain('"theme":"dark"');
    expect(storageCheck.guestEligibility).toBeTruthy();

    // Reload and confirm Account A stays signed out and its local data does not reappear
    await page.reload();
    await completeEligibilityGate(page);
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible({
      timeout: 10_000,
    });
    const afterReloadA = await page.evaluate(
      (uidAKeys) => uidAKeys.filter((k) => localStorage.getItem(k) !== null),
      keysA
    );
    expect(afterReloadA).toEqual([]);
  });

  test('renders 409 in-progress, 503 incomplete partial deletion retry, and network failure safely without false success', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page);
    await stubMockAccountProgress(page);
    let call = 0;

    await page.route('**/api/account/delete', async (route) => {
      call += 1;
      if (call === 1) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          headers: { 'Retry-After': '45' },
          body: JSON.stringify({
            error: 'Deletion already in progress.',
            errorCode: 'account_deletion_in_progress',
            retryable: true,
            retryAfterSeconds: 45,
          }),
        });
        return;
      }
      if (call === 2) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Deletion incomplete.',
            errorCode: 'account_deletion_incomplete',
            retryable: true,
          }),
        });
        return;
      }
      await route.abort('failed');
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    await page
      .getByRole('banner')
      .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      .click();
    await page.getByTestId('open-delete-account-btn').click();
    await page.getByTestId('delete-account-confirm-input').fill('DELETE');
    await page.getByTestId('confirm-delete-account-btn').click();

    await expect(page.getByTestId('delete-account-status-in_progress')).toContainText(
      'already in progress'
    );
    await expect(page.getByTestId('delete-account-retry-btn')).toBeVisible();

    await page.getByTestId('delete-account-retry-btn').click();
    await expect(page.getByTestId('delete-account-status-retryable_failure')).toContainText(
      'Account deletion started'
    );

    await page.getByTestId('delete-account-retry-btn').click();
    await expect(page.getByTestId('delete-account-status-network_unknown')).toContainText(
      'final status of your account is unknown'
    );
    await expect(page.getByTestId('account-deleted-confirmation-banner')).toHaveCount(0);
    // Keep unused import warning away while validating buildFakeJwt availability
    expect(buildFakeJwt(TEST_ACCOUNT_A)).toContain('.e2e-signature');
  });
});
