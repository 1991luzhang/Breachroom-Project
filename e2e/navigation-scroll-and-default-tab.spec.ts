import type { Page } from '@playwright/test';
import { expect, test } from './helpers/testFixtures';
import {
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

async function scrollPageDownSignificantly(
  page: Page,
  targetY = 600,
  requireOverflow = true
): Promise<number> {
  const actualY = await page.evaluate((y) => {
    const maxScroll = Math.max(
      0,
      document.documentElement.scrollHeight - window.innerHeight
    );
    const dest = Math.min(y, maxScroll);
    window.scrollTo({ top: dest, left: 0, behavior: 'instant' });
    return window.scrollY;
  }, targetY);
  if (requireOverflow) {
    expect(actualY).toBeGreaterThan(50);
  }
  return actualY;
}

async function expectScrolledToTopImmediately(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => {
    const main = document.querySelector('main');
    const nonZeroContainers: Array<{ testId: string | null; scrollTop: number }> = [];
    if (main) {
      if (main.scrollTop !== 0) {
        nonZeroContainers.push({ testId: 'main', scrollTop: main.scrollTop });
      }
      const candidates = main.querySelectorAll<HTMLElement>(
        '[data-scroll-container], [data-testid$="-scroll-pane"], .overflow-y-auto, .overflow-auto, [class*="overflow-y-auto"], [class*="overflow-auto"]'
      );
      for (const el of candidates) {
        if (el.scrollTop !== 0) {
          nonZeroContainers.push({
            testId: el.getAttribute('data-testid'),
            scrollTop: el.scrollTop,
          });
        }
      }
    }
    return {
      scrollY: window.scrollY,
      docScrollTop: document.documentElement.scrollTop,
      bodyScrollTop: document.body.scrollTop,
      nonZeroContainers,
    };
  });
  expect(metrics.scrollY).toBe(0);
  expect(metrics.docScrollTop).toBe(0);
  expect(metrics.bodyScrollTop).toBe(0);
  expect(metrics.nonZeroContainers).toEqual([]);
}

