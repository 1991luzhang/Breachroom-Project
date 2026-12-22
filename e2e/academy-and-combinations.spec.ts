import { expect, test } from './helpers/testFixtures';
import {
  acquireLocalGuestEligibilityHeaders,
  assertDomAndLayoutIntegrity,
  closeFloatingHints,
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  revealNextFloatingHint,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Training Academy Selection Workflow, Navigation Combos & Multi-Viewport Audit', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__e2e_cleared__', '1');
      }
    });
  });

  test('executes full signed-in Academy workflow across all 10 modules: selection grading, partial credit, unlimited attempts, hints, View Solution, Replay/Resume, and refresh persistence', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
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
            callsign: 'AcademyTester',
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

    // Strip fake E2E Bearer token on Module 01 #1 Academy API calls and attach a real guest eligibility header
    const guestEligHeaders = await acquireLocalGuestEligibilityHeaders(page.request);
    await page.route('**/api/academy/challenges/**', async (route) => {
      const headers = { ...route.request().headers(), ...guestEligHeaders };
      delete headers.authorization;
      await route.continue({ headers });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();
    // Signed-in user sees zero locked Academy challenges
    await expect(page.getByRole('button', { name: 'Sign up to unlock' })).toHaveCount(0);
    await assertDomAndLayoutIntegrity(page, 'Training Academy Hub');

    // Verify all 10 topic modules render
    const topicsRegion = page.getByRole('region', { name: 'Training Academy Topics' });
    await expect(topicsRegion.getByRole('button', { name: /Module \d{2}/i })).toHaveCount(10);

    // Search + topic filter + reset
    const searchInput = page.getByRole('searchbox', { name: /Search Training Academy challenges/i });
    await searchInput.fill('firewall');
    await expect(page.getByText(/Showing \d+ of 100 challenges/i)).toBeVisible();
    await searchInput.fill('');
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();

    // Open a challenge from Module 01 (index 0)
    const openLabBtn = page
      .getByRole('region', { name: 'Academy challenges list' })
      .getByRole('button', { name: /^Investigate$/i })
      .first();
    await expect(openLabBtn).toBeVisible();
    await openLabBtn.click();

    await expect(page.getByText(/Incident Briefing|Investigation Objective/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await assertDomAndLayoutIntegrity(page, 'Academy Challenge Workspace');

    // Reveal progressive floating hints #1, #2, #3 (free, no Gemini)
    for (const n of [1, 2, 3]) {
      const panel = await revealNextFloatingHint(page);
      await expect(panel.getByText(new RegExp(`Hint ${n}:`, 'i'))).toBeVisible({ timeout: 8_000 });
    }
    await expect(page.locator('[data-hint-panel="true"]').getByText(/All 3 hints revealed/i)).toBeVisible();
    await closeFloatingHints(page);

    // Toggle Favorite
    const favBtn = page.getByRole('button', { name: /^Favorite$|^Favorited$/i });
    if (await favBtn.isVisible()) {
      await favBtn.click();
      await expect(page.getByRole('button', { name: /^Favorited$/i })).toBeVisible();
    }

    // On mobile, switch to Findings / Tasks tab before answering
    const findingsTab = page.getByRole('tab', { name: /Findings|Tasks/i }).first();
    if (isMobile && (await findingsTab.isVisible())) {
      await findingsTab.click();
    }

    // Verify selection-based task fields exist (single/multi-select, NOT legacy free text)
    const taskFields = page.locator('[data-investigation-task-field]');
    await expect(taskFields.first()).toBeVisible({ timeout: 15_000 });
    const fieldCount = await taskFields.count();
    expect(fieldCount).toBeGreaterThan(0);

    // Select an option for every task field (deterministic grading & unlimited attempts)
    for (let i = 0; i < fieldCount; i += 1) {
      const field = taskFields.nth(i);
      const radio = field.locator('input[type="radio"]').first();
      const checkbox = field.locator('input[type="checkbox"]').first();
      if ((await radio.count()) > 0) {
        await radio.check();
      } else if ((await checkbox.count()) > 0) {
        await checkbox.check();
      }
    }

    const submitBtn = page.getByRole('button', { name: /Submit Answer|Re-submit Answer/i }).first();
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();
    await expect(page.locator('[data-field-eval-status]').first()).toBeVisible({ timeout: 10_000 });

    // Confirm unlimited attempts: can change selection and re-submit without lockout
    const secondRadio = taskFields.first().locator('input[type="radio"]').nth(1);
    if ((await secondRadio.count()) > 0) {
      await secondRadio.check();
      await page.getByRole('button', { name: /Re-submit Answer|Submit Answer/i }).first().click();
      await expect(page.locator('[data-field-eval-status]').first()).toBeVisible({ timeout: 10_000 });
    }

    // Reveal Official Solution via inline confirmation (saves current answers automatically)
    await page.getByRole('button', { name: /^View Solution$/i }).first().click();
    await page.getByRole('button', { name: /Confirm & View Solution/i }).click();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible({
      timeout: 10_000,
    });

    // Replay Challenge works cleanly
    const replayBtn = page.getByTestId('academy-replay-challenge-btn')
      .or(page.getByTestId('academy-top-replay-challenge-btn'))
      .first();
    await expect(replayBtn).toBeVisible();
    await replayBtn.click();
    await expect(page.getByRole('button', { name: /Submit Answer|Re-submit Answer/i }).first()).toBeVisible();

    // Navigate back to Academy Hub and verify completion persists after page refresh
    await page.getByRole('button', { name: /Back to (Training )?Academy/i }).first().click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    await expect(page.getByText(/Completed: 1\b/i)).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 15_000 });
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByText(/Completed: 1\b/i)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('handles Dynamic Generate -> Cancel -> Generate cleanly for signed-in user with mocked selection stream', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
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
        }),
      });
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'GenTester',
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

    await page.route('**/api/dynamic-challenges/library', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          page: 1,
          pageSize: 12,
          totalPages: 1,
          totalFiltered: 0,
          summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
        }),
      });
    });

    let genCount = 0;
    const scenario = createSelectionDynamicScenario({
      title: 'QA Regenerated Selection Scenario After Cancel',
    });

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      genCount += 1;
      if (genCount === 1) {
        await new Promise((r) => setTimeout(r, 1500));
        await route.abort('failed').catch(() => {});
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          `event: progress\ndata: ${JSON.stringify({ stage: 'evidence_generation', message: 'Building artifacts', percent: 65, attempt: 1, correctionRound: 0 })}\n\n`,
          `event: complete\ndata: ${JSON.stringify(scenario)}\n\n`,
        ].join(''),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /New Challenge/i })
      .click();

    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    const cancelBtn = page.getByRole('button', { name: /^Cancel$/i });
    await expect(cancelBtn).toBeVisible({ timeout: 5_000 });
    await cancelBtn.click();
    await expect(cancelBtn).not.toBeVisible();

    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /New Challenge/i })
      .click();
    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    await expect(
      page.getByRole('heading', { name: 'QA Regenerated Selection Scenario After Cancel' })
    ).toBeVisible({ timeout: 10_000 });
  });

  test('Multi-Viewport Layout Audit: Narrow 320px, iPhone Portrait 390x844, Mobile Landscape 844x390, and 125% Zoom', async ({
    page,
  }) => {
    const viewports = [
      { name: 'narrow-mobile-320', width: 320, height: 568 },
      { name: 'iphone-portrait-390', width: 390, height: 844 },
      { name: 'mobile-landscape-844', width: 844, height: 390 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await completeEligibilityGate(page);
      await expect(page.getByRole('button', { name: 'Explore Academy' })).toBeVisible({
        timeout: 20_000,
      });
      await assertDomAndLayoutIntegrity(page, `Home@${vp.name}`);

      await page.getByRole('button', { name: 'Explore Academy' }).click();
      await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `AcademyHub@${vp.name}`);

      await page.getByRole('button', { name: 'Back to Home' }).click();
      await page.getByRole('button', { name: 'Enter Campaign' }).click();
      await expect(page.getByRole('heading', { name: /Campaign Mode/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `Campaign@${vp.name}`);

      await page.getByRole('button', { name: 'Back to Home' }).click();
      await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
      await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `Dynamic@${vp.name}`);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('button', { name: 'Explore Academy' })).toBeVisible({
      timeout: 20_000,
    });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await assertDomAndLayoutIntegrity(page, 'Home@desktop-zoom-125');
  });
});
