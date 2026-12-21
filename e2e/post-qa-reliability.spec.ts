import { expect, test } from './helpers/testFixtures';
import {
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  openFloatingHints,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Post-QA Reliability E2E (Operation Ownership, Floating Hint Debounce & Timeout Recovery)', () => {
  test('Generate A -> Cancel A -> Immediately Generate B completes cleanly without stuck UI', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const authMock = await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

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
            callsign: 'RaceTester',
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

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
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

    const savedLibraryItems: Array<Record<string, unknown>> = [];

    const toLibrarySummary = (scenario: ReturnType<typeof createSelectionDynamicScenario>) => {
      const nowIso = new Date().toISOString();
      return {
        challengeId: scenario.challengeId,
        incidentId: scenario.incidentId,
        title: scenario.title,
        domain: scenario.domain,
        difficulty: scenario.difficulty,
        severity: scenario.severity,
        environment: scenario.environment,
        maxScore: scenario.maxScore,
        source: 'live_generated',
        version: 2,
        generatedAt: nowIso,
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 0,
        bestScorePercent: 0,
        attemptsCount: 0,
        maxAttempts: scenario.maxAttempts,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: nowIso,
        completedAt: null,
        hasDraft: false,
      };
    };

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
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

    const mockChallengeA = createSelectionDynamicScenario({
      challengeId: 'ch-e2e-race-a',
      sessionId: 'aaaaaaaa-1111-4222-8333-444444444444',
      title: 'Challenge A — Cancelled Stale Stream',
      domain: 'DNS & Resolver Security',
      difficulty: 'Easy',
    });

    const mockChallengeB = createSelectionDynamicScenario({
      challengeId: 'ch-e2e-race-b',
      sessionId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
      title: 'Challenge B — Post-Cancel Active Stream',
      domain: 'BGP & Routing Security',
      difficulty: 'Easy',
    });

    const mockChallengeD = createSelectionDynamicScenario({
      challengeId: 'ch-e2e-race-d',
      sessionId: 'dddddddd-eeee-4fff-8000-111111111111',
      title: 'Challenge D — Second Cycle Active Stream',
      domain: 'Firewall ACL and Rule-Order Security',
      difficulty: 'Easy',
    });

    let generateAttempt = 0;
    const streamGates: { releaseA: () => void; releaseC: () => void } = {
      releaseA: () => {},
      releaseC: () => {},
    };

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      generateAttempt += 1;
      const attemptNum = generateAttempt;

      if (attemptNum === 1) {
        // Hold Challenge A until cancelled, then attempt to deliver a stale payload
        // to prove stale responses from A can never overwrite Challenge B.
        await new Promise<void>((resolve) => {
          streamGates.releaseA = resolve;
          setTimeout(resolve, 1500);
        });
        const stalePayload = `event: complete\ndata: ${JSON.stringify(mockChallengeA)}\n\n`;
        await route
          .fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: stalePayload,
          })
          .catch(() => {});
        return;
      }

      if (attemptNum === 2) {
        await new Promise((r) => setTimeout(r, 150));
        savedLibraryItems.unshift(toLibrarySummary(mockChallengeB));
        const ssePayload = [
          `event: progress\ndata: ${JSON.stringify({ stage: 'evidence_generation', message: 'Building artifacts for B', percent: 60, attempt: 1, correctionRound: 0 })}\n\n`,
          `event: complete\ndata: ${JSON.stringify(mockChallengeB)}\n\n`,
        ].join('');
        await route.fulfill({
          status: 200,
          contentType: 'text/event-stream',
          body: ssePayload,
        });
        return;
      }

      if (attemptNum === 3) {
        // Second cancel cycle (Challenge C)
        await new Promise<void>((resolve) => {
          streamGates.releaseC = resolve;
          setTimeout(resolve, 1500);
        });
        await route.abort('failed').catch(() => {});
        return;
      }

      // Challenge D succeeds cleanly after second cancel
      await new Promise((r) => setTimeout(r, 150));
      savedLibraryItems.unshift(toLibrarySummary(mockChallengeD));
      const ssePayload = [
        `event: progress\ndata: ${JSON.stringify({ stage: 'evidence_generation', message: 'Building artifacts for D', percent: 60, attempt: 1, correctionRound: 0 })}\n\n`,
        `event: complete\ndata: ${JSON.stringify(mockChallengeD)}\n\n`,
      ].join('');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: ssePayload,
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /New Challenge/i }).click();

    const generateBtn = page.getByRole('button', { name: /Generate New Challenge/i }).first();
    await expect(generateBtn).toBeVisible();

    // Cycle 1: Generate A -> Cancel A -> Immediately Generate B
    await generateBtn.click();
    const cancelBtn = page.getByRole('button', { name: /^Cancel$/i });
    await expect(cancelBtn).toBeVisible();

    await cancelBtn.click();
    await expect(cancelBtn).toBeHidden();

    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await generateBtn.click();

    await expect(page.getByText('Challenge B — Post-Cancel Active Stream')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('button', { name: /^Cancel$/i })).toBeHidden();

    // Release delayed response for cancelled Challenge A and confirm it cannot overwrite Challenge B
    streamGates.releaseA();
    await expect
      .poll(() => authMock.firestore.getDocument('savedChallenges/ch-e2e-race-b'), {
        timeout: 10_000,
      })
      .toBeDefined();
    await expect(page.getByText('Challenge B — Post-Cancel Active Stream')).toBeVisible();
    await expect(page.getByText('Challenge A — Cancelled Stale Stream')).toHaveCount(0);

    // Verify Challenge B is saved and available in the Challenge Library
    await page.getByRole('button', { name: /Library/i }).first().click();
    const libraryRegion = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(libraryRegion.getByText('Challenge B — Post-Cancel Active Stream')).toBeVisible({
      timeout: 10_000,
    });

    // Cycle 2: Repeated Generate C -> Cancel C -> Generate D stays completely reliable
    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await expect(generateBtn).toBeVisible();
    await generateBtn.click();
    await expect(cancelBtn).toBeVisible();
    await cancelBtn.click();
    await expect(cancelBtn).toBeHidden();
    streamGates.releaseC();

    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await generateBtn.click();
    await expect(page.getByText('Challenge D — Second Cycle Active Stream')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('button', { name: /^Cancel$/i })).toBeHidden();
    await expect
      .poll(() => authMock.firestore.getDocument('savedChallenges/ch-e2e-race-d'), {
        timeout: 10_000,
      })
      .toBeDefined();

    // Zero Firestore permission denials and zero unexpected console errors
    expect(authMock.firestore.getDeniedCount()).toBe(0);
    expect(
      consoleErrors.filter(
        (e) =>
          !/WebSocket|ws:|hmr|firestore|PERMISSION_DENIED|Failed to load resource|Firebase configuration/i.test(
            e
          )
      )
    ).toEqual([]);
    expect(
      consoleErrors.filter((e) => /SavedChallenge Write Permission Diagnostics|403|401/i.test(e))
    ).toEqual([]);
  });

  test('Campaign Room 1 rapid double-click on floating Reveal Next Hint consumes ONLY 1 hint, then intentional click reveals hint 2', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible();

    await page.getByRole('button', { name: /Enter Room|Start Campaign/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    const panel = await openFloatingHints(page);
    const revealBtn = panel.locator('[data-hint-reveal-next="true"]');
    await expect(revealBtn).toBeVisible();
    await revealBtn.dblclick();

    // Must ONLY advance to 1/3 (never 2/3!)
    await expect(panel.getByText('(1/3)')).toBeVisible({ timeout: 8_000 });
    await expect(panel.getByText(/Hint 1:/i)).toBeVisible();
    await expect(panel.getByText(/Hint 2:/i)).toHaveCount(0);

    // Wait for cooldown to clear, then intentionally reveal Hint 2
    await expect(revealBtn).toBeEnabled({ timeout: 5_000 });
    await revealBtn.click();
    await expect(panel.getByText('(2/3)')).toBeVisible({ timeout: 8_000 });
    await expect(panel.getByText(/Hint 2:/i)).toBeVisible();
  });

  test('Academy selection submit timeout/504 preserves user selections, clears spinner, and succeeds cleanly on retry', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    let submitCount = 0;
    await page.route('**/api/academy/challenges/*/submit', async (route) => {
      submitCount += 1;
      if (submitCount === 1) {
        await route.fulfill({
          status: 504,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Upstream grading gateway timed out.' }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });

    await page
      .getByRole('region', { name: 'Academy challenges list' })
      .getByRole('button', { name: /^Investigate$/i })
      .first()
      .click();

    const findingsTab = page.getByRole('tab', { name: /Findings|Tasks/i }).first();
    if (isMobile && (await findingsTab.isVisible())) {
      await findingsTab.click();
    }

    const taskFields = page.locator('[data-investigation-task-field]');
    await expect(taskFields.first()).toBeVisible({ timeout: 15_000 });
    const fieldCount = await taskFields.count();
    expect(fieldCount).toBeGreaterThan(0);

    const firstRadio = taskFields.first().locator('input[type="radio"]').first();
    const firstCheckbox = taskFields.first().locator('input[type="checkbox"]').first();
    let checkedControl = firstRadio;
    if ((await firstRadio.count()) > 0) {
      await firstRadio.check();
    } else {
      checkedControl = firstCheckbox;
      await firstCheckbox.check();
    }

    const submitBtn = page.getByRole('button', { name: /Submit Answer|Re-submit Answer/i }).first();
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByText(/timed out|try again|preserved/i).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(checkedControl).toBeChecked();
    await expect(submitBtn).toBeEnabled();

    await submitBtn.click();
    await expect(page.locator('[data-field-eval-status]').first()).toBeVisible({
      timeout: 10_000,
    });
    expect(submitCount).toBe(2);
  });
});
