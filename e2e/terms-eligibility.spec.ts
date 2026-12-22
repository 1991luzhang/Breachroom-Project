import { expect, test } from './helpers/testFixtures';
import {
  ELIGIBILITY_ERROR_CODE,
  ELIGIBILITY_TOKEN_HEADER,
} from '../shared/eligibility';
import { GUEST_ELIGIBILITY_STORAGE_KEY } from '../src/utils/eligibilityTransport';
import {
  assertDomAndLayoutIntegrity,
  installMockFirebaseAuth,
  signInViaAuthModal,
  signOutFromHeader,
  TEST_ACCOUNT_A,
  TEST_ACCOUNT_B,
} from './helpers/breachroomFixtures';

test.describe('Phase 1.5 & 1.6 — Terms Acceptance, Age Eligibility & Server Enforcement', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__p16_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__p16_e2e_cleared__', '1');
      }
    });
  });

  test('enforces checkboxes and server-side guest gating, stores guest token in sessionStorage only across reload, and clears gate cleanly when session resets while preserving saved progress', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Real backend API enforcement: unaccepted guest gets 403 eligibility_required -> accepts -> 200
    const blockedGuestApi = await request.post('/api/dynamic-challenges/guest-sample/session', {
      data: {},
    });
    expect(blockedGuestApi.status()).toBe(403);
    const blockedJson = (await blockedGuestApi.json()) as { errorCode?: string };
    expect(blockedJson.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const acceptApi = await request.post('/api/eligibility/accept', {
      data: { ageConfirmed: true, termsAccepted: true },
    });
    expect(acceptApi.status()).toBe(200);
    const acceptJson = (await acceptApi.json()) as { guestToken?: string };
    expect(typeof acceptJson.guestToken).toBe('string');

    const allowedGuestApi = await request.post('/api/dynamic-challenges/guest-sample/session', {
      headers: { [ELIGIBILITY_TOKEN_HEADER]: acceptJson.guestToken! },
      data: {},
    });
    expect(allowedGuestApi.status()).toBe(200);

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const gate = page.getByTestId('eligibility-gate-screen');
    await expect(gate).toBeVisible({ timeout: 20_000 });

    // Gameplay & AI Assistant hidden before acknowledgement
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeHidden();
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    // Phase 1.6 accurate session persistence wording
    await expect(page.getByTestId('eligibility-persistence-note')).toContainText(
      'current browser session'
    );

    const ageCheckbox = page.getByRole('checkbox', {
      name: 'I confirm that I am at least 18 years old.',
    });
    const termsCheckbox = page.getByRole('checkbox', {
      name: 'I agree to the Terms of Use and acknowledge the Privacy Policy.',
    });
    const continueBtn = page.getByTestId('eligibility-continue-btn');

    // Both unchecked by default; Continue disabled; zero extra personal fields
    await expect(ageCheckbox).not.toBeChecked();
    await expect(termsCheckbox).not.toBeChecked();
    await expect(continueBtn).toBeDisabled();
    await expect(gate.locator('input:not([type="checkbox"])')).toHaveCount(0);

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

    // Gameplay & AI Assistant now available
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();

    // Guest token is persisted in sessionStorage ONLY (zero consent records in localStorage or cookies)
    const storageCheck = await page.evaluate((storageKey) => {
      const lsConsent = Object.keys(window.localStorage).filter((k) =>
        /consent|eligib|age_confirm|terms_accept/i.test(k)
      );
      return {
        lsConsent,
        sessionVal: window.sessionStorage.getItem(storageKey),
        cookies: document.cookie,
      };
    }, GUEST_ELIGIBILITY_STORAGE_KEY);
    expect(storageCheck.lsConsent).toEqual([]);
    expect(storageCheck.sessionVal).toContain('bre1.');
    expect(storageCheck.cookies).not.toContain('breachroom_guest_eligibility');

    // Create guest Room 01 draft note, reload in SAME browser session -> stays accepted & draft preserved
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    const notesBox = page.locator('#campaign-room-notes-1');
    await expect(notesBox).toBeVisible();
    await notesBox.fill('Phase 1.6 preserved draft note');
    await expect(page.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved', {
      timeout: 10_000,
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(gate).toHaveCount(0);

    // Clearing only sessionStorage guest token simulates a fresh browser session -> re-prompts cleanly while keeping saved note
    await page.evaluate((storageKey) => {
      window.sessionStorage.removeItem(storageKey);
    }, GUEST_ELIGIBILITY_STORAGE_KEY);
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

  test('persists UID-scoped acceptance for authenticated users, isolates accounts, bypasses returning sessions, and re-prompts on policy version bumps', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const authMock = await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A, TEST_ACCOUNT_B],
      eligibility: { requireAccountAcceptance: true },
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'VerifiedP16',
            completedRooms: {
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
            },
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

    // Sign in as Account A before acknowledging -> stays on eligibility gate with persistent account wording
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(gate).toBeVisible();
    await expect(page.getByTestId('eligibility-account-context')).toContainText(TEST_ACCOUNT_A.email);
    await expect(page.getByTestId('eligibility-persistence-note')).toContainText(
      'saved to your signed-in account'
    );
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    // Complete acknowledgement -> unlocks account progress, AI Assistant, and persists to Firestore
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();

    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();
    expect(authMock.getUserAcceptance(TEST_ACCOUNT_A.uid)).toBeTruthy();

    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByText(/960 pts/i)).toBeVisible();

    // Returning session for Account A (reload) bypasses the gate automatically
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(gate).toHaveCount(0);

    // Sign out -> Account A had no guest sessionStorage token -> gate reappears -> sign in as Account B -> Account B MUST remain gated
    await signOutFromHeader(page);
    await expect(gate).toBeVisible({ timeout: 15_000 });

    await signInViaAuthModal(page, TEST_ACCOUNT_B);
    await expect(gate).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('eligibility-account-context')).toContainText(TEST_ACCOUNT_B.email);
    await expect(page.getByTestId('eligibility-age-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('eligibility-terms-checkbox')).not.toBeChecked();

    // Switch back to Account A -> bypasses gate cleanly; then simulate policy version bump -> re-prompts Account A
    await signOutFromHeader(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 15_000,
    });

    authMock.setRequiredPolicyVersions('2027-01-15-v2', '2027-01-15-v2');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('eligibility-age-checkbox')).not.toBeChecked();
    await expect(page.getByTestId('eligibility-terms-checkbox')).not.toBeChecked();

    expect(pageErrors).toEqual([]);
  });
});