test.describe('Navigation Scroll Positioning, Dynamic Default Tab & State Preservation', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__e2e_nav_scroll_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__e2e_nav_scroll_cleared__', '1');
      }
    });
  });

  test('opens all three modes at scroll top from homepage buttons and main nav tabs, and always defaults Dynamic Challenge to Library', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    // 1. Homepage: Enter Campaign -> opens Campaign at top
    await scrollPageDownSignificantly(page, 650);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await expectScrolledToTopImmediately(page);

    // 2. Homepage: Explore Academy -> opens Academy at top
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await scrollPageDownSignificantly(page, 700);
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();
    await expectScrolledToTopImmediately(page);

    // 3. Homepage: Explore Dynamic Mode -> opens Dynamic Challenge on Library tab at top
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await scrollPageDownSignificantly(page, 900);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();

    const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    const libraryBtn = sectionsNav.getByRole('button', { name: /Challenge Library|Library/i });
    const newChallengeBtn = sectionsNav.getByRole('button', { name: /New Challenge/i });
    await expect(libraryBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(newChallengeBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toBeVisible();
    await expectScrolledToTopImmediately(page);

    // 4. Switch to New Challenge tab, navigate away, and return via Explore Dynamic Mode -> MUST open Library tab at top
    await newChallengeBtn.click();
    await expect(newChallengeBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Back to Home' }).click();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await scrollPageDownSignificantly(page, 900);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
    await expect(libraryBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toBeVisible();
    await expectScrolledToTopImmediately(page);

    // 5. Desktop main navigation tabs: Campaign, Academy, Dynamic Challenge open at top & reset Dynamic to Library
    if (!isMobile) {
      const nav = page.getByRole('navigation', { name: 'Primary navigation' });

      // Leave Dynamic while on New Challenge tab -> Campaign (scrolled) -> Dynamic Challenge tab -> opens Library at top
      await newChallengeBtn.click();
      await expect(newChallengeBtn).toHaveAttribute('aria-pressed', 'true');
      await scrollPageDownSignificantly(page, 300, false);

      await nav.getByRole('button', { name: 'Campaign' }).click();
      await expect(
        page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
      ).toBeVisible();
      await expectScrolledToTopImmediately(page);

      // Scroll Campaign down -> click Academy nav tab -> opens Academy at top
      await scrollPageDownSignificantly(page, 700);
      await nav.getByRole('button', { name: 'Academy' }).click();
      await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
      await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();
      await expectScrolledToTopImmediately(page);

      // Scroll Academy down -> click Dynamic Challenge nav tab -> opens Library tab at top (NOT New Challenge)
      await scrollPageDownSignificantly(page, 900);
      await nav.getByRole('button', { name: 'Dynamic Challenge' }).click();
      await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
      await expect(libraryBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toBeVisible();
      await expectScrolledToTopImmediately(page);

      // While already in Dynamic Mode on New Challenge tab -> click Dynamic Challenge nav tab -> switches to Library at top
      await newChallengeBtn.click();
      await expect(newChallengeBtn).toHaveAttribute('aria-pressed', 'true');
      await scrollPageDownSignificantly(page, 300, false);
      await nav.getByRole('button', { name: 'Dynamic Challenge' }).click();
      await expect(libraryBtn).toHaveAttribute('aria-pressed', 'true');
      await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toBeVisible();
      await expectScrolledToTopImmediately(page);
    }

    expect(pageErrors).toEqual([]);
  });

  test('preserves filters, saved challenges, progress, answers, and resets internal scroll containers across mode navigation', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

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

    const existingScenario = createSelectionDynamicScenario({
      challengeId: 'nav-preserve-001',
      sessionId: '11111111-2222-4333-8444-555555555555',
      title: 'Firewall Lateral Pivot Investigation',
      domain: 'Firewall ACL and Rule-Order Security',
      difficulty: 'Medium',
    });

    const newlyGeneratedScenario = createSelectionDynamicScenario({
      challengeId: 'nav-generated-002',
      sessionId: '22222222-3333-4444-8555-666666666666',
      title: 'Post-Nav Generated DNS Tunneling Lab',
      domain: 'DNS & Resolver Security',
      difficulty: 'Easy',
    });

    const savedLibraryItems: Array<Record<string, unknown>> = [
      {
        challengeId: existingScenario.challengeId,
        incidentId: existingScenario.incidentId,
        title: existingScenario.title,
        domain: existingScenario.domain,
        difficulty: existingScenario.difficulty,
        severity: existingScenario.severity,
        environment: existingScenario.environment,
        maxScore: existingScenario.maxScore,
        source: 'live_generated',
        version: 2,
        generatedAt: existingScenario.generatedAt,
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
        lastPlayedAt: existingScenario.generatedAt,
        completedAt: null,
        hasDraft: false,
      },
    ];

    let savedServerDraft: Record<string, unknown> | null = null;

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(entitlementPayload),
      });
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'NavTester',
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

    await page.route('**/api/dynamic-challenges/stats*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname !== '/api/dynamic-challenges/library') {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: savedLibraryItems,
          deletedIds: [],
          page: 1,
          pageSize: 12,
          totalPages: 1,
          totalFiltered: savedLibraryItems.length,
          summary: {
            total: savedLibraryItems.length,
            unfinished: savedLibraryItems.length,
            completed: 0,
            favorites: 0,
            limit: 100,
          },
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/resume', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: existingScenario,
          entry: savedLibraryItems[0],
          draftState: savedServerDraft,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/draft', async (route) => {
      savedServerDraft = (route.request().postDataJSON() || {}) as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, draftRevision: 1 }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/sync', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, entry: savedLibraryItems[0] }),
      });
    });

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      if (!savedLibraryItems.some((i) => i.challengeId === newlyGeneratedScenario.challengeId)) {
        savedLibraryItems.unshift({
          challengeId: newlyGeneratedScenario.challengeId,
          incidentId: newlyGeneratedScenario.incidentId,
          title: newlyGeneratedScenario.title,
          domain: newlyGeneratedScenario.domain,
          difficulty: newlyGeneratedScenario.difficulty,
          severity: newlyGeneratedScenario.severity,
          environment: newlyGeneratedScenario.environment,
          maxScore: newlyGeneratedScenario.maxScore,
          source: 'live_generated',
          version: 2,
          generatedAt: newlyGeneratedScenario.generatedAt,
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
          lastPlayedAt: newlyGeneratedScenario.generatedAt,
          completedAt: null,
          hasDraft: false,
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: [
          `event: progress\ndata: ${JSON.stringify({ stage: 'evidence_generation', message: 'Preparing evidence', percent: 75, attempt: 1, correctionRound: 0 })}\n\n`,
          `event: complete\ndata: ${JSON.stringify(newlyGeneratedScenario)}\n\n`,
        ].join(''),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    // Campaign: apply difficulty filter
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Medium', exact: true }).click();
    await expect(page.getByText('Room 04')).toBeVisible();

    // Academy: apply search filter and start Challenge #1 with saved draft note/selection
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    const academySearch = page.getByRole('searchbox', {
      name: 'Search Training Academy challenges',
    });
    await academySearch.fill('Firewall');
    const academyList = page.getByRole('region', { name: 'Academy challenges list' });
    await expect(academyList.getByRole('button', { name: /^Investigate$/i }).first()).toBeVisible();

    // Dynamic Challenge: opens on Library tab, filter library, resume challenge and enter answers/notes
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await expect(sectionsNav.getByRole('button', { name: /Challenge Library|Library/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(existingScenario.title)).toBeVisible();

    const librarySearch = lib.getByRole('searchbox').first();
    await librarySearch.fill('Firewall');
    await expect(lib.getByText(existingScenario.title)).toBeVisible();

    await lib.getByRole('button', { name: /^Resume$/i }).first().click();
    await expect(page.getByRole('heading', { name: existingScenario.title })).toBeVisible();

    const rootField = page.locator('[data-investigation-task-field="root_cause"]');
    const rootRadio = rootField.getByRole('radio').first();
    await rootRadio.check();
    await page.getByRole('textbox', { name: /Notes/i }).fill('Preserved across mode switch');

    // Scroll both the outer window and any internal workspace scroll pane before navigating away
    await page.evaluate(() => {
      const rightPane = document.querySelector<HTMLElement>('[data-testid="workspace-right-scroll-pane"]');
      if (rightPane && rightPane.scrollHeight > rightPane.clientHeight) {
        rightPane.scrollTop = Math.min(300, rightPane.scrollHeight - rightPane.clientHeight);
      }
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (maxScroll > 0) {
        window.scrollTo({ top: Math.min(500, maxScroll), left: 0, behavior: 'instant' });
      }
    });

    // Navigate away to Campaign and verify Campaign filter persisted and page opened at top
    if (!isMobile) {
      await page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('button', { name: 'Campaign' })
        .click();
    } else {
      await page.getByRole('banner').getByRole('button', { name: 'Home' }).click();
      await scrollPageDownSignificantly(page, 600);
      await page.getByRole('button', { name: 'Enter Campaign' }).click();
    }
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();
    await expectScrolledToTopImmediately(page);
    await expect(page.getByRole('heading', { name: 'Wiretap in Segment 4' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'The Spearphish Breach' })).toHaveCount(0); // Medium filter still active

    // Navigate to Academy and verify search filter persisted and page opened at top
    if (!isMobile) {
      await page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('button', { name: 'Academy' })
        .click();
    } else {
      await page.getByRole('button', { name: 'Back to Home' }).click();
      await scrollPageDownSignificantly(page, 700);
      await page.getByRole('button', { name: 'Explore Academy' }).click();
    }
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    await expectScrolledToTopImmediately(page);
    await expect(
      page.getByRole('searchbox', { name: 'Search Training Academy challenges' })
    ).toHaveValue('Firewall');

    // Return to Dynamic Challenge -> MUST open on Library tab at top, preserve Library search filter & saved challenge & draft
    if (!isMobile) {
      await page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('button', { name: 'Dynamic Challenge' })
        .click();
    } else {
      await page.getByRole('button', { name: 'Back to Home' }).click();
      await scrollPageDownSignificantly(page, 900);
      await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    }
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
    await expectScrolledToTopImmediately(page);
    await expect(sectionsNav.getByRole('button', { name: /Challenge Library|Library/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(lib.getByRole('searchbox').first()).toHaveValue('Firewall');
    await expect(lib.getByText(existingScenario.title)).toBeVisible();

    // Resume saved challenge and verify answers + notes were NOT lost
    await lib.getByRole('button', { name: /^Resume$/i }).first().click();
    await expect(page.getByRole('heading', { name: existingScenario.title })).toBeVisible();
    await expect(rootField.getByRole('radio').first()).toBeChecked();
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue(
      'Preserved across mode switch'
    );

    // Go back to Library, clear filter, switch to New Challenge and generate -> verifies generation still directs through Library as intended
    await page.getByRole('button', { name: /Back to Challenge Library/i }).click();
    await lib.getByRole('searchbox').first().fill('');
    await sectionsNav.getByRole('button', { name: /New Challenge/i }).click();
    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    await expect(
      page.getByRole('heading', { name: newlyGeneratedScenario.title })
    ).toBeVisible({ timeout: 10_000 });

    expect(pageErrors).toEqual([]);
  });
});
