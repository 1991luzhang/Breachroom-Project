import { expect, test } from './helpers/testFixtures';
import {
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  signOutFromHeader,
  TEST_ACCOUNT_A,
  TEST_ACCOUNT_B,
} from './helpers/breachroomFixtures';

test.describe('Authentication, Account Isolation, Persistence, Error Handling & Leaderboard', () => {
  test('isolates guest storage from cached user data and preserves per-account progress across sign-in/sign-out/reload', async ({
    page,
  }) => {
    const authMock = await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A, TEST_ACCOUNT_B],
      firestoreStatus: 403, // Simulate permission-denied Firestore to verify graceful fallback
    });

    await page.addInitScript(() => {
      window.localStorage.clear();
      // Pre-seed another user's UID-scoped cache in the same browser
      window.localStorage.setItem(
        'breachroom_progress_v2:user:other-account-uid',
        JSON.stringify({
          playerId: 'uid_other_account',
          callsign: 'OtherAccountCallsign',
          completedRooms: {
            1: {
              roomId: 1,
              bestScore: 1000,
              bestTimeSeconds: 20,
              hintsUsed: 0,
              attempts: 1,
              evaluatedAttempts: 1,
              outcome: 'solved',
              firstAttemptSuccess: true,
              forfeited: false,
              completedAt: '2026-12-12T10:00:00.000Z',
              verified: true,
            },
          },
          unlockedAchievements: ['first_breach'],
          readIntelIds: ['intel-01'],
          muted: false,
        })
      );
    });

    const alphaScenario = createSelectionDynamicScenario({
      challengeId: 'alpha-chal-001',
      title: 'Alpha Private Firewall Case',
    });
    const bravoScenario = createSelectionDynamicScenario({
      challengeId: 'bravo-chal-002',
      title: 'Bravo Private BGP Case',
    });

    const alphaProgress = {
      uid: TEST_ACCOUNT_A.uid,
      callsign: 'AlphaCallsign',
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 950,
          bestTimeSeconds: 45,
          hintsUsed: 0,
          attempts: 1,
          evaluatedAttempts: 1,
          outcome: 'solved',
          firstAttemptSuccess: true,
          forfeited: false,
          completedAt: '2026-12-18T10:00:00.000Z',
          verified: true,
        },
        2: {
          roomId: 2,
          bestScore: 1100,
          bestTimeSeconds: 50,
          hintsUsed: 0,
          attempts: 1,
          evaluatedAttempts: 1,
          outcome: 'solved',
          firstAttemptSuccess: true,
          forfeited: false,
          completedAt: '2026-12-18T10:05:00.000Z',
          verified: true,
        },
      },
      unlockedAchievements: ['first_breach'],
      readIntelIds: [],
      leaderboardHidden: false,
    };

    const bravoProgress = {
      uid: TEST_ACCOUNT_B.uid,
      callsign: 'BravoCallsign',
      completedRooms: {},
      unlockedAchievements: [],
      readIntelIds: [],
      leaderboardHidden: false,
    };

    let expireProgressApi = false;
    let alphaLeaderboardPublished = false;

    await page.route('**/api/account/entitlements', async (route) => {
      const acc = authMock.getActiveAccount();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: Boolean(acc),
          tier: acc ? 'free' : 'guest',
          status: 'active',
          unlimitedQuota: false,
          isDeveloper: false,
          dailyUsed: 0,
          dailyLimit: 5,
          monthlyUsed: 0,
          monthlyLimit: 30,
          allowedDifficulties: acc ? ['Easy', 'Medium', 'Hard', 'Expert'] : ['Easy', 'Medium'],
          currentPeriodEnd: null,
          canGenerateDynamic: Boolean(acc),
        }),
      });
    });

    await page.route('**/api/account/progress', async (route) => {
      if (expireProgressApi) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Authentication token is invalid or expired.' }),
        });
        return;
      }
      const acc = authMock.getActiveAccount();
      const prog = acc?.uid === TEST_ACCOUNT_B.uid ? bravoProgress : alphaProgress;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: prog,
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
          leaderboardRank: alphaLeaderboardPublished && acc?.uid === TEST_ACCOUNT_A.uid ? 1 : null,
          totalRankedPlayers: alphaLeaderboardPublished ? 1 : 0,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library', async (route) => {
      const acc = authMock.getActiveAccount();
      const sc = acc?.uid === TEST_ACCOUNT_B.uid ? bravoScenario : alphaScenario;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              challengeId: sc.challengeId,
              incidentId: sc.incidentId,
              title: sc.title,
              domain: sc.domain,
              difficulty: sc.difficulty,
              severity: sc.severity,
              environment: sc.environment,
              maxScore: sc.maxScore,
              source: 'generated',
              version: 1,
              generatedAt: sc.generatedAt,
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
              lastPlayedAt: sc.generatedAt,
              completedAt: null,
              hasDraft: false,
            },
          ],
          page: 1,
          pageSize: 12,
          totalPages: 1,
          totalFiltered: 1,
          summary: {
            total: 1,
            unfinished: 1,
            completed: 0,
            favorites: 0,
            limit: 100,
          },
        }),
      });
    });

    const buildAlphaLeaderboardEntry = () => ({
      uid: TEST_ACCOUNT_A.uid,
      callsign: 'AlphaCallsign',
      score: 2050,
      roomsSolved: 2,
      roomsCleared: 2,
      completedCount: 2,
      totalRooms: 10,
      hintsUsed: 0,
      firstAttemptCount: 2,
      bestTimeSeconds: 60,
      rank: 1,
      verified: true,
      updatedAt: new Date().toISOString(),
    });

    await page.route('**/api/leaderboard', async (route) => {
      if (route.request().method() === 'POST') {
        alphaLeaderboardPublished = true;
        alphaProgress.leaderboardHidden = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            entries: [buildAlphaLeaderboardEntry()],
            rank: 1,
            totalRankedPlayers: 1,
            progress: alphaProgress,
          }),
        });
        return;
      }
      if (route.request().method() === 'DELETE') {
        alphaLeaderboardPublished = false;
        alphaProgress.leaderboardHidden = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            entries: [],
            rank: null,
            totalRankedPlayers: 0,
            progress: alphaProgress,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          entries: alphaLeaderboardPublished ? [buildAlphaLeaderboardEntry()] : [],
          userRank: alphaLeaderboardPublished ? 1 : null,
          userWithdrawn: alphaProgress.leaderboardHidden,
          totalRankedPlayers: alphaLeaderboardPublished ? 1 : 0,
        }),
      });
    });

    // 1. Guest mode must start clean (0 / 10) and scope writes to :guest without reading other-account-uid
    await page.goto('/');
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(page.getByText('OtherAccountCallsign')).toHaveCount(0);

    const guestStorage = await page.evaluate(() => ({
      hasGuestV2: window.localStorage.getItem('breachroom_progress_v2:guest') !== null,
      otherUserIntact:
        window.localStorage.getItem('breachroom_progress_v2:user:other-account-uid') !== null,
    }));
    expect(guestStorage.hasGuestV2).toBe(true);
    expect(guestStorage.otherUserIntact).toBe(true);

    // 2. Guest -> Signed-In Account A transition: shows Alpha's 2/10 verified rooms & unlocks Rooms 3-10
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(scorecard.getByText('2 / 10')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Sign up to unlock' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Enter Room' }).first()).toBeVisible();

    // 3. Leaderboard submit & score withdrawal preserve Campaign progress
    await page.getByRole('button', { name: 'Campaign Leaderboard' }).last().click();
    await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();
    await page.getByLabel('Verified callsign').fill('AlphaCallsign');
    await page.getByRole('button', { name: /Publish|Update/i }).click();
    await expect(page.getByText(/Verified score published|Current Global Rank: #1/i)).toBeVisible();

    await page.getByRole('button', { name: 'Remove My Score' }).first().click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove Score' }).click();
    await expect(page.getByText(/score has been removed from the global leaderboard/i)).toBeVisible();

    await page.getByRole('button', { name: 'Campaign Rooms (10)' }).click();
    await expect(scorecard.getByText('2 / 10')).toBeVisible();

    // 4. Reload restores Account A session & progress cleanly
    await page.reload({ waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(scorecard.getByText('2 / 10')).toBeVisible();

    // Alpha Dynamic Library fails closed cleanly when Firestore deletion ledger returns 403 (no cross-account leak)
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib).toBeVisible();
    await expect(lib.getByText(/Cloud sync failed|Unable to reach Cloud Firestore/i).first()).toBeVisible({
      timeout: 10_000,
    });
    await expect(lib.getByText(bravoScenario.title)).toHaveCount(0);

    // 5. Switch to Account B: strictly isolated progress (0/10) and never leaks Alpha's Dynamic challenge
    await signOutFromHeader(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_B);
    await expect(lib.getByText(alphaScenario.title)).toHaveCount(0);
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(scorecard.getByText('0 / 10')).toBeVisible();

    // 6. Expired token / 401 surfaces recoverable error banner instead of crashing
    expireProgressApi = true;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(
      page.getByText(/Unable to load your account progress/i)
    ).toBeVisible({ timeout: 15_000 });
  });
});
