import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  buildCampaignServerSolutionMock,
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('QA DOM & Accessibility Integrity Audit', () => {
  test('verifies zero nested interactive button controls and zero duplicate DOM IDs across all 10 Campaign rooms (signed-in)', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });
    // Abort Firestore traffic directly so sequential client-side room mirrors fail fast
    await page.route('**/*firestore.googleapis.com/**', (route) => route.abort('failed'));

    const completedRooms: Record<number, unknown> = {};
    for (let id = 1; id <= 9; id++) {
      completedRooms[id] = {
        roomId: id,
        bestScore: 1000,
        bestTimeSeconds: 30,
        hintsUsed: 0,
        attempts: 1,
        evaluatedAttempts: 1,
        outcome: 'solved',
        firstAttemptSuccess: true,
        forfeited: false,
        completedAt: '2026-12-18T10:00:00.000Z',
        verified: true,
      };
    }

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
            callsign: 'DomAuditor',
            completedRooms,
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

    await page.route('**/api/campaign/rooms/*/session', async (route) => {
      const match = route.request().url().match(/\/rooms\/(\d+)\/session/);
      const roomId = match ? Number(match[1]) : 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: `dom-audit-room-${roomId}`,
          hintsRevealed: 0,
          revealedHints: [],
          mistakes: 0,
          attemptsUsed: 0,
          attemptsRemaining: 3,
          maxAttempts: 3,
          isReplay: roomId <= 9,
          finalizedRecord: completedRooms[roomId] ?? null,
        }),
      });
    });

    await page.route('**/api/campaign/rooms/*/solution', async (route) => {
      const match = route.request().url().match(/\/rooms\/(\d+)\/solution/);
      const roomId = match ? Number(match[1]) : 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          roomId,
          solutionAnalysis: buildCampaignServerSolutionMock(roomId),
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();

    for (let roomIndex = 0; roomIndex < 10; roomIndex++) {
      const roomLabel = `Room ${String(roomIndex + 1).padStart(2, '0')}`;
      const roomBtn = page
        .locator('main')
        .locator('div')
        .filter({ has: page.getByText(roomLabel, { exact: true }) })
        .getByRole('button', { name: /^(Review|Enter Room|Resume)$/i })
        .first();
      await roomBtn.click();
      await expect(page.locator('main h1').first()).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `Campaign ${roomLabel}`);
      await page.getByRole('button', { name: 'Back to Campaign' }).first().click();
      await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();
    }
  });

  test('verifies zero duplicate DOM element IDs and zero nested buttons in selection-based Dynamic Challenge Workspace', async ({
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
            callsign: 'DomAuditor',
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

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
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

    const scenario = createSelectionDynamicScenario({
      title: 'DOM Audit Selection Scenario',
    });

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /New Challenge/i })
      .click();
    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    await expect(page.getByRole('heading', { name: 'DOM Audit Selection Scenario' })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Dynamic Selection Workspace');
  });
});
