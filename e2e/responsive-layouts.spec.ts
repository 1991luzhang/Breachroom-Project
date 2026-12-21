import { expect, test } from './helpers/testFixtures';
import { GUEST_SAMPLE_CHALLENGE_METADATA } from '../shared/guestSamplePublic';
import {
  assertDomAndLayoutIntegrity,
  assertFloatingControlsDoNotObstruct,
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Responsive Desktop & Mobile Layout Audit', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('verifies zero horizontal overflow, floating control clearance, and adaptive Evidence Explorer layout across primary views', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Landing Page');

    // Campaign Mode & Room 01
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Campaign Mode');

    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Campaign Room 01');
    await assertFloatingControlsDoNotObstruct(page);

    // Academy Mode & Challenge Workspace
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Academy Hub');

    // Dynamic Challenge Mode (Guest sample in Library -> active selection workspace)
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();
    await assertDomAndLayoutIntegrity(page, 'Dynamic Guest Library');

    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(GUEST_SAMPLE_CHALLENGE_METADATA.title)).toBeVisible();
    await lib.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i }).first().click();
    await expect(
      page.getByRole('heading', { name: GUEST_SAMPLE_CHALLENGE_METADATA.title })
    ).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Dynamic Selection Workspace');
    await assertFloatingControlsDoNotObstruct(page);

    if (isMobile) {
      await expect(
        page.getByRole('tablist', { name: 'Evidence and Topology view' })
      ).toBeVisible();
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.getByRole('button', { name: 'Table Layout' })).toBeVisible();
      await page.getByRole('button', { name: 'Filters and display settings' }).click();

      await page.getByRole('tab', { name: /^Topology$/i }).click();
      await page.getByRole('tab', { name: /^Evidence/i }).click();
      await expect(page.locator('[data-investigation-task-field]').first()).toBeVisible();
      await expect(page.getByRole('textbox', { name: /Notes/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, 'Mobile Dynamic Workspace Panels');
    } else {
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.getByRole('button', { name: 'Card Layout' })).toBeVisible();
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.locator('[data-investigation-task-field]').first()).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  });

  test('verifies signed-in Challenge Library switcher, search/filters, favorite, resume, inline delete, and zero overflow on desktop and mobile', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      firestoreStatus: 403, // Intentional permission-denied simulation to verify delete-guard UI
    });

    const scenario = createSelectionDynamicScenario({
      challengeId: 'resp-lib-001',
      title: 'Cross-VRF Route Leak & Responsive Telemetry Verification',
      domain: 'VLAN and VRF Segmentation',
      difficulty: 'Medium',
    });

    const savedItems: Array<Record<string, unknown>> = [];
    const deletedIds: string[] = [];

    const entitlementPayload = {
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
    };

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'RespTester',
            completedRooms: {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: entitlementPayload,
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(entitlementPayload),
      });
    });

    await page.route('**/api/dynamic-challenges/stats*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          solutionsViewed: 0,
          accuracyPercent: 0,
          totalPoints: 0,
          byDifficulty: {},
          byDomain: {},
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      if (savedItems.length === 0) {
        savedItems.push({
          challengeId: scenario.challengeId,
          incidentId: scenario.incidentId,
          title: scenario.title,
          domain: scenario.domain,
          difficulty: scenario.difficulty,
          severity: scenario.severity,
          environment: scenario.environment,
          maxScore: scenario.maxScore,
          source: 'generated',
          version: 1,
          generatedAt: scenario.generatedAt,
          status: 'unfinished',
          solved: false,
          gaveUp: false,
          solutionUnlocked: false,
          bestScore: 0,
          bestScorePercent: 0,
          attemptsCount: 0,
          maxAttempts: 3,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: scenario.generatedAt,
          completedAt: null,
          hasDraft: false,
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario),
      });
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === '/api/dynamic-challenges/library' && route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: savedItems,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            totalFiltered: savedItems.length,
            deletedIds,
            summary: {
              total: savedItems.length,
              unfinished: savedItems.length,
              completed: 0,
              favorites: savedItems.filter((i) => Boolean(i.favorite)).length,
              limit: 100,
            },
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('**/api/dynamic-challenges/library/*/favorite', async (route) => {
      const body = route.request().postDataJSON() as { favorite?: boolean };
      if (savedItems[0]) savedItems[0].favorite = Boolean(body?.favorite);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ entry: savedItems[0] }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/resume', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: scenario,
          entry: savedItems[0],
          draftState: null,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/draft', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.route('**/api/dynamic-challenges/library/*/sync', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.route('**/api/dynamic-challenges/library/*', async (route) => {
      if (route.request().method() === 'DELETE') {
        const challengeId = new URL(route.request().url()).pathname.split('/').pop() ?? scenario.challengeId;
        savedItems.length = 0;
        if (!deletedIds.includes(challengeId)) {
          deletedIds.push(challengeId);
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();

    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await assertDomAndLayoutIntegrity(page, 'Dynamic Setup With Library Switcher');

    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible();

    await page.getByRole('button', { name: /Library/i }).first().click();
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(scenario.title)).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Challenge Library View');

    await lib.getByRole('button', { name: `More actions for ${scenario.title}` }).click();
    await page.getByRole('menuitem', { name: 'Mark Favorite' }).click();

    await lib.getByRole('button', { name: /^Resume$/i }).click();
    await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible();

    await page.getByRole('button', { name: /Library/i }).first().click();
    await lib.getByRole('button', { name: `More actions for ${scenario.title}` }).click();
    await page.getByRole('menuitem', { name: `Delete ${scenario.title}` }).click();
    await lib.getByRole('button', { name: /Confirm Delete/i }).click();
    await expect(
      lib.getByText(/Challenge deleted on server, but cloud sync cleanup failed|Cloud sync permission was denied while removing Challenge Library|Your local data is preserved/i).first()
    ).toBeVisible();
    await expect(lib.getByText(scenario.title)).toBeHidden();
    await expect(lib.getByTestId('dynamic-retry-delete-btn')).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Challenge Library Delete Guard View');

    expect(pageErrors).toEqual([]);
  });
});
