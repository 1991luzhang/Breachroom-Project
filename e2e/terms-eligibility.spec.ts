import { expect, test } from './helpers/testFixtures';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_ERROR_CODE,
} from '../shared/eligibility';
import {
  assertDomAndLayoutIntegrity,
  installMockFirebaseAuth,
  signInViaAuthModal,
  signOutFromHeader,
  TEST_ACCOUNT_A,
  TEST_ACCOUNT_B,
} from './helpers/breachroomFixtures';

test.describe('Phase 1.5 & 1.6 — Persistent Terms Acceptance & Age Eligibility Enforcement', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__p16_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.clear();
        window.sessionStorage.setItem('__p16_e2e_cleared__', '1');
      }
    });
  });

  test('enforces real backend 403 before guest acceptance, persists opaque sessionStorage token across reload, preserves progress, and re-prompts only when session ends', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Real server enforces 403 eligibility_required on protected guest routes before acceptance
    const blockedSample = await request.post('/api/dynamic-challenges/guest-sample/session', {
      data: {},
    });
    expect(blockedSample.status()).toBe(403);
    expect((await blockedSample.json()).errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const blockedAcademy = await request.get('/api/academy/challenges/aaa-01');
    expect(blockedAcademy.status()).toBe(403);
    expect((await blockedAcademy.json()).errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // Public catalog & health remain accessible without eligibility acceptance
    expect((await request.get('/api/health')).status()).toBe(200);
    expect((await request.get('/api/academy/catalog')).status()).toBe(200);

    let acceptPayload: Record<string, unknown> | null = null;
    page.on('request', (req) => {
      if (req.url().includes('/api/eligibility/accept') && req.method() === 'POST') {
        try {
          acceptPayload = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
        } catch {
          acceptPayload = null;
        }
      }
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const gate = page.getByTestId('eligibility-gate-screen');
    await expect(gate).toBeVisible({ timeout: 20_000 });

    // Gameplay & AI Assistant hidden before acknowledgement
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    const ageCheckbox = page.getByRole('checkbox', {
      name: 'I confirm that I am at least 18 years old.',
    });
    const termsCheckbox = page.getByRole('checkbox', {
      name: 'I agree to the Terms of Use and acknowledge the Privacy Policy.',
    });
    const continueBtn = page.getByTestId('eligibility-continue-btn');

    // Both unchecked by default; Continue disabled; zero extra personal fields; Phase 1.5 temporary wording removed
    await expect(ageCheckbox).not.toBeChecked();
    await expect(termsCheckbox).not.toBeChecked();
    await expect(continueBtn).toBeDisabled();
    await expect(gate.locator('input:not([type="checkbox"])')).toHaveCount(0);
    await expect(gate).not.toContainText(/not permanently saved/i);

    // Light/dark theme + narrow 320x640 layout integrity
    await assertDomAndLayoutIntegrity(page, 'Eligibility Screen (Dark Mode)');
    await page.getByTestId('global-theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await assertDomAndLayoutIntegrity(page, 'Eligibility Screen (Light Mode)');

    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await assertDomAndLayoutIntegrity(page, 'Eligibility Screen (320x640 Mobile)');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    // Contact Support (mailto & feedback modal) accessible before Continue
    await expect(page.getByRole('link', { name: /breachroom2026@gmail\.com/i })).toBeVisible();
    await page.getByRole('button', { name: /Report a Bug/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Close feedback dialog/i }).click();

    // Only one checkbox selected -> Continue stays disabled
    await ageCheckbox.check();
    await expect(ageCheckbox).toBeChecked();
    await expect(continueBtn).toBeDisabled();

    // Open & close Terms of Use -> does not accept gate and preserves checkbox state
    await page.getByTestId('eligibility-terms-link').click();
    await expect(page.getByTestId('terms-of-service-page')).toBeVisible();
    await page.getByTestId('terms-of-service-back-btn').click();
    await expect(gate).toBeVisible();
    await expect(ageCheckbox).toBeChecked();
    await expect(termsCheckbox).not.toBeChecked();
    await expect(continueBtn).toBeDisabled();

    // Open & close Privacy Policy -> preserves checkbox state (including via Browser Back)
    await page.getByTestId('eligibility-privacy-link').click();
    await expect(page.getByTestId('privacy-policy-page')).toBeVisible();
    await page.goBack();
    await expect(gate).toBeVisible();
    await expect(ageCheckbox).toBeChecked();
    await expect(termsCheckbox).not.toBeChecked();

    // Uncheck age & check terms only -> still disabled
    await ageCheckbox.uncheck();
    await termsCheckbox.check();
    await expect(ageCheckbox).not.toBeChecked();
    await expect(termsCheckbox).toBeChecked();
    await expect(continueBtn).toBeDisabled();

    // Keyboard check age box -> both checked -> Continue enabled
    await ageCheckbox.focus();
    await page.keyboard.press('Space');
    await expect(ageCheckbox).toBeChecked();
    await expect(continueBtn).toBeEnabled();

    await continueBtn.click();

    // Gameplay & AI Assistant now available after real server acceptance
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();

    // Verify explicit policy versions sent to real POST /api/eligibility/accept
    expect(acceptPayload).toEqual({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });

    // Opaque guest token stored ONLY in sessionStorage; zero consent keys in localStorage or cookies
    const storageAudit = await page.evaluate(() => {
      const lsConsent = Object.keys(window.localStorage).filter((k) =>
        /consent|eligib|age_confirm|terms_accept/i.test(k)
      );
      const ssRaw = window.sessionStorage.getItem('breachroom_guest_eligibility_v1');
      return {
        lsConsent,
        cookies: document.cookie,
        ssParsed: ssRaw ? JSON.parse(ssRaw) : null,
      };
    });
    expect(storageAudit.lsConsent).toEqual([]);
    expect(storageAudit.ssParsed?.token).toBeTruthy();
    expect(storageAudit.ssParsed?.termsVersion).toBe(CURRENT_TERMS_VERSION);
    expect(storageAudit.ssParsed?.privacyVersion).toBe(CURRENT_PRIVACY_VERSION);

    // Create guest Room 01 draft note, then reload -> guest session token persists across reload WITHOUT re-prompting!
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    const notesBox = page.locator('#campaign-room-notes-1');
    await expect(notesBox).toBeVisible();
    await notesBox.fill('Phase 1.6 preserved draft note');
    await expect(page.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved', {
      timeout: 10_000,
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('eligibility-checking-screen')).toBeHidden({ timeout: 15_000 });
    await expect(gate).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });

    // Draft note preserved across reload
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$|^Resume$/i }).first().click();
    await expect(page.locator('#campaign-room-notes-1')).toHaveValue('Phase 1.6 preserved draft note');

    // Simulate closing/clearing browser session (removing sessionStorage token) -> re-prompts cleanly while keeping guest progress
    await page.evaluate(() => {
      window.sessionStorage.removeItem('breachroom_guest_eligibility_v1');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$|^Resume$/i }).first().click();
    await expect(page.locator('#campaign-room-notes-1')).toHaveValue('Phase 1.6 preserved draft note');

    expect(pageErrors).toEqual([]);
  });

  test('persists authenticated acceptance across reloads and sign-in/out, isolates accounts, fails closed on 503 with retry, and re-prompts on policy version bump', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const auth = await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A, TEST_ACCOUNT_B],
      preAcceptAccounts: false,
    });

    await page.route('**/api/account/progress', async (route) => {
      const uid = auth.getActiveAccount()?.uid ?? TEST_ACCOUNT_A.uid;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid,
            callsign: uid === TEST_ACCOUNT_A.uid ? 'VerifiedP16A' : 'VerifiedP16B',
            completedRooms:
              uid === TEST_ACCOUNT_A.uid
                ? {
                    1: {
                      roomId: 1,
                      bestScore: 960,
                      bestTimeSeconds: 40,
                      hintsUsed: 0,
                      attempts: 1,
                      evaluatedAttempts: 1,
                      outcome: 'solved',
                      firstAttemptSuccess: true,
                      forfeited: false,
                      completedAt: new Date().toISOString(),
                      verified: true,
                    },
                  }
                : {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: {
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            tutorQuota: { unlimited: false, dailyUsed: 0, dailyLimit: 25, monthlyUsed: 0, monthlyLimit: 300 },
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
            canGenerateDynamic: true,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const gate = page.getByTestId('eligibility-gate-screen');
    await expect(gate).toBeVisible({ timeout: 20_000 });

    // 1. Sign in as Account A before accepting -> stays on eligibility gate with account email context
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(gate).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('eligibility-account-context')).toContainText(TEST_ACCOUNT_A.email);
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    // 2. Accept as Account A -> unlocks gameplay, AI Assistant, and existing account progress
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();

    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByText(/960 pts/i)).toBeVisible();

    // Verify explicit policy versions were submitted
    const payloads = auth.eligibility.getAcceptPayloads();
    expect(payloads[0]).toEqual({
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });

    // 3. Reload -> Account A stays accepted without re-prompting
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('eligibility-checking-screen')).toBeHidden({ timeout: 15_000 });
    await expect(gate).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });

    // 4. Sign out and sign in as Account B (unaccepted) -> MUST NOT inherit Account A's acceptance
    await signOutFromHeader(page);
    await expect(gate).toBeVisible({ timeout: 15_000 });
    await signInViaAuthModal(page, TEST_ACCOUNT_B);
    await expect(gate).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('eligibility-account-context')).toContainText(TEST_ACCOUNT_B.email);

    // 5. Simulate 503 verification outage -> fail closed with Retry Verification button (never unlocks)
    auth.eligibility.setFailStatus(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('eligibility-error-screen')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeHidden();
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    // Recover & click Retry Verification -> eligibility gate returns cleanly
    auth.eligibility.setFailStatus(false);
    await page.getByTestId('eligibility-retry-btn').click();
    await expect(gate).toBeVisible({ timeout: 15_000 });

    // Accept as Account B
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });

    // 6. Simulate policy version bump -> reload forces re-acceptance with clear re-acceptance notice
    auth.eligibility.setRequiredVersions('2026-12-31-v2', '2026-12-31-v2');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(gate).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('eligibility-reacceptance-notice')).toBeVisible();
    await expect(page.getByTestId('eligibility-age-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('eligibility-terms-checkbox')).not.toBeChecked();

    expect(pageErrors).toEqual([]);
  });
});
