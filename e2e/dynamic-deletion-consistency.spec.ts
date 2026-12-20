import { expect, test } from './helpers/testFixtures';
import {
  TEST_ACCOUNT_A,
  installMockFirebaseAuth,
  signInViaAuthModal,
} from './helpers/breachroomFixtures';

const CHALLENGE_ID = '11111111-1111-4111-8111-111111111111';

function buildSummary() {
  return {
    challengeId: CHALLENGE_ID,
    incidentId: 'INC-DEL-1111',
    title: 'Deletion E2E Perimeter Incident',
    domain: 'Firewall and ACL Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Core',
    maxScore: 1000,
    source: 'live_generated',
    version: 2,
    generatedAt: '2026-12-01T12:00:00.000Z',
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
    lastPlayedAt: '2026-12-01T12:05:00.000Z',
    completedAt: null,
    hasDraft: false,
  };
}

test.describe('Dynamic Challenge Deletion Consistency (E2E)', () => {
  test('keeps challenge on backend HTTP 500, retries cleanly, survives refresh, and handles cross-tab deletion', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    let deleted = false;
    let failNextDelete = true;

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
          dailyUsed: 1,
          dailyLimit: 5,
          monthlyUsed: 1,
          monthlyLimit: 30,
          allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
          currentPeriodEnd: null,
          canGenerateDynamic: true,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 1,
          challengesSolved: 0,
          solutionsViewed: 0,
          accuracyPercent: 0,
          totalPoints: 0,
          byDifficulty: {},
          byDomain: {},
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      const req = route.request();
      if (req.method() === 'DELETE' && req.url().includes(CHALLENGE_ID)) {
        if (failNextDelete) {
          failNextDelete = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Authoritative delete failed' }),
          });
          return;
        }
        deleted = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, deleted: true, challengeId: CHALLENGE_ID }),
        });
        return;
      }

      if (req.method() === 'GET') {
        const items = deleted ? [] : [buildSummary()];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items,
            totalFiltered: items.length,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            summary: {
              total: items.length,
              unfinished: items.length,
              completed: 0,
              favorites: 0,
              limit: 50,
            },
            deletedIds: deleted ? [CHALLENGE_ID] : [],
          }),
        });
        return;
      }

      await route.fallback();
    });

    await page.goto('/');
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /Library/i }).click();

    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeVisible();

    // First delete fails with HTTP 500 -> card MUST stay visible with Retry Delete button
    await page.getByRole('button', { name: 'More actions for Deletion E2E Perimeter Incident' }).click();
    await page.getByRole('menuitem', { name: 'Delete Deletion E2E Perimeter Incident' }).click();
    await page.getByRole('button', { name: /Confirm Delete/i }).click();
    await expect(page.getByText(/Authoritative delete failed/i)).toBeVisible();
    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeVisible();
    await expect(page.getByTestId('dynamic-retry-delete-btn')).toBeVisible();

    // Retry Delete succeeds -> card disappears
    await page.getByTestId('dynamic-retry-delete-btn').click();
    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeHidden();

    // Refresh preserves deletion (mock auth session persists across reload)
    await page.reload();
    const exploreBtn = page.getByRole('button', { name: 'Explore Dynamic Mode' });
    if (await exploreBtn.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await exploreBtn.click();
    }
    const sectionsAfter = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sectionsAfter.getByRole('button', { name: /Library/i }).click();
    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeHidden();
  });

  test('removes challenge immediately on cross-tab tombstone storage event', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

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
          dailyUsed: 1,
          dailyLimit: 5,
          monthlyUsed: 1,
          monthlyLimit: 30,
          allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
          currentPeriodEnd: null,
          canGenerateDynamic: true,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 1,
          challengesSolved: 0,
          solutionsViewed: 0,
          accuracyPercent: 0,
          totalPoints: 0,
          byDifficulty: {},
          byDomain: {},
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      const items = [buildSummary()];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items,
          totalFiltered: 1,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: { total: 1, unfinished: 1, completed: 0, favorites: 0, limit: 50 },
          deletedIds: [],
        }),
      });
    });

    await page.goto('/');
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();
    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeVisible();

    await page.evaluate(
      ({ uid, cid }) => {
        const key = `breachroom_dynamic_deleted_ids_v1:user:${uid}`;
        const nextValue = JSON.stringify([cid]);
        window.localStorage.setItem(key, nextValue);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: nextValue }));
      },
      { uid: TEST_ACCOUNT_A.uid, cid: CHALLENGE_ID }
    );

    await expect(page.getByText('Deletion E2E Perimeter Incident')).toBeHidden();
  });
});
