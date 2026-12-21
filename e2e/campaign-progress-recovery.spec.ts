import { expect, test } from './helpers/testFixtures';
import {
  TEST_ACCOUNT_A,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
} from './helpers/breachroomFixtures';

test.describe('Campaign Progress Recovery During Outage', () => {
  test('preserves cached Campaign progress across HTTP 500 reload, shows read-only warning, and recovers on Retry', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    let serverDown = false;
    await page.route('**/api/account/progress', async (route) => {
      if (serverDown) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Temporary server outage' }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'AlphaRecovered',
            completedRooms: {
              1: {
                roomId: 1,
                bestScore: 950,
                bestTimeSeconds: 40,
                hintsUsed: 0,
                attempts: 1,
                evaluatedAttempts: 1,
                outcome: 'solved',
                firstAttemptSuccess: true,
                completedAt: '2026-12-18T10:00:00.000Z',
                verified: true,
              },
              2: {
                roomId: 2,
                bestScore: 1100,
                bestTimeSeconds: 55,
                hintsUsed: 0,
                attempts: 1,
                evaluatedAttempts: 1,
                outcome: 'solved',
                firstAttemptSuccess: true,
                completedAt: '2026-12-18T10:15:00.000Z',
                verified: true,
              },
            },
            unlockedAchievements: ['first_breach'],
            readIntelIds: ['intel-01', 'intel-02'],
            migratedLocalAt: null,
            leaderboardHidden: false,
            updatedAt: '2026-12-18T10:15:00.000Z',
          },
          entitlement: {
            authenticated: true,
            tier: 'free',
            status: 'none',
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard'],
            currentPeriodEnd: null,
          },
          leaderboardRank: 5,
          totalRankedPlayers: 20,
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();

    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('2 / 10')).toBeVisible();
    await expect(scorecard.getByText('2,050')).toBeVisible();

    // Simulate temporary HTTP 500 server outage and reload browser
    serverDown = true;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);

    await expect(
      page.getByText('Unable to sync progress. Showing last saved progress.')
    ).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(scorecard.getByText('2 / 10')).toBeVisible();
    await expect(scorecard.getByText('2,050')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Continue Campaign \(Room 03\)/i })
    ).toBeDisabled();

    // Restore server and click Retry -> verified sync resumes without altering official scores
    serverDown = false;
    await page.getByTestId('campaign-sync-retry-btn').click();
    await expect(
      page.getByText('Unable to sync progress. Showing last saved progress.')
    ).toHaveCount(0);
    await expect(scorecard.getByText('2 / 10')).toBeVisible();
    await expect(scorecard.getByText('2,050')).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Continue Campaign \(Room 03\)/i })
    ).toBeEnabled();
  });
});
