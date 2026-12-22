import { expect, test } from './helpers/testFixtures';
import {
  acquireLocalGuestEligibilityHeaders,
  assertDomAndLayoutIntegrity,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Phase 1.1 — Standalone Privacy Policy & Footer Integration', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__privacy_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__privacy_e2e_cleared__', '1');
      }
    });
  });

  test('displays Privacy Policy link for guests, preserves active Campaign Room 01 state, supports light/dark themes, and keeps existing footer controls working', async ({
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

    // Existing footer controls remain intact alongside Privacy Policy link
    await expect(footer.getByRole('link', { name: 'breachroom2026@gmail.com' })).toHaveAttribute(
      'href',
      'mailto:breachroom2026@gmail.com'
    );
    await expect(footer.getByRole('button', { name: /Share Feedback/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Report a Bug/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Request a Feature/i })).toBeVisible();

    const privacyLink = footer.getByRole('link', { name: 'Privacy Policy' });
    await expect(privacyLink).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Home with Privacy Policy Footer Link');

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

    // Open Privacy Policy from footer while inside Room 01
    await privacyLink.click();
    const policyPage = page.getByTestId('privacy-policy-page');
    await expect(policyPage).toBeVisible();
    await expect(policyPage.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
    await expect(policyPage).toContainText('Draft pending owner approval');
    await expect(policyPage).toContainText('Firebase Authentication');
    await expect(policyPage).toContainText('Google Gemini API');
    await expect(policyPage).toContainText('breachroom2026@gmail.com');
    await expect(page.getByTestId('privacy-policy-back-btn')).toContainText('Back to Room 01');
    await assertDomAndLayoutIntegrity(page, 'Privacy Policy Page (Dark Mode)');

    // Toggle to Light Mode while viewing Privacy Policy and verify layout integrity
    const themeToggle = page.getByTestId('global-theme-toggle');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await assertDomAndLayoutIntegrity(page, 'Privacy Policy Page (Light Mode)');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // Close Privacy Policy using Back button and verify Room 01 state is preserved
    await page.getByTestId('privacy-policy-back-btn').click();
    await expect(policyPage).toBeHidden();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();
    await expect(page.getByText(/Active SSO Spoof Domain:\s*rnicrosoft-sso\.com/i)).toBeVisible();

    // Open Privacy Policy again and return using Browser Back
    await privacyLink.click();
    await expect(policyPage).toBeVisible();
    await page.goBack();
    await expect(policyPage).toBeHidden();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();

    // Verify existing Report a Bug modal still opens and closes cleanly from footer
    await footer.getByRole('button', { name: /Report a Bug/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test('allows authenticated users to open and close Privacy Policy while preserving unsaved Academy draft state', async ({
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
            callsign: 'PrivacyTester',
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

    // Open Training Academy and launch the first challenge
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

    // Enter unsaved notes in the Investigation Notebook
    const notesTextarea = page.locator('textarea').first();
    await expect(notesTextarea).toBeVisible({ timeout: 15_000 });
    const draftNote = 'Unsaved Phase 1.1 Academy verification note — must survive Privacy Policy view.';
    await notesTextarea.fill(draftNote);
    await expect(notesTextarea).toHaveValue(draftNote);

    // Open Privacy Policy from footer
    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    const privacyLink = footer.getByRole('link', { name: 'Privacy Policy' });
    await expect(privacyLink).toBeVisible();
    await privacyLink.click();

    const policyPage = page.getByTestId('privacy-policy-page');
    await expect(policyPage).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Privacy Policy Page (Authenticated)');

    // Verify narrow 320px mobile readability with zero horizontal overflow
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await assertDomAndLayoutIntegrity(page, 'Privacy Policy Page (320px Mobile)');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    // Return via bottom Back button and verify unsaved Academy note is intact
    await page.getByTestId('privacy-policy-back-btn-bottom').click();
    await expect(policyPage).toBeHidden();
    await expect(notesTextarea).toBeVisible();
    await expect(notesTextarea).toHaveValue(draftNote);

    expect(pageErrors).toEqual([]);
  });

  test('does not create redundant history entries on open/close and handles Browser Back and Forward cleanly', async ({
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

    // Navigate Home -> Campaign -> Room 01
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    const pushesBeforePolicy = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );

    // Open Privacy Policy from footer
    await page.getByTestId('privacy-policy-link').click();
    const policyPage = page.getByTestId('privacy-policy-page');
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy$/);
    const pushesOnPolicy = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );
    expect(pushesOnPolicy).toBe(pushesBeforePolicy + 1);

    // Close Privacy Policy using the in-app Back button -> must NOT push a redundant entry
    await page.getByTestId('privacy-policy-back-btn').click();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    const pushesAfterClose = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );
    expect(pushesAfterClose).toBe(pushesOnPolicy);

    // Pressing Browser Back from Room 01 must return to Campaign hub, NOT reopen Privacy Policy
    await page.goBack();
    await expect(policyPage).toBeHidden();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();

    // Pressing Browser Back again returns to Home (still must NOT reopen Privacy Policy)
    await page.goBack();
    await expect(policyPage).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    // Pressing Browser Forward steps cleanly: Home -> Campaign -> Room 01 -> Privacy Policy
    await page.goForward();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await expect(policyPage).toBeHidden();

    await page.goForward();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(policyPage).toBeHidden();

    await page.goForward();
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy$/);

    // Browser Back from Privacy Policy returns to Room 01
    await page.goBack();
    await expect(policyPage).toBeHidden();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('Table of Contents links scroll to sections without closing policy or resetting Dynamic Challenge workspace', async ({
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

    // Enter Dynamic Challenge mode and launch the built-in guest sample challenge
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await expect(sectionsNav).toBeVisible({ timeout: 15_000 });
    await sectionsNav.getByRole('button', { name: /Library/i }).click();

    const library = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(library).toBeVisible({ timeout: 15_000 });
    await library.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i }).first().click();

    const taskField = page.locator('[data-investigation-task-field="exfil_mechanism"]');
    await expect(taskField).toBeVisible({ timeout: 15_000 });

    // Create unsaved selection + unsaved notes in the active Dynamic Challenge workspace
    const firstOptionRadio = taskField.getByRole('radio').first();
    await firstOptionRadio.check();
    await expect(firstOptionRadio).toBeChecked();

    const notesTextarea = page.locator('textarea').first();
    await expect(notesTextarea).toBeVisible();
    const dynamicDraftNote = 'Unsaved Dynamic Challenge note — must survive Privacy Policy TOC clicks.';
    await notesTextarea.fill(dynamicDraftNote);
    await expect(notesTextarea).toHaveValue(dynamicDraftNote);

    // Open Privacy Policy from footer
    await page.getByTestId('privacy-policy-link').click();
    const policyPage = page.getByTestId('privacy-policy-page');
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy$/);

    const pushesBeforeToc = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );

    // Click multiple Table of Contents links
    const tocNav = policyPage.locator('nav[aria-label="Privacy Policy sections"]');
    await tocNav.getByRole('link', { name: '7. Data Sent to Google Gemini' }).click();
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy#privacy-policy-gemini$/);
    await expect(page.locator('#privacy-policy-gemini')).toBeInViewport();

    await tocNav.getByRole('link', { name: '13. Privacy Inquiries & Contact' }).click();
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy#privacy-policy-contact$/);
    await expect(page.locator('#privacy-policy-contact')).toBeInViewport();

    // Clicking TOC links must NOT push extra history entries
    const pushesAfterToc = await page.evaluate(
      () => (window as unknown as { __breachroomPushStateCount?: number }).__breachroomPushStateCount ?? 0
    );
    expect(pushesAfterToc).toBe(pushesBeforeToc);

    // Closing Privacy Policy returns in a single step with Dynamic Challenge state intact
    await page.getByTestId('privacy-policy-back-btn-bottom').click();
    await expect(policyPage).toBeHidden();
    await expect(taskField).toBeVisible();
    await expect(notesTextarea).toHaveValue(dynamicDraftNote);
    await expect(firstOptionRadio).toBeChecked();

    // Pressing Browser Back from Dynamic Challenge goes to Home, NOT back to Privacy Policy
    await page.goBack();
    await expect(policyPage).toBeHidden();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('supports direct navigation to /privacy-policy, preserves view across page refresh, and safely returns direct visitors to Home', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Direct visit to stable shareable URL with a section anchor
    await page.goto('/privacy-policy#privacy-policy-gemini', { waitUntil: 'domcontentloaded' });
    const policyPage = page.getByTestId('privacy-policy-page');
    await expect(policyPage).toBeVisible({ timeout: 20_000 });
    await expect(policyPage.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeVisible();
    await expect(page.locator('#privacy-policy-gemini')).toBeInViewport();
    await expect(page.getByTestId('privacy-policy-back-btn')).toContainText('Back to Home');
    await assertDomAndLayoutIntegrity(page, 'Direct Privacy Policy Page');

    // Refreshing the page keeps the Privacy Policy open and functional
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(policyPage).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/privacy-policy#privacy-policy-gemini$/);
    await expect(page.getByTestId('privacy-policy-back-btn')).toContainText('Back to Home');

    // Clicking a TOC link still works after refresh
    await policyPage
      .locator('nav[aria-label="Privacy Policy sections"]')
      .getByRole('link', { name: '13. Privacy Inquiries & Contact' })
      .click();
    await expect(policyPage).toBeVisible();
    await expect(page).toHaveURL(/\/privacy-policy#privacy-policy-contact$/);
    await expect(page.locator('#privacy-policy-contact')).toBeInViewport();

    // Direct visitor clicks Back to Home -> stays safely inside Breachroom on /
    await page.getByTestId('privacy-policy-back-btn').click();
    await expect(policyPage).toBeHidden();
    await expect(page).toHaveURL(/\/$/);
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    // Footer link exposes the stable /privacy-policy href
    const footerLink = page.getByTestId('privacy-policy-link');
    await expect(footerLink).toHaveAttribute('href', '/privacy-policy');

    expect(pageErrors).toEqual([]);
  });
});
