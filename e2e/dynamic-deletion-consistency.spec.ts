import { expect, test } from './helpers/testFixtures';
import {
  TEST_ACCOUNT_A,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  signOutFromHeader,
} from './helpers/breachroomFixtures';

const CHALLENGE_ID = '11111111-1111-4111-8111-111111111111';
const UNRELATED_CHALLENGE_ID = '22222222-2222-4222-8222-222222222222';

function buildSummary(overrides?: { challengeId?: string; title?: string; incidentId?: string }) {
  return {
    challengeId: overrides?.challengeId ?? CHALLENGE_ID,
    incidentId: overrides?.incidentId ?? 'INC-DEL-1111',
    title: overrides?.title ?? 'Deletion E2E Perimeter Incident',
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
    await completeEligibilityGate(page);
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
    await completeEligibilityGate(page);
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
    await completeEligibilityGate(page);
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

  test('warns on Firestore 403 cleanup failure, recovers cleanly on Retry Delete, preserves unrelated challenges, and persists across reload and re-sign-in', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__del_recovery_init')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__del_recovery_init', '1');
      }
    });

    const auth = await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      firestoreStatus: 403,
    });

    const targetItem = buildSummary({
      challengeId: CHALLENGE_ID,
      incidentId: 'INC-DEL-403',
      title: 'Target Incident For 403 Cleanup',
    });
    const unrelatedItem = buildSummary({
      challengeId: UNRELATED_CHALLENGE_ID,
      incidentId: 'INC-KEEP-200',
      title: 'Unrelated Saved Incident Must Stay',
    });

    let serverDeleted = false;
    let deleteRequests = 0;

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
          dailyUsed: 2,
          dailyLimit: 5,
          monthlyUsed: 2,
          monthlyLimit: 30,
          allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
          currentPeriodEnd: null,
          canGenerateDynamic: true,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/stats*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 2,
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
      const url = new URL(req.url());
      if (req.method() === 'DELETE' && url.pathname.endsWith(`/${CHALLENGE_ID}`)) {
        deleteRequests += 1;
        serverDeleted = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, deleted: true, challengeId: CHALLENGE_ID }),
        });
        return;
      }

      if (req.method() === 'GET' && url.pathname === '/api/dynamic-challenges/library') {
        const items = serverDeleted ? [unrelatedItem] : [targetItem, unrelatedItem];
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
            deletedIds: serverDeleted ? [CHALLENGE_ID] : [],
          }),
        });
        return;
      }

      await route.fallback();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();

    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText('Target Incident For 403 Cleanup')).toBeVisible();
    await expect(lib.getByText('Unrelated Saved Incident Must Stay')).toBeVisible();

    // Delete target challenge while Firestore returns HTTP 403
    await lib.getByRole('button', { name: 'More actions for Target Incident For 403 Cleanup' }).click();
    await page.getByRole('menuitem', { name: 'Delete Target Incident For 403 Cleanup' }).click();
    await lib.getByRole('button', { name: /Confirm Delete/i }).click();

    // Server delete succeeded -> target removed, unrelated untouched, explicit cloud cleanup warning + Retry Delete shown
    await expect(
      lib.getByText(/Challenge deleted on server, but cloud sync cleanup failed/i).first()
    ).toBeVisible();
    await expect(lib.getByTestId('dynamic-retry-delete-btn')).toBeVisible();
    await expect(lib.getByText('Target Incident For 403 Cleanup')).toBeHidden();
    await expect(lib.getByText('Unrelated Saved Incident Must Stay')).toBeVisible();
    expect(deleteRequests).toBe(1);

    // Cloud permissions recover -> Retry Delete completes idempotently and clears warning
    auth.firestore.setStatus(200);
    await lib.getByTestId('dynamic-retry-delete-btn').click();
    await expect(lib.getByTestId('dynamic-retry-delete-btn')).toBeHidden();
    await expect(
      lib.getByText(/Challenge deleted on server, but cloud sync cleanup failed/i)
    ).toBeHidden();
    await expect(lib.getByText('Target Incident For 403 Cleanup')).toBeHidden();
    await expect(lib.getByText('Unrelated Saved Incident Must Stay')).toBeVisible();
    expect(deleteRequests).toBe(2);

    // Reload page -> deleted challenge stays gone, unrelated challenge remains
    await page.reload();
    await completeEligibilityGate(page);
    const exploreAfterReload = page.getByRole('button', { name: 'Explore Dynamic Mode' });
    if (await exploreAfterReload.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await exploreAfterReload.click();
    }
    const libAfterReload = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(libAfterReload.getByText('Unrelated Saved Incident Must Stay')).toBeVisible();
    await expect(libAfterReload.getByText('Target Incident For 403 Cleanup')).toBeHidden();

    // Sign out and sign back in -> deleted challenge still never reappears, unrelated stays intact
    await signOutFromHeader(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    const exploreAfterSignIn = page.getByRole('button', { name: 'Explore Dynamic Mode' });
    if (await exploreAfterSignIn.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await exploreAfterSignIn.click();
    }
    const libAfterSignIn = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(libAfterSignIn.getByText('Unrelated Saved Incident Must Stay')).toBeVisible();
    await expect(libAfterSignIn.getByText('Target Incident For 403 Cleanup')).toBeHidden();
  });
});
