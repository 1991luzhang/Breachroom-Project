import { expect, test } from './helpers/testFixtures';
import {
  acquireLocalGuestEligibilityHeaders,
  assertDomAndLayoutIntegrity,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Phase 1.2 — Standalone Terms of Service & Legal Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__terms_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__terms_e2e_cleared__', '1');
      }
    });
  });

  test('displays Terms of Service link alongside Privacy Policy for guests, preserves Campaign Room 01 state, supports light/dark and 320px mobile, and keeps existing footer controls working', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    await expect(footer).toBeVisible();

    await expect(footer.getByRole('link', { name: 'breachroom2026@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:breachroom2026@gmail.com'
    );
    await expect(footer.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute(
      'href',
      '/privacy-policy'
    );
    const termsLink = footer.getByRole('link', { name: 'Terms of Service' });
    await expect(termsLink).toBeVisible();
    await expect(termsLink).toHaveAttribute('href', '/terms-of-service');
    await expect(footer.getByRole('button', { name: /Share Feedback/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Report a Bug/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Request a Feature/i })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Home with Terms of Service Footer Link');

    // Enter Campaign Room 01 and create unsaved puzzle state
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    await page.getByRole('button', { name: /Flag Phishing/i }).click();
    await page.getByRole('button', { name: /Extract Domain IOC/i }).click();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();
    await expect(page.getByText(/Active SSO Spoof Domain:\s*rnicrosoft-sso\.com/i)).toBeVisible();

    // Open Terms of Service from footer while inside Room 01
    await termsLink.click();
    const termsPage = page.getByTestId('terms-of-service-page');
    await expect(termsPage).toBeVisible();
    await expect(page.getByTestId('privacy-policy-page')).toBeHidden();
    await expect(page).toHaveURL(/\/terms-of-service$/);
    await expect(
      termsPage.getByRole('heading', { level: 1, name: 'Terms of Service' })
    ).toBeVisible();
    await expect(termsPage).toContainText('Draft pending owner approval');
    await expect(termsPage).toContainText('Simulated Training Only');
    await expect(termsPage).toContainText('breachroom2026@gmail.com');
    await expect(page.getByTestId('terms-of-service-back-btn')).toContainText('Back to Room 01');
    await assertDomAndLayoutIntegrity(page, 'Terms of Service Page (Dark Mode)');

    // Toggle to Light Mode and verify layout integrity
    const themeToggle = page.getByTestId('global-theme-toggle');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await assertDomAndLayoutIntegrity(page, 'Terms of Service Page (Light Mode)');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Verify narrow 320px mobile readability with zero horizontal overflow
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await assertDomAndLayoutIntegrity(page, 'Terms of Service Page (320px Mobile)');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    // Close Terms of Service using Back button and verify Room 01 state is preserved
    await page.getByTestId('terms-of-service-back-btn').click();
    await expect(termsPage).toBeHidden();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();
    await expect(page.getByText(/Active SSO Spoof Domain:\s*rnicrosoft-sso\.com/i)).toBeVisible();

    // Verify existing footer Report a Bug dialog still works
    await footer.getByRole('button', { name: /Report a Bug/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('allows authenticated users to open and close Terms of Service while preserving unsaved Academy draft state', async ({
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
            callsign: 'TermsTester',
            completedRooms: {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: {
            authenticated: true,
            tier: 'free',
            status: 'active',
            unlimitedQuota: false,
            isDeveloper: false,
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
            canGenerateDynamic: true,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    const guestEligHeaders = await acquireLocalGuestEligibilityHeaders(page.request);
    await page.route('**/api/academy/challenges/**', async (route) => {
      const headers = { ...route.request().headers(), ...guestEligHeaders };
      delete headers.authorization;
      await route.continue({ headers });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });
    const openLabBtn = page
      .getByRole('region', { name: 'Academy challenges list' })
      .getByRole('button', { name: /^Investigate$/i })
      .first();
    await expect(openLabBtn).toBeVisible({ timeout: 15_000 });
    await openLabBtn.click();

    const notesTextarea = page.locator('textarea').first();
    await expect(notesTextarea).toBeVisible({ timeout: 15_000 });
    const draftNote = 'Unsaved Phase 1.2 Academy verification note — must survive Terms view.';
    await notesTextarea.fill(draftNote);
    await expect(notesTextarea).toHaveValue(draftNote);

    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    await footer.getByRole('link', { name: 'Terms of Service' }).click();

    const termsPage = page.getByTestId('terms-of-service-page');
    await expect(termsPage).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Terms of Service Page (Authenticated)');

    await page.getByTestId('terms-of-service-back-btn-bottom').click();
    await expect(termsPage).toBeHidden();
    await expect(notesTextarea).toBeVisible();
    await expect(notesTextarea).toHaveValue(draftNote);

    expect(pageErrors).toEqual([]);
  });

  test('navigates cleanly between Terms of Service and Privacy Policy without overlapping views, history bloat, or losing Room 01 state', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      const w = window as unknown as { __breachroomPushStateCount?: number };
      w.__breachroomPushStateCount = 0;
      const origPushState = window.history.pushState.bind(window.history);
      window.history.pushState = function (...args: Parameters<History['pushState']>) {
        w.__breachroomPushStateCount = (w.__breachroomPushStateCount ?? 0) + 1;
        return origPushState(...args);
      };
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    // Home -> Campaign -> Room 01 with unsaved puzzle action
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await page.getByRole('button', { name: /Flag Phishing/i }).click();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();

    const pushesAtRoom = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );

    const termsPage = page.getByTestId('terms-of-service-page');
    const policyPage = page.getByTestId('privacy-policy-page');

    // Open Terms of Service from footer
    await page.getByTestId('terms-of-service-link').click();
    await expect(termsPage).toBeVisible();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/terms-of-service$/);
    expect(
      await page.evaluate(
        () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
      )
    ).toBe(pushesAtRoom + 1);

    // Switch to Privacy Policy via in-body Privacy Policy link inside Terms
    await page.getByTestId('terms-privacy-policy-link').click();
    await expect(policyPage).toBeVisible();
    await expect(termsPage).toBeHidden();
    await expect(page).toHaveURL(/\/privacy-policy$/);
    expect(
      await page.evaluate(
        () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
      )
    ).toBe(pushesAtRoom + 2);

    // Browser Back steps cleanly Privacy Policy -> Terms of Service
    await page.goBack();
    await expect(termsPage).toBeVisible();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/terms-of-service$/);

    // Browser Forward steps cleanly Terms of Service -> Privacy Policy
    await page.goForward();
    await expect(policyPage).toBeVisible();
    await expect(termsPage).toBeHidden();
    await expect(page).toHaveURL(/\/privacy-policy$/);

    // Switch back to Terms from footer and then close with single-click Back to Room 01
    await page.getByTestId('terms-of-service-link').click();
    await expect(termsPage).toBeVisible();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/terms-of-service$/);

    const pushesBeforeClose = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );

    await page.getByTestId('terms-of-service-back-btn').click();
    await expect(termsPage).toBeHidden();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();

    // Closing must NOT push redundant history entries
    expect(
      await page.evaluate(
        () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
      )
    ).toBe(pushesBeforeClose);

    // Pressing Browser Back from Room 01 goes to Campaign hub, never reopening Terms or Privacy
    await page.goBack();
    await expect(termsPage).toBeHidden();
    await expect(policyPage).toBeHidden();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Table of Contents links scroll smoothly without history bloat and preserve Dynamic Challenge workspace state', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      const w = window as unknown as { __breachroomPushStateCount?: number };
      w.__breachroomPushStateCount = 0;
      const origPushState = window.history.pushState.bind(window.history);
      window.history.pushState = function (...args: Parameters<History['pushState']>) {
        w.__breachroomPushStateCount = (w.__breachroomPushStateCount ?? 0) + 1;
        return origPushState(...args);
      };
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    // Launch Dynamic Challenge guest sample and create unsaved selection + notes
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await expect(sectionsNav).toBeVisible({ timeout: 15_000 });
    await sectionsNav.getByRole('button', { name: /Library/i }).click();

    const library = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(library).toBeVisible({ timeout: 15_000 });
    await library.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i }).first().click();

    const taskField = page.locator('[data-investigation-task-field="exfil_mechanism"]');
    await expect(taskField).toBeVisible({ timeout: 15_000 });

    const firstOptionRadio = taskField.getByRole('radio').first();
    await firstOptionRadio.check();
    await expect(firstOptionRadio).toBeChecked();

    const notesTextarea = page.locator('textarea').first();
    await expect(notesTextarea).toBeVisible();
    const dynamicDraftNote = 'Unsaved Dynamic Challenge note — must survive Terms TOC clicks.';
    await notesTextarea.fill(dynamicDraftNote);
    await expect(notesTextarea).toHaveValue(dynamicDraftNote);

    await page.getByTestId('terms-of-service-link').click();
    const termsPage = page.getByTestId('terms-of-service-page');
    await expect(termsPage).toBeVisible();
    await expect(page).toHaveURL(/\/terms-of-service$/);

    const pushesBeforeToc = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );

    const tocNav = termsPage.locator('nav[aria-label="Terms of Service sections"]');
    await tocNav.getByRole('link', { name: '7. AI-Generated Content & Limitations' }).click();
    await expect(termsPage).toBeVisible();
    await expect(page).toHaveURL(/\/terms-of-service#terms-of-service-ai$/);
    await expect(page.locator('#terms-of-service-ai')).toBeInViewport();

    await tocNav.getByRole('link', { name: '14. Contact Information' }).click();
    await expect(termsPage).toBeVisible();
    await expect(page).toHaveURL(/\/terms-of-service#terms-of-service-contact$/);
    await expect(page.locator('#terms-of-service-contact')).toBeInViewport();

    expect(
      await page.evaluate(
        () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
      )
    ).toBe(pushesBeforeToc);

    await page.getByTestId('terms-of-service-back-btn-bottom').click();
    await expect(termsPage).toBeHidden();
    await expect(taskField).toBeVisible();
    await expect(notesTextarea).toHaveValue(dynamicDraftNote);
    await expect(firstOptionRadio).toBeChecked();

    await page.goBack();
    await expect(termsPage).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('supports direct navigation to /terms-of-service, preserves view across reload, and returns direct visitors safely to Home', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/terms-of-service#terms-of-service-ai', { waitUntil: 'domcontentloaded' });
    const termsPage = page.getByTestId('terms-of-service-page');
    await expect(termsPage).toBeVisible({ timeout: 20_000 });
    await expect(
      termsPage.getByRole('heading', { level: 1, name: 'Terms of Service' })
    ).toBeVisible();
    await expect(page.locator('#terms-of-service-ai')).toBeInViewport();
    await expect(page.getByTestId('terms-of-service-back-btn')).toContainText('Back to Home');
    await assertDomAndLayoutIntegrity(page, 'Direct Terms of Service Page');

    // Refresh preserves Terms of Service view
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(termsPage).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/terms-of-service#terms-of-service-ai$/);
    await expect(page.getByTestId('terms-of-service-back-btn')).toContainText('Back to Home');

    // TOC link still works after refresh
    await termsPage
      .locator('nav[aria-label="Terms of Service sections"]')
      .getByRole('link', { name: '14. Contact Information' })
      .click();
    await expect(termsPage).toBeVisible();
    await expect(page).toHaveURL(/\/terms-of-service#terms-of-service-contact$/);
    await expect(page.locator('#terms-of-service-contact')).toBeInViewport();

    // Safe return to Home stays inside Breachroom at /
    await page.getByTestId('terms-of-service-back-btn').click();
    await expect(termsPage).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
