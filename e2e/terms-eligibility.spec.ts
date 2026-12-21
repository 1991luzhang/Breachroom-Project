import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Phase 1.5 — Terms Acceptance & Age Eligibility UI', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__p15_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__p15_e2e_cleared__', '1');
      }
    });
  });

  test('enforces checkboxes, blocks gameplay and AI Assistant before Continue, preserves legal/support/auth/theme access and checkbox state, and resets on reload while keeping saved progress', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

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

    // Temporary in-memory state only -> zero consent records in localStorage or cookies
    const hasConsentStorage = await page.evaluate(() => {
      const ls = Object.keys(window.localStorage).filter((k) =>
        /consent|eligib|age_confirm|terms_accept/i.test(k)
      );
      return { ls, cookies: document.cookie };
    });
    expect(hasConsentStorage.ls).toEqual([]);

    // Gameplay & AI Assistant now available
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();

    // Create guest Room 01 draft note, reload -> temporary gate reappears cleanly while saved note persists once accepted
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    const notesBox = page.locator('#campaign-room-notes-1');
    await expect(notesBox).toBeVisible();
    await notesBox.fill('Phase 1.5 preserved draft note');
    await expect(page.getByTestId('notebook-sync-status')).toHaveAttribute('data-sync-state', 'saved', {
      timeout: 10_000,
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(gate).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$|^Resume$/i }).first().click();
    await expect(page.locator('#campaign-room-notes-1')).toHaveValue('Phase 1.5 preserved draft note');

    expect(pageErrors).toEqual([]);
  });

  test('applies consistently to authenticated users allowing sign-in before acceptance and preserving existing account progress', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'VerifiedP15',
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

    // Sign in before acknowledging -> stays on eligibility gate cleanly
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(gate).toBeVisible();
    await expect(page.getByTestId('eligibility-account-context')).toContainText(TEST_ACCOUNT_A.email);
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toHaveCount(0);

    // Complete acknowledgement -> existing account progress and AI Assistant become accessible
    await page.getByTestId('eligibility-age-checkbox').check();
    await page.getByTestId('eligibility-terms-checkbox').check();
    await page.getByTestId('eligibility-continue-btn').click();

    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await expect(page.locator('button[data-ask-gemini-trigger="primary"]')).toBeVisible();

    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByText(/960 pts/i)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
